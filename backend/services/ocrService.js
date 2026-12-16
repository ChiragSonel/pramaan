import fs from 'node:fs/promises';
import { existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { PDFParse } from 'pdf-parse';
import Tesseract from 'tesseract.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const BACKEND_ROOT = path.join(__dirname, '..');
const PROJECT_ROOT = path.resolve(BACKEND_ROOT, '..');
const OCR_SCRIPT = path.join(BACKEND_ROOT, 'ocr', 'ocr_pipeline.py');

// Bounded in-memory OCR cache keyed by SHA-256 of file bytes + options
const MAX_CACHE_ENTRIES = 24;
const ocrCache = new Map();

function resolvePythonExecutable() {
  if (process.env.PYTHON_PATH && existsSync(process.env.PYTHON_PATH)) {
    return process.env.PYTHON_PATH;
  }
  const winVenv = path.join(BACKEND_ROOT, '.venv', 'Scripts', 'python.exe');
  if (existsSync(winVenv)) return winVenv;
  const posixVenv = path.join(BACKEND_ROOT, '.venv', 'bin', 'python');
  if (existsSync(posixVenv)) return posixVenv;

  if (process.platform === 'win32') {
    const pathEntries = (process.env.PATH || '').split(path.delimiter).filter(Boolean);
    for (const dir of pathEntries) {
      if (dir.toLowerCase().includes('windowsapps')) continue;
      const candidate = path.join(dir, 'python.exe');
      if (existsSync(candidate)) return candidate;
    }
    const localPython = path.join(process.env.LOCALAPPDATA || '', 'Python', 'bin', 'python.exe');
    if (existsSync(localPython)) return localPython;
    return 'python';
  }
  return 'python3';
}

/**
 * Persistent Python OCR Daemon Manager: keeps RapidOCR, OpenCV, and PyMuPDF warm in memory.
 */
class PythonOcrDaemon {
  constructor() {
    this.proc = null;
    this.readyPromise = null;
    this.buffer = '';
    this.pending = new Map();
    this.queue = Promise.resolve();
  }

  _spawn() {
    const pyExe = resolvePythonExecutable();
    const proc = spawn(pyExe, ['-u', OCR_SCRIPT, '--mode', 'server'], {
      cwd: BACKEND_ROOT,
      windowsHide: true,
      env: {
        ...process.env,
        PYTHONUNBUFFERED: '1',
        OPENBLAS_NUM_THREADS: '1',
        OMP_NUM_THREADS: '1',
        MKL_NUM_THREADS: '1'
      }
    });

    this.proc = proc;
    this.buffer = '';

    this.readyPromise = new Promise((resolve, reject) => {
      const startTimer = setTimeout(() => {
        reject(new Error('Persistent Python OCR worker startup timed out'));
      }, 45000);

      const onData = (chunk) => {
        this.buffer += chunk.toString('utf8');
        let nlIdx;
        while ((nlIdx = this.buffer.indexOf('\n')) !== -1) {
          const line = this.buffer.slice(0, nlIdx).trim();
          this.buffer = this.buffer.slice(nlIdx + 1);
          if (!line || !line.startsWith('{')) continue;

          let msg;
          try {
            msg = JSON.parse(line);
          } catch {
            continue;
          }

          if (msg.ready) {
            clearTimeout(startTimer);
            resolve(true);
            continue;
          }

          if (msg.id && this.pending.has(msg.id)) {
            const entry = this.pending.get(msg.id);
            this.pending.delete(msg.id);
            clearTimeout(entry.timer);
            if (msg.ok) entry.resolve(msg.result);
            else entry.reject(new Error(msg.error || 'Python OCR worker error'));
          }
        }
      };

      proc.stdout.on('data', onData);
      proc.stderr.on('data', () => {
        // Keep stderr drained so buffer never blocks
      });

      proc.on('error', (err) => {
        clearTimeout(startTimer);
        this._cleanup(err);
        reject(err);
      });

      proc.on('close', (code) => {
        clearTimeout(startTimer);
        const err = new Error(`Python OCR daemon closed (code ${code})`);
        this._cleanup(err);
        reject(err);
      });
    });

    return this.readyPromise;
  }

  _cleanup(err) {
    for (const [, entry] of this.pending.entries()) {
      clearTimeout(entry.timer);
      entry.reject(err);
    }
    this.pending.clear();
    this.proc = null;
    this.readyPromise = null;
  }

  async ensureStarted() {
    if (this.proc && this.readyPromise) {
      return this.readyPromise;
    }
    return this._spawn();
  }

  request(payload, timeoutMs = 90000) {
    // Serialize calls cleanly on the single warm daemon to prevent memory spikes
    const run = this.queue.then(async () => {
      await this.ensureStarted();
      if (!this.proc || !this.proc.stdin.writable) {
        await this._spawn();
      }
      const id = crypto.randomUUID();
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          this.pending.delete(id);
          try {
            this.proc?.kill('SIGKILL');
          } catch {
            // ignore
          }
          this.proc = null;
          this.readyPromise = null;
          reject(new Error(`OCR worker timed out after ${timeoutMs}ms`));
        }, timeoutMs);

        this.pending.set(id, { resolve, reject, timer });
        this.proc.stdin.write(JSON.stringify({ id, ...payload }) + '\n');
      });
    });

    this.queue = run.catch(() => {});
    return run;
  }

  async shutdown() {
    if (this.proc) {
      try {
        this.proc.stdin.end();
        this.proc.kill();
      } catch {
        // ignore
      }
      this._cleanup(new Error('Python OCR daemon shut down'));
    }
  }
}

const pythonDaemon = new PythonOcrDaemon();

/**
 * Pooled Tesseract.js worker reusing local eng.traineddata / hin.traineddata when available.
 */
class TesseractWorkerPool {
  constructor() {
    this.workers = new Map();
    this.queues = new Map();
  }

  async _getWorker(lang = 'eng+hin') {
    if (this.workers.has(lang)) {
      return this.workers.get(lang);
    }
    const hasLocalEng = existsSync(path.join(PROJECT_ROOT, 'eng.traineddata'));
    const hasLocalHin = existsSync(path.join(PROJECT_ROOT, 'hin.traineddata'));
    const canUseLocal =
      (lang === 'eng' && hasLocalEng) ||
      (lang === 'hin' && hasLocalHin) ||
      (lang === 'eng+hin' && hasLocalEng && hasLocalHin);

    const opts = canUseLocal
      ? { langPath: PROJECT_ROOT, gzip: false, logger: () => {} }
      : { logger: () => {} };

    const workerPromise = Tesseract.createWorker(lang, 1, opts).catch((err) => {
      this.workers.delete(lang);
      throw err;
    });
    this.workers.set(lang, workerPromise);
    return workerPromise;
  }

  recognize(imagePath, lang = 'eng+hin') {
    const prev = this.queues.get(lang) || Promise.resolve();
    const task = prev.then(async () => {
      const worker = await this._getWorker(lang);
      const { data } = await worker.recognize(imagePath, {}, { blocks: true, text: true });
      return data;
    });
    this.queues.set(lang, task.catch(() => {}));
    return task;
  }

  async shutdown() {
    for (const [, wp] of this.workers.entries()) {
      try {
        const w = await wp;
        await w.terminate();
      } catch {
        // ignore
      }
    }
    this.workers.clear();
  }
}

const tesseractPool = new TesseractWorkerPool();

export function warmUpOcrWorkers() {
  return pythonDaemon.ensureStarted().catch(() => {});
}

export async function shutdownOcrWorkers() {
  await Promise.all([pythonDaemon.shutdown(), tesseractPool.shutdown()]);
}

function normalizeTesseractResult(data, pageNum = 1) {
  const lines = [];
  const boxes = [];

  const blocks = Array.isArray(data?.blocks) ? data.blocks : [];
  const extractedLines = [];
  for (const blk of blocks) {
    for (const para of blk?.paragraphs || []) {
      for (const ln of para?.lines || []) {
        extractedLines.push(ln);
      }
    }
  }
  const rawLines = extractedLines.length > 0 ? extractedLines : Array.isArray(data?.lines) ? data.lines : [];

  for (const line of rawLines) {
    const text = String(line?.text || '').replace(/\s+/g, ' ').trim();
    if (!text) continue;
    const bbox = line.bbox || {};
    const box = [
      Math.round(bbox.x0 || 0),
      Math.round(bbox.y0 || 0),
      Math.round(bbox.x1 || 0),
      Math.round(bbox.y1 || 0)
    ];
    const words = Array.isArray(line.words) ? line.words : [];
    const cells = words
      .filter((w) => String(w?.text || '').trim())
      .map((w) => ({
        text: String(w.text).trim(),
        confidence: Math.max(0, Math.min(1, Number(w.confidence || 0) / 100)),
        box: [
          Math.round(w.bbox?.x0 || box[0]),
          Math.round(w.bbox?.y0 || box[1]),
          Math.round(w.bbox?.x1 || box[2]),
          Math.round(w.bbox?.y1 || box[3])
        ],
        page: pageNum
      }));

    const conf = Math.max(0, Math.min(1, Number(line.confidence || data?.confidence || 0) / 100));
    lines.push({ text, confidence: Number(conf.toFixed(4)), box, page: pageNum, cells });
    boxes.push(...(cells.length > 0 ? cells : [{ text, confidence: Number(conf.toFixed(4)), box, page: pageNum }]));
  }

  if (lines.length === 0 && data?.text) {
    const textLines = String(data.text)
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    const fallbackConf = Math.max(0, Math.min(1, Number(data.confidence || 0) / 100));
    for (let i = 0; i < textLines.length; i++) {
      lines.push({
        text: textLines[i],
        confidence: Number(fallbackConf.toFixed(4)),
        box: [0, i * 24, 500, i * 24 + 20],
        page: pageNum,
        cells: []
      });
    }
  }

  return {
    engine: 'tesseract_eng_hin',
    text: lines.map((l) => l.text).join('\n'),
    avgConfidence: Number((Math.max(0, Math.min(1, Number(data?.confidence || 0) / 100))).toFixed(4)),
    lines,
    boxes
  };
}

function scoreResultReliability(result) {
  const text = (result?.text || '').trim();
  if (!text) return 0;

  const words = text.split(/\s+/).filter((w) => /[A-Za-z0-9\u0900-\u097F]/.test(w));
  const alnumChars = (text.match(/[A-Za-z0-9\u0900-\u097F]/g) || []).length;
  const readableChars = (text.match(/[A-Za-z0-9\u0900-\u097F\s.,:/\-()₹$%@#&]/g) || []).length;
  const readableRatio = readableChars / Math.max(1, text.length);
  const devanagariCount = (text.match(/[\u0900-\u097F]/g) || []).length;
  const structureHits = (text.match(/(:|\b\d{2}[\/\-]\d{2}[\/\-]\d{4}\b|\b[A-Z]{2,}\d{3,}\b)/g) || []).length;

  const avgConf = Number(result?.avgConfidence || 0);
  const densityFactor = Math.min(1, words.length / 18);
  const charFactor = Math.min(1, alnumChars / 90);
  const hindiBonus = devanagariCount >= 4 ? Math.min(12, devanagariCount * 0.4) : 0;

  return Number(
    (
      avgConf * 50 +
      readableRatio * 20 +
      densityFactor * 16 +
      charFactor * 8 +
      Math.min(6, structureHits * 0.8) +
      hindiBonus
    ).toFixed(2)
  );
}

function computeTokenAgreement(textA = '', textB = '') {
  const tok = (t) =>
    new Set(
      String(t || '')
        .toLowerCase()
        .split(/[^a-z0-9\u0900-\u097F]+/)
        .filter((w) => w.length >= 2)
    );
  const a = tok(textA);
  const b = tok(textB);
  if (a.size === 0 || b.size === 0) return null;
  let common = 0;
  for (const w of a) {
    if (b.has(w)) common++;
  }
  return Number((common / Math.max(1, Math.min(a.size, b.size))).toFixed(2));
}

function normalizeFullwidthPunctuation(str = '') {
  return String(str || '').replace(/\uFF1A/g, ':').replace(/\uFF1B/g, ';');
}

function normalizeResultPunctuation(res) {
  if (!res) return res;
  const lines = (res.lines || []).map((l) => ({
    ...l,
    text: normalizeFullwidthPunctuation(l.text),
    cells: (l.cells || []).map((c) => ({ ...c, text: normalizeFullwidthPunctuation(c.text) }))
  }));
  const boxes = (res.boxes || []).map((b) => ({
    ...b,
    text: normalizeFullwidthPunctuation(b.text)
  }));
  return {
    ...res,
    text: normalizeFullwidthPunctuation(res.text),
    lines,
    boxes
  };
}

function hasDevanagari(text = '') {
  return /[\u0900-\u097F]/.test(text);
}

function hasGenuineDevanagari(text = '', lines = []) {
  const words = String(text || '').match(/[\u0900-\u097F]{2,}/g) || [];
  const totalChars = words.reduce((acc, w) => acc + w.length, 0);
  if (words.length < 3 || totalChars < 10) return false;
  if (Array.isArray(lines) && lines.length > 0) {
    return lines.some((l) => {
      const lw = String(l?.text || '').match(/[\u0900-\u097F]{2,}/g) || [];
      return lw.length >= 2 && Number(l?.confidence || 0) >= 0.65;
    });
  }
  return true;
}

function hasUnmatchedContent(primaryLines, sLine) {
  const sBox = sLine.box || [0, 0, 0, 0];
  const sCy = (sBox[1] + sBox[3]) / 2;
  const sH = Math.max(10, sBox[3] - sBox[1]);
  const sNorm = String(sLine.text || '').toLowerCase().replace(/[^a-z0-9\u0900-\u097F]+/g, ' ').trim();
  if (!sNorm) return false;

  for (const pLine of primaryLines) {
    const pBox = pLine.box || [0, 0, 0, 0];
    const pCy = (pBox[1] + pBox[3]) / 2;
    const pH = Math.max(10, pBox[3] - pBox[1]);
    if (Math.abs(pCy - sCy) <= Math.max(14, Math.max(pH, sH) * 0.75)) {
      return false;
    }
    const pNorm = String(pLine.text || '').toLowerCase().replace(/[^a-z0-9\u0900-\u097F]+/g, ' ').trim();
    if (pNorm && (pNorm.includes(sNorm) || sNorm.includes(pNorm))) {
      return false;
    }
  }
  return true;
}

function mergeBilingualResults(primary, secondary) {
  const hasSecHindi = hasGenuineDevanagari(secondary?.text, secondary?.lines);
  if (!primary?.lines?.length) return secondary;

  const mergedLines = [];
  const usedSecIndices = new Set();

  for (const pLine of primary.lines) {
    const pCy = (pLine.box[1] + pLine.box[3]) / 2;
    const pH = Math.max(10, pLine.box[3] - pLine.box[1]);

    let bestMatchIdx = -1;
    let bestYDiff = Infinity;
    for (let i = 0; i < (secondary?.lines || []).length; i++) {
      if (usedSecIndices.has(i)) continue;
      const sLine = secondary.lines[i];
      const sCy = (sLine.box[1] + sLine.box[3]) / 2;
      const diff = Math.abs(pCy - sCy);
      if (diff <= Math.max(16, pH * 0.8) && diff < bestYDiff) {
        bestYDiff = diff;
        bestMatchIdx = i;
      }
    }

    if (hasSecHindi && bestMatchIdx !== -1) {
      const sLine = secondary.lines[bestMatchIdx];
      usedSecIndices.add(bestMatchIdx);
      const secHindiWords = String(sLine.text || '').match(/[\u0900-\u097F]{2,}/g) || [];
      const secHindiChars = secHindiWords.reduce((a, w) => a + w.length, 0);
      const hasRealRowHindi = secHindiWords.length >= 1 && secHindiChars >= 3 && (sLine.confidence || 0) >= 0.55;

      if (hasRealRowHindi && !hasDevanagari(pLine.text)) {
        const hasMeaningfulLatin =
          (/\b[A-Za-z]{3,}\b/.test(pLine.text) && (pLine.confidence || 0) >= 0.80) ||
          /\d{2}[\/\-]\d{2}[\/\-]\d{2,4}/.test(pLine.text) ||
          /\b(DOB|MALE|FEMALE|Government|India|Aadhaar|issued|Name|Date|Address|Roll|Card|Bank)\b/i.test(pLine.text);

        if (!hasMeaningfulLatin) {
          mergedLines.push(sLine);
          continue;
        }

        const devanagariPart = secHindiWords.join(' ').trim();
        if (devanagariPart.length >= 3) {
          mergedLines.push({
            ...pLine,
            text: `${devanagariPart}   ${pLine.text}`,
            confidence: Math.max(pLine.confidence || 0.8, 0.82)
          });
          continue;
        }
      }
    }
    mergedLines.push(pLine);
  }

  for (let i = 0; i < (secondary?.lines || []).length; i++) {
    if (usedSecIndices.has(i)) continue;
    const sLine = secondary.lines[i];
    const sConf = Number(sLine.confidence || 0);
    const hiWords = String(sLine.text || '').match(/[\u0900-\u097F]{2,}/g) || [];
    const hiChars = hiWords.reduce((a, w) => a + w.length, 0);
    const alnumChars = (String(sLine.text || '').match(/[A-Za-z0-9]/g) || []).length;

    const isUsefulHindi = hasSecHindi && hiWords.length >= 2 && hiChars >= 5 && sConf >= 0.58;
    const isUsefulMissedLatin = alnumChars >= 4 && sConf >= 0.66 && hasUnmatchedContent(primary.lines, sLine);

    if (isUsefulHindi || isUsefulMissedLatin) {
      mergedLines.push(sLine);
    }
  }

  mergedLines.sort((a, b) => (a.page || 1) - (b.page || 1) || a.box[1] - b.box[1] || a.box[0] - b.box[0]);
  const totalChars = mergedLines.reduce((acc, l) => acc + Math.max(1, l.text.length), 0) || 1;
  const avgConf = Number(
    (
      mergedLines.reduce((acc, l) => acc + l.confidence * Math.max(1, l.text.length), 0) /
      totalChars
    ).toFixed(4)
  );

  return {
    engine: 'hybrid_rapidocr_tesseract_eng_hin',
    text: mergedLines.map((l) => l.text).join('\n'),
    avgConfidence: avgConf,
    lines: mergedLines,
    boxes: mergedLines.flatMap((l) => (l.cells?.length ? l.cells : [{ text: l.text, confidence: l.confidence, box: l.box, page: l.page }]))
  };
}

/**
 * Optional Cloud OCR fallback via Gemini Vision when local engines fail severely on degraded scans.
 * Never fabricates unreadable text; strictly returns verbatim legible lines.
 */
async function tryGeminiVisionOcrFallback(imagePath, mimeType = 'image/png') {
  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey) return null;
  try {
    const buf = await fs.readFile(imagePath);
    if (buf.length === 0 || buf.length > 4 * 1024 * 1024) return null;
    const model = (process.env.GEMINI_MODEL || 'gemini-2.0-flash').trim();
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [
          {
            parts: [
              {
                text: 'Transcribe ONLY the clearly legible text visible in this document image line by line, preserving reading order. Do NOT guess or invent unreadable characters. Return plain text only.'
              },
              { inlineData: { mimeType, data: buf.toString('base64') } }
            ]
          }
        ],
        generationConfig: { temperature: 0.0 }
      })
    });
    if (!res.ok) return null;
    const data = await res.json();
    const txt = String(data?.candidates?.[0]?.content?.parts?.[0]?.text || '').trim();
    if (!txt || txt.length < 10) return null;
    const lines = txt
      .split(/\r?\n/)
      .map((t, i) => ({
        text: t.trim(),
        confidence: 0.72,
        box: [0, i * 24, 500, i * 24 + 20],
        page: 1,
        cells: []
      }))
      .filter((l) => l.text);
    return {
      engine: 'gemini_vision_ocr',
      text: lines.map((l) => l.text).join('\n'),
      avgConfidence: 0.72,
      lines,
      boxes: []
    };
  } catch {
    return null;
  }
}

async function computeFileCacheKey(filePath, options) {
  const buf = await fs.readFile(filePath);
  const hash = crypto.createHash('sha256').update(buf).digest('hex');
  return `${hash}:${Boolean(options.skipPreprocess)}:${Boolean(options.enableSecondary)}`;
}

async function persistEnhancedPreviews(bestImagePaths, enhancedOutputDir, side = 'front') {
  if (!enhancedOutputDir || !Array.isArray(bestImagePaths) || bestImagePaths.length === 0) {
    return [];
  }
  await fs.mkdir(enhancedOutputDir, { recursive: true });
  const saved = [];
  for (const item of bestImagePaths) {
    try {
      const page = Number(item.page || 1);
      const filename = `enhanced_${side}_p${page}.png`;
      const destPath = path.join(enhancedOutputDir, filename);
      await fs.copyFile(item.path, destPath);
      saved.push({ page, side, path: destPath, filename });
    } catch {
      // ignore non-fatal preview copy error
    }
  }
  return saved;
}

/**
 * Runs full OpenCV + RapidOCR + Secondary Tesseract OCR pipeline on an uploaded PDF or image.
 * Always preserves the original file on disk untouched.
 */
export async function runEnhancedOcr(filePath, mimeType, options = {}) {
  const {
    skipPreprocess = false,
    enableSecondary = true,
    enableCloudFallback = false,
    enhancedOutputDir = null,
    side = 'front',
    forceReprocess = false
  } = options;
  const resolvedFilePath = path.resolve(filePath);

  let cacheKey = null;
  try {
    if (!forceReprocess) {
      cacheKey = await computeFileCacheKey(resolvedFilePath, { skipPreprocess, enableSecondary });
      if (ocrCache.has(cacheKey)) {
        const cached = ocrCache.get(cacheKey);
        // Move to most-recently-used position
        ocrCache.delete(cacheKey);
        ocrCache.set(cacheKey, cached);
        const restoredPreviews = [];
        if (enhancedOutputDir && Array.isArray(cached._previewBuffers)) {
          await fs.mkdir(enhancedOutputDir, { recursive: true });
          for (const pb of cached._previewBuffers) {
            const filename = `enhanced_${side}_p${pb.page}.png`;
            const destPath = path.join(enhancedOutputDir, filename);
            await fs.writeFile(destPath, pb.buffer);
            restoredPreviews.push({ page: pb.page, side, path: destPath, filename });
          }
        }
        const { _previewBuffers, ...publicCached } = cached;
        return {
          ...publicCached,
          cacheHit: true,
          enhancedPreviewFiles: restoredPreviews
        };
      }
    }
  } catch {
    cacheKey = null;
  }

  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'pramaan-ocr-'));
  const tStart = Date.now();

  try {
    let primaryResult = null;
    try {
      primaryResult = await pythonDaemon.request({
        mode: 'ocr',
        input: resolvedFilePath,
        tempDir,
        skipPreproc: Boolean(skipPreprocess)
      });
    } catch (pyErr) {
      console.warn('[Python OCR Fallback Warning]:', pyErr?.message || pyErr);
    }

    if (primaryResult && primaryResult.ok) {
      const hasWeakLine = (primaryResult.boxes || []).some((b) => Number(b.confidence) < 0.74);
      const wordCount = (primaryResult.text || '').split(/\s+/).filter(Boolean).length;
      const qFlags = primaryResult.quality || {};
      const avgConf = Number(primaryResult.avgConfidence || 0);
      const degradedWithSparseOrSoftOcr =
        (qFlags.isBlurry || qFlags.hasFadedText || qFlags.hasShadows || (qFlags.isLowRes && avgConf < 0.88)) &&
        (wordCount < 14 || avgConf < 0.88);
      const needsSecondary =
        enableSecondary &&
        primaryResult.documentDetection?.isReadableDocument !== false &&
        Array.isArray(primaryResult.bestImagePaths) &&
        primaryResult.bestImagePaths.length > 0 &&
        (Boolean(primaryResult.hasUndecodedRegions) ||
          avgConf < 0.85 ||
          (hasWeakLine && avgConf < 0.92) ||
          wordCount < 10 ||
          degradedWithSparseOrSoftOcr);

      let finalResult = {
        engine: primaryResult.engine || (primaryResult.isPdf ? 'pymupdf_rapidocr' : 'paddleocr_rapidocr'),
        variant: primaryResult.variant || 'auto',
        text: primaryResult.text || '',
        avgConfidence: Number(primaryResult.avgConfidence || 0),
        lines: primaryResult.lines || [],
        boxes: primaryResult.boxes || [],
        pageCount: primaryResult.pageCount || 1,
        quality: primaryResult.quality || null,
        documentDetection: primaryResult.documentDetection || null,
        layout: primaryResult.layout || null,
        appliedTechniques: primaryResult.appliedTechniques || [],
        originalOcrText: primaryResult.originalOcrText || primaryResult.text || '',
        recoveredTokensCount: Number(primaryResult.recoveredTokensCount || 0),
        uncertainTokens: primaryResult.uncertainTokens || [],
        visualFeatures: primaryResult.visualFeatures || null,
        forensics: primaryResult.forensics || null,
        attempts: primaryResult.attempts || primaryResult.pages || []
      };

      let engineAgreement = null;
      const primaryEngineName = finalResult.engine;

      if (needsSecondary) {
        const secLines = [];
        const secBoxes = [];
        const secConfs = [];

        for (const item of primaryResult.bestImagePaths) {
          try {
            const data = await tesseractPool.recognize(item.path, 'eng+hin');
            const norm = normalizeTesseractResult(data, item.page || 1);
            secLines.push(...norm.lines);
            secBoxes.push(...norm.boxes);
            secConfs.push({ conf: norm.avgConfidence, weight: Math.max(1, norm.text.length) });
          } catch (tessErr) {
            console.warn('[Secondary Tesseract Warning]:', tessErr?.message || tessErr);
          }
        }

        if (secLines.length > 0) {
          const totalW = secConfs.reduce((a, b) => a + b.weight, 0) || 1;
          const secAvg = Number((secConfs.reduce((a, b) => a + b.conf * b.weight, 0) / totalW).toFixed(4));
          const secondaryResult = {
            engine: 'tesseract_eng_hin',
            text: secLines.map((l) => l.text).join('\n'),
            avgConfidence: secAvg,
            lines: secLines,
            boxes: secBoxes
          };

          engineAgreement = computeTokenAgreement(finalResult.text, secondaryResult.text);
          const primaryScore = scoreResultReliability(finalResult);
          const secondaryScore = scoreResultReliability(secondaryResult);
          finalResult.attempts = [
            ...(Array.isArray(finalResult.attempts) ? finalResult.attempts : []),
            {
              engine: 'tesseract_eng_hin',
              variant: 'preprocessed_secondary',
              avgConfidence: secAvg,
              reliability: secondaryScore,
              chars: secondaryResult.text.length
            }
          ];

          if (secondaryScore > primaryScore + 2.5) {
            finalResult = {
              ...finalResult,
              ...secondaryResult
            };
          } else {
            const merged = mergeBilingualResults(finalResult, secondaryResult);
            if (merged.lines.length > finalResult.lines.length || hasGenuineDevanagari(secondaryResult.text, secondaryResult.lines)) {
              finalResult = {
                ...finalResult,
                ...merged
              };
            }
          }
        }
      }

      // Optional Cloud OCR fallback only if local OCR remains severely degraded on a readable image
      if (
        enableCloudFallback &&
        Number(finalResult.avgConfidence || 0) < 0.50 &&
        (finalResult.text || '').split(/\s+/).filter(Boolean).length < 6 &&
        primaryResult.bestImagePaths?.[0]?.path
      ) {
        const cloudRes = await tryGeminiVisionOcrFallback(primaryResult.bestImagePaths[0].path, 'image/png');
        if (cloudRes) {
          const cloudScore = scoreResultReliability(cloudRes);
          finalResult.attempts = [
            ...(Array.isArray(finalResult.attempts) ? finalResult.attempts : []),
            {
              engine: cloudRes.engine,
              variant: 'cloud_vision_fallback',
              avgConfidence: cloudRes.avgConfidence,
              reliability: cloudScore,
              chars: cloudRes.text.length
            }
          ];
          if (cloudScore > scoreResultReliability(finalResult) + 5) {
            finalResult = { ...finalResult, ...cloudRes };
          }
        }
      }

      finalResult = normalizeResultPunctuation(finalResult);
      const ocrConfidencePct = Math.max(10, Math.min(99, Math.round(Number(finalResult.avgConfidence || 0) * 100)));

      // Persist enhanced preview files when requested
      const enhancedPreviewFiles = await persistEnhancedPreviews(
        primaryResult.bestImagePaths,
        enhancedOutputDir,
        side
      );

      // Prepare cacheable preview buffers
      const previewBuffers = [];
      for (const item of primaryResult.bestImagePaths || []) {
        try {
          const b = await fs.readFile(item.path);
          if (b.length > 0 && b.length <= 2.5 * 1024 * 1024) {
            previewBuffers.push({ page: Number(item.page || 1), buffer: b });
          }
        } catch {
          // ignore
        }
      }

      // Capture enhanced image in memory for Gemini enrichment if configured
      let enhancedImageBase64 = null;
      let enhancedImageMimeType = null;
      if ((process.env.GEMINI_API_KEY || '').trim()) {
        const firstBuf = previewBuffers[0]?.buffer;
        if (firstBuf) {
          enhancedImageBase64 = firstBuf.toString('base64');
          enhancedImageMimeType = 'image/png';
        }
      }

      const payloadOut = {
        text: finalResult.text.trim(),
        originalOcrText: (finalResult.originalOcrText || finalResult.text).trim(),
        ocrConfidence: ocrConfidencePct,
        pageCount: finalResult.pageCount || 1,
        processingMs: primaryResult.processingMs || Date.now() - tStart,
        engineUsed: finalResult.engine,
        variantUsed: finalResult.variant || null,
        appliedTechniques: finalResult.appliedTechniques || [],
        recoveredTokensCount: finalResult.recoveredTokensCount || 0,
        uncertainTokens: finalResult.uncertainTokens || [],
        engineComparison: {
          primaryEngine: primaryEngineName,
          selectedEngine: finalResult.engine,
          enginesAttempted: Array.from(new Set((finalResult.attempts || []).map((a) => a.engine).filter(Boolean))),
          multiEngineAgreement: engineAgreement
        },
        lines: finalResult.lines || [],
        boxes: finalResult.boxes || [],
        documentDetection: finalResult.documentDetection || null,
        quality: finalResult.quality || null,
        layout: finalResult.layout || null,
        visualFeatures: finalResult.visualFeatures || null,
        forensics: finalResult.forensics || null,
        attempts: finalResult.attempts || [],
        enhancedImageBase64,
        enhancedImageMimeType,
        cacheHit: false,
        enhancedPreviewFiles
      };

      if (cacheKey) {
        if (ocrCache.size >= MAX_CACHE_ENTRIES) {
          const oldestKey = ocrCache.keys().next().value;
          if (oldestKey) ocrCache.delete(oldestKey);
        }
        const { enhancedPreviewFiles: _omit, ...cacheable } = payloadOut;
        ocrCache.set(cacheKey, { ...cacheable, _previewBuffers: previewBuffers });
      }

      return payloadOut;
    }

    // Legacy fallback if Python runtime unavailable
    if (mimeType === 'application/pdf') {
      const buffer = await fs.readFile(filePath);
      const parser = new PDFParse({ data: buffer });
      try {
        const data = await parser.getText();
        const text = (data?.text || '').trim();
        return {
          text,
          originalOcrText: text,
          ocrConfidence: text.length > 30 ? 92 : 25,
          pageCount: data?.total || 1,
          processingMs: Date.now() - tStart,
          engineUsed: 'pdf_parse_fallback',
          variantUsed: 'pdf_text',
          appliedTechniques: [],
          recoveredTokensCount: 0,
          uncertainTokens: [],
          lines: text.split(/\r?\n/).filter(Boolean).map((t, i) => ({
            text: t.trim(),
            confidence: 0.92,
            box: [0, i * 20, 500, i * 20 + 18],
            page: 1,
            cells: []
          })),
          boxes: [],
          quality: null,
          layout: null,
          attempts: [],
          enhancedPreviewFiles: []
        };
      } finally {
        await parser.destroy?.();
      }
    }

    if (mimeType === 'image/jpeg' || mimeType === 'image/png') {
      const data = await tesseractPool.recognize(filePath, 'eng+hin');
      const norm = normalizeTesseractResult(data, 1);
      return {
        text: norm.text.trim(),
        originalOcrText: norm.text.trim(),
        ocrConfidence: Math.max(10, Math.min(99, Math.round(norm.avgConfidence * 100))),
        pageCount: 1,
        processingMs: Date.now() - tStart,
        engineUsed: 'tesseract_fallback',
        variantUsed: 'raw_image',
        appliedTechniques: [],
        recoveredTokensCount: 0,
        uncertainTokens: [],
        lines: norm.lines,
        boxes: norm.boxes,
        quality: null,
        layout: null,
        attempts: [],
        enhancedPreviewFiles: []
      };
    }

    return {
      text: '',
      originalOcrText: '',
      ocrConfidence: 15,
      pageCount: 1,
      processingMs: Date.now() - tStart,
      engineUsed: 'none',
      variantUsed: null,
      appliedTechniques: [],
      recoveredTokensCount: 0,
      uncertainTokens: [],
      lines: [],
      boxes: [],
      quality: null,
      layout: null,
      attempts: [],
      enhancedPreviewFiles: []
    };
  } finally {
    await fs.rm(tempDir, { recursive: true, force: true }).catch(() => {});
  }
}

/**
 * Renders a single PDF page to a lossless PNG buffer for multi-page preview in Screening Results.
 */
export async function renderPdfPagePreview(pdfPath, pageNum = 1) {
  const resolvedPdfPath = path.resolve(pdfPath);
  const tempOut = path.join(os.tmpdir(), `pramaan-pdf-prev-${crypto.randomUUID()}.png`);
  try {
    const meta = await pythonDaemon.request({
      mode: 'pdf_page',
      input: resolvedPdfPath,
      page: Math.max(1, Number(pageNum) || 1),
      output: tempOut
    });
    const buffer = await fs.readFile(tempOut);
    return {
      buffer,
      page: meta.page || 1,
      pageCount: meta.pageCount || 1,
      width: meta.width,
      height: meta.height
    };
  } finally {
    await fs.unlink(tempOut).catch(() => {});
  }
}

/**
 * Combines multiple uploaded images/PDFs (e.g. front + back photos) into one multi-page PDF.
 */
export async function mergeFilesIntoPdf(inputPaths, outputPath) {
  const resolvedInputs = (inputPaths || []).map((p) => path.resolve(p));
  const resolvedOut = path.resolve(outputPath);
  return pythonDaemon.request({
    mode: 'merge_pdf',
    output: resolvedOut,
    inputs: resolvedInputs
  });
}

function tagSideItems(items = [], side = 'front', pageOffset = 0) {
  return (items || []).map((item) => ({
    ...item,
    side,
    page: (Number(item.page) || 1) + pageOffset
  }));
}

function mergeForensics(frontForensics, backForensics) {
  const fQr = frontForensics?.qr || { detected: false, decoded: false, format: 'NONE', parsedFields: {} };
  const bQr = backForensics?.qr || { detected: false, decoded: false, format: 'NONE', parsedFields: {} };
  const mergedQr = bQr.decoded
    ? { ...bQr, sourceSide: 'back' }
    : fQr.decoded
    ? { ...fQr, sourceSide: 'front' }
    : bQr.detected
    ? { ...bQr, sourceSide: 'back' }
    : fQr.detected
    ? { ...fQr, sourceSide: 'front' }
    : fQr;

  const fTamp = frontForensics?.tampering || { riskLevel: 'low', score: 95, signals: [], suspiciousRegions: [] };
  const bTamp = backForensics?.tampering || { riskLevel: 'low', score: 95, signals: [], suspiciousRegions: [] };
  const minScore = backForensics ? Math.min(Number(fTamp.score ?? 95), Number(bTamp.score ?? 95)) : Number(fTamp.score ?? 95);
  const riskLevel = minScore <= 55 ? 'high' : minScore <= 78 ? 'medium' : 'low';
  const signals = Array.from(new Set([...(fTamp.signals || []), ...(bTamp.signals || [])]));
  const suspiciousRegions = [
    ...(fTamp.suspiciousRegions || []).map((r) => ({ ...r, side: 'front' })),
    ...(bTamp.suspiciousRegions || []).map((r) => ({ ...r, side: 'back' }))
  ];

  return {
    qr: mergedQr,
    tampering: {
      riskLevel,
      score: minScore,
      signals,
      suspiciousRegions,
      authenticityNote:
        signals.length === 0
          ? fTamp.authenticityNote ||
            'No visual manipulation indicators detected. Note: absence of detected tamper signals does not guarantee document authenticity.'
          : `${suspiciousRegions.length} suspicious region(s) flagged for manual review. Original image preserved.`
    },
    pdfMetadata: frontForensics?.pdfMetadata || backForensics?.pdfMetadata || null
  };
}

function mergeLayouts(frontLayout, backLayout) {
  if (!frontLayout && !backLayout) return null;
  if (!backLayout) return frontLayout;
  if (!frontLayout) return backLayout;
  return {
    columnCount: Math.max(frontLayout.columnCount || 1, backLayout.columnCount || 1),
    headings: [...(frontLayout.headings || []), ...(backLayout.headings || [])].slice(0, 20),
    subheadings: [...(frontLayout.subheadings || []), ...(backLayout.subheadings || [])].slice(0, 24),
    headers: [...(frontLayout.headers || []), ...(backLayout.headers || [])].slice(0, 10),
    footers: [...(frontLayout.footers || []), ...(backLayout.footers || [])].slice(0, 10),
    paragraphsCount: (frontLayout.paragraphsCount || 0) + (backLayout.paragraphsCount || 0),
    tables: [...(frontLayout.tables || []), ...(backLayout.tables || [])].slice(0, 15),
    keyValuePairs: [...(frontLayout.keyValuePairs || []), ...(backLayout.keyValuePairs || [])].slice(0, 45),
    checkboxes: [...(frontLayout.checkboxes || []), ...(backLayout.checkboxes || [])].slice(0, 30),
    textStyle:
      frontLayout.textStyle === 'handwritten_suspected' || backLayout.textStyle === 'handwritten_suspected'
        ? 'handwritten_suspected'
        : 'printed'
  };
}

/**
 * Processes Front (and optional Back) files independently via runEnhancedOcr,
 * preserving side-level text, lines, visual features, layout, and forensics.
 */
export async function runDualSideOcr({
  frontPath,
  frontMimeType,
  backPath = null,
  backMimeType = null,
  options = {}
}) {
  const [frontOcr, backOcr] = await Promise.all([
    runEnhancedOcr(frontPath, frontMimeType, { ...options, side: 'front' }),
    backPath ? runEnhancedOcr(backPath, backMimeType, { ...options, side: 'back' }) : Promise.resolve(null)
  ]);
  const frontLines = tagSideItems(frontOcr.lines, 'front', 0);
  const frontBoxes = tagSideItems(frontOcr.boxes, 'front', 0);

  if (!backPath || !backOcr) {
    return {
      ...frontOcr,
      lines: frontLines,
      boxes: frontBoxes,
      frontOcrText: frontOcr.text || '',
      backOcrText: '',
      frontLines,
      backLines: [],
      visualFeatures: {
        front: frontOcr.visualFeatures || null,
        back: null
      }
    };
  }

  const frontPages = Math.max(1, Number(frontOcr.pageCount || 1));
  const backLines = tagSideItems(backOcr.lines, 'back', frontPages);
  const backBoxes = tagSideItems(backOcr.boxes, 'back', frontPages);

  const fLen = Math.max(1, (frontOcr.text || '').length);
  const bLen = Math.max(1, (backOcr.text || '').length);
  const hasFrontText = Boolean((frontOcr.text || '').trim());
  const hasBackText = Boolean((backOcr.text || '').trim());
  const combinedConf = Math.round(
    ((hasFrontText ? frontOcr.ocrConfidence * fLen : 0) + (hasBackText ? backOcr.ocrConfidence * bLen : 0)) /
      Math.max(1, (hasFrontText ? fLen : 0) + (hasBackText ? bLen : 0))
  );

  const combinedText = [frontOcr.text, backOcr.text].filter((t) => String(t || '').trim()).join('\n');

  return {
    text: combinedText,
    originalOcrText: [frontOcr.originalOcrText, backOcr.originalOcrText].filter(Boolean).join('\n'),
    frontOcrText: frontOcr.text || '',
    backOcrText: backOcr.text || '',
    ocrConfidence: Math.max(10, Math.min(99, combinedConf || frontOcr.ocrConfidence || 15)),
    pageCount: frontPages + Math.max(1, Number(backOcr.pageCount || 1)),
    processingMs: (frontOcr.processingMs || 0) + (backOcr.processingMs || 0),
    engineUsed:
      frontOcr.engineUsed === backOcr.engineUsed
        ? frontOcr.engineUsed
        : `${frontOcr.engineUsed}+${backOcr.engineUsed}`,
    variantUsed: [frontOcr.variantUsed, backOcr.variantUsed].filter(Boolean).join(' | ') || null,
    appliedTechniques: Array.from(new Set([...(frontOcr.appliedTechniques || []), ...(backOcr.appliedTechniques || [])])),
    recoveredTokensCount: (frontOcr.recoveredTokensCount || 0) + (backOcr.recoveredTokensCount || 0),
    uncertainTokens: [...(frontOcr.uncertainTokens || []), ...(backOcr.uncertainTokens || [])].slice(0, 30),
    engineComparison: frontOcr.engineComparison || backOcr.engineComparison || null,
    lines: [...frontLines, ...backLines],
    boxes: [...frontBoxes, ...backBoxes],
    frontLines,
    backLines,
    documentDetection: frontOcr.documentDetection || backOcr.documentDetection || null,
    quality: {
      ...(frontOcr.quality || {}),
      front: frontOcr.quality || null,
      back: backOcr.quality || null,
      qualityScore: Math.min(
        Number(frontOcr.quality?.qualityScore ?? 100),
        Number(backOcr.quality?.qualityScore ?? 100)
      ),
      isBlurry: Boolean(frontOcr.quality?.isBlurry || backOcr.quality?.isBlurry),
      isLowLight: Boolean(frontOcr.quality?.isLowLight || backOcr.quality?.isLowLight),
      hasShadows: Boolean(frontOcr.quality?.hasShadows || backOcr.quality?.hasShadows)
    },
    layout: mergeLayouts(frontOcr.layout, backOcr.layout),
    visualFeatures: {
      front: frontOcr.visualFeatures || null,
      back: backOcr.visualFeatures || null
    },
    forensics: mergeForensics(frontOcr.forensics, backOcr.forensics),
    attempts: [
      ...(frontOcr.attempts || []).map((a) => ({ ...a, side: 'front' })),
      ...(backOcr.attempts || []).map((a) => ({ ...a, side: 'back' }))
    ],
    enhancedPreviewFiles: [
      ...(frontOcr.enhancedPreviewFiles || []),
      ...(backOcr.enhancedPreviewFiles || [])
    ],
    enhancedImageBase64: frontOcr.enhancedImageBase64 || backOcr.enhancedImageBase64 || null,
    enhancedImageMimeType: frontOcr.enhancedImageMimeType || backOcr.enhancedImageMimeType || null
  };
}
