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
const OCR_SCRIPT = path.join(BACKEND_ROOT, 'ocr', 'ocr_pipeline.py');

function resolvePythonExecutable() {
  if (process.env.PYTHON_PATH && existsSync(process.env.PYTHON_PATH)) {
    return process.env.PYTHON_PATH;
  }
  const winVenv = path.join(BACKEND_ROOT, '.venv', 'Scripts', 'python.exe');
  if (existsSync(winVenv)) return winVenv;
  const posixVenv = path.join(BACKEND_ROOT, '.venv', 'bin', 'python');
  if (existsSync(posixVenv)) return posixVenv;

  if (process.platform === 'win32') {
    // Skip the Microsoft Store App Execution Alias stub which fails with exit code 9009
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

function runPythonWorker(args, timeoutMs = 90000) {
  return new Promise((resolve, reject) => {
    const pyExe = resolvePythonExecutable();
    const proc = spawn(pyExe, [OCR_SCRIPT, ...args], {
      cwd: BACKEND_ROOT,
      windowsHide: true,
      env: {
        ...process.env,
        OPENBLAS_NUM_THREADS: '1',
        OMP_NUM_THREADS: '1',
        MKL_NUM_THREADS: '1'
      }
    });

    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => {
      proc.kill('SIGKILL');
      reject(new Error(`OCR worker timed out after ${timeoutMs}ms`));
    }, timeoutMs);

    proc.stdout.on('data', (chunk) => {
      stdout += chunk.toString('utf8');
    });
    proc.stderr.on('data', (chunk) => {
      stderr += chunk.toString('utf8');
    });

    proc.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });

    proc.on('close', (code) => {
      clearTimeout(timer);
      if (code !== 0) {
        return reject(new Error(`OCR worker exited with code ${code}: ${stderr.slice(0, 300)}`));
      }
      try {
        // RapidOCR may occasionally write info lines; parse final JSON object line
        const lines = stdout.trim().split(/\r?\n/);
        const jsonLine = [...lines].reverse().find((l) => l.trim().startsWith('{'));
        if (!jsonLine) throw new Error('No JSON output from OCR worker');
        resolve(JSON.parse(jsonLine));
      } catch (parseErr) {
        reject(new Error(`Failed to parse OCR output: ${parseErr.message}`));
      }
    });
  });
}

async function recognizeWithTesseract(imagePath, lang = 'eng+hin') {
  const worker = await Tesseract.createWorker(lang);
  try {
    const { data } = await worker.recognize(imagePath, {}, { blocks: true, text: true });
    return data;
  } finally {
    await worker.terminate();
  }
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

  // Fallback if line tree wasn't populated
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

/**
 * Requires real multi-character Devanagari words so stray logo/icon strokes misread by
 * Tesseract (`है`, `कि`, `कण`, `हें`) never pollute pure-English documents.
 */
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

/**
 * Merges RapidOCR (strong English/numeric/tables) and Tesseract eng+hin (strong Devanagari/Hindi)
 * row-by-row when a document contains genuine bilingual Hindi + English script.
 */
function mergeBilingualResults(primary, secondary) {
  if (!hasGenuineDevanagari(secondary?.text, secondary?.lines)) return primary;
  if (!primary?.lines?.length) return secondary;

  const mergedLines = [];
  const usedSecIndices = new Set();

  for (const pLine of primary.lines) {
    const pCy = (pLine.box[1] + pLine.box[3]) / 2;
    const pH = Math.max(10, pLine.box[3] - pLine.box[1]);

    // Find matching row in secondary OCR
    let bestMatchIdx = -1;
    let bestYDiff = Infinity;
    for (let i = 0; i < secondary.lines.length; i++) {
      if (usedSecIndices.has(i)) continue;
      const sLine = secondary.lines[i];
      const sCy = (sLine.box[1] + sLine.box[3]) / 2;
      const diff = Math.abs(pCy - sCy);
      if (diff <= Math.max(16, pH * 0.8) && diff < bestYDiff) {
        bestYDiff = diff;
        bestMatchIdx = i;
      }
    }

    if (bestMatchIdx !== -1) {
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
          // Pure-Hindi row where primary Latin OCR cannot decode Devanagari script
          mergedLines.push(sLine);
          continue;
        }

        // Mixed Hindi + English row: preserve RapidOCR's crisp Latin/dates alongside clean Devanagari words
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

  // Append only clean unmatched Hindi lines (suppress short symbol/ASCII gibberish from logos)
  for (let i = 0; i < secondary.lines.length; i++) {
    if (usedSecIndices.has(i)) continue;
    const sLine = secondary.lines[i];
    const hiWords = String(sLine.text || '').match(/[\u0900-\u097F]{2,}/g) || [];
    const hiChars = hiWords.reduce((a, w) => a + w.length, 0);
    if (hiWords.length >= 2 && hiChars >= 5 && Number(sLine.confidence || 0) >= 0.58) {
      mergedLines.push(sLine);
    }
  }

  mergedLines.sort((a, b) => a.page - b.page || a.box[1] - b.box[1] || a.box[0] - b.box[0]);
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
 * Runs full OpenCV + RapidOCR + Secondary Tesseract OCR pipeline on an uploaded PDF or image.
 * Always preserves the original file on disk untouched.
 */
export async function runEnhancedOcr(filePath, mimeType, options = {}) {
  const { skipPreprocess = false, enableSecondary = true } = options;
  const resolvedFilePath = path.resolve(filePath);
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'pramaan-ocr-'));

  try {
    const pyArgs = ['--mode', 'ocr', '--input', resolvedFilePath, '--temp-dir', tempDir];
    if (skipPreprocess) pyArgs.push('--skip-preproc');

    let primaryResult = null;
    try {
      primaryResult = await runPythonWorker(pyArgs);
    } catch (pyErr) {
      console.warn('[Python OCR Fallback Warning]:', pyErr?.message || pyErr);
    }

    if (primaryResult && primaryResult.ok) {
      const hasWeakLine = (primaryResult.boxes || []).some((b) => Number(b.confidence) < 0.78);
      const wordCount = (primaryResult.text || '').split(/\s+/).filter(Boolean).length;
      const needsSecondary =
        enableSecondary &&
        Array.isArray(primaryResult.bestImagePaths) &&
        primaryResult.bestImagePaths.length > 0 &&
        (Boolean(primaryResult.hasUndecodedRegions) ||
          Number(primaryResult.avgConfidence || 0) < 0.90 ||
          hasWeakLine ||
          wordCount < 15 ||
          (primaryResult.quality &&
            (primaryResult.quality.isBlurry ||
              primaryResult.quality.hasShadows ||
              primaryResult.quality.isLowLight ||
              primaryResult.quality.isOverexposed)));

      let finalResult = {
        engine: primaryResult.engine || (primaryResult.isPdf ? 'pymupdf_rapidocr' : 'paddleocr_rapidocr'),
        variant: primaryResult.variant || 'auto',
        text: primaryResult.text || '',
        avgConfidence: Number(primaryResult.avgConfidence || 0),
        lines: primaryResult.lines || [],
        boxes: primaryResult.boxes || [],
        pageCount: primaryResult.pageCount || 1,
        quality: primaryResult.quality || null,
        visualFeatures: primaryResult.visualFeatures || null,
        forensics: primaryResult.forensics || null,
        attempts: primaryResult.attempts || primaryResult.pages || []
      };

      if (needsSecondary) {
        const secLines = [];
        const secBoxes = [];
        const secConfs = [];

        for (const item of primaryResult.bestImagePaths) {
          try {
            const data = await recognizeWithTesseract(item.path, 'eng+hin');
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

          if (hasGenuineDevanagari(secondaryResult.text, secondaryResult.lines)) {
            const merged = mergeBilingualResults(finalResult, secondaryResult);
            finalResult = {
              ...finalResult,
              ...merged
            };
          } else if (secondaryScore > primaryScore + 2.5) {
            finalResult = {
              ...finalResult,
              ...secondaryResult
            };
          }
        }
      }

      finalResult = normalizeResultPunctuation(finalResult);
      const ocrConfidencePct = Math.max(10, Math.min(99, Math.round(Number(finalResult.avgConfidence || 0) * 100)));

      // Capture the preprocessed enhanced image in memory only when Gemini is configured
      let enhancedImageBase64 = null;
      let enhancedImageMimeType = null;
      if ((process.env.GEMINI_API_KEY || '').trim()) {
        const enhancedPath = primaryResult.bestImagePaths?.[0]?.path || null;
        const candidatePath = enhancedPath || (mimeType === 'image/jpeg' || mimeType === 'image/png' ? resolvedFilePath : null);
        if (candidatePath) {
          try {
            const buf = await fs.readFile(candidatePath);
            if (buf.length > 0 && buf.length <= 4 * 1024 * 1024) {
              enhancedImageBase64 = buf.toString('base64');
              enhancedImageMimeType = enhancedPath ? 'image/png' : mimeType;
            }
          } catch {
            // Non-fatal: continue without image attachment
          }
        }
      }

      return {
        text: finalResult.text.trim(),
        ocrConfidence: ocrConfidencePct,
        pageCount: finalResult.pageCount || 1,
        engineUsed: finalResult.engine,
        variantUsed: finalResult.variant || null,
        lines: finalResult.lines || [],
        boxes: finalResult.boxes || [],
        quality: finalResult.quality || null,
        visualFeatures: finalResult.visualFeatures || null,
        forensics: finalResult.forensics || null,
        attempts: finalResult.attempts || [],
        enhancedImageBase64,
        enhancedImageMimeType
      };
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
          ocrConfidence: text.length > 30 ? 92 : 25,
          pageCount: data?.total || 1,
          engineUsed: 'pdf_parse_fallback',
          variantUsed: 'pdf_text',
          lines: text.split(/\r?\n/).filter(Boolean).map((t, i) => ({
            text: t.trim(),
            confidence: 0.92,
            box: [0, i * 20, 500, i * 20 + 18],
            page: 1,
            cells: []
          })),
          boxes: [],
          quality: null,
          attempts: []
        };
      } finally {
        await parser.destroy?.();
      }
    }

    if (mimeType === 'image/jpeg' || mimeType === 'image/png') {
      const data = await recognizeWithTesseract(filePath, 'eng+hin');
      const norm = normalizeTesseractResult(data, 1);
      return {
        text: norm.text.trim(),
        ocrConfidence: Math.max(10, Math.min(99, Math.round(norm.avgConfidence * 100))),
        pageCount: 1,
        engineUsed: 'tesseract_fallback',
        variantUsed: 'raw_image',
        lines: norm.lines,
        boxes: norm.boxes,
        quality: null,
        attempts: []
      };
    }

    return {
      text: '',
      ocrConfidence: 15,
      pageCount: 1,
      engineUsed: 'none',
      variantUsed: null,
      lines: [],
      boxes: [],
      quality: null,
      attempts: []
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
    const meta = await runPythonWorker([
      '--mode',
      'pdf_page',
      '--input',
      resolvedPdfPath,
      '--page',
      String(Math.max(1, Number(pageNum) || 1)),
      '--output',
      tempOut
    ]);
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
  return runPythonWorker(['--mode', 'merge_pdf', '--output', resolvedOut, '--inputs', ...resolvedInputs]);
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

  const fTamp = frontForensics?.tampering || { riskLevel: 'low', score: 95, signals: [] };
  const bTamp = backForensics?.tampering || { riskLevel: 'low', score: 95, signals: [] };
  const minScore = backForensics ? Math.min(Number(fTamp.score ?? 95), Number(bTamp.score ?? 95)) : Number(fTamp.score ?? 95);
  const riskLevel = minScore <= 55 ? 'high' : minScore <= 78 ? 'medium' : 'low';
  const signals = Array.from(new Set([...(fTamp.signals || []), ...(bTamp.signals || [])]));

  return {
    qr: mergedQr,
    tampering: { riskLevel, score: minScore, signals },
    pdfMetadata: frontForensics?.pdfMetadata || backForensics?.pdfMetadata || null
  };
}

/**
 * Processes Front (and optional Back) files independently via runEnhancedOcr,
 * preserving side-level text, lines, visual features, and forensics for combined classification.
 */
export async function runDualSideOcr({
  frontPath,
  frontMimeType,
  backPath = null,
  backMimeType = null,
  options = {}
}) {
  const frontOcr = await runEnhancedOcr(frontPath, frontMimeType, options);
  const frontLines = tagSideItems(frontOcr.lines, 'front', 0);
  const frontBoxes = tagSideItems(frontOcr.boxes, 'front', 0);

  if (!backPath) {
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

  const backOcr = await runEnhancedOcr(backPath, backMimeType, options);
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
    frontOcrText: frontOcr.text || '',
    backOcrText: backOcr.text || '',
    ocrConfidence: Math.max(10, Math.min(99, combinedConf || frontOcr.ocrConfidence || 15)),
    pageCount: frontPages + Math.max(1, Number(backOcr.pageCount || 1)),
    engineUsed:
      frontOcr.engineUsed === backOcr.engineUsed
        ? frontOcr.engineUsed
        : `${frontOcr.engineUsed}+${backOcr.engineUsed}`,
    variantUsed: [frontOcr.variantUsed, backOcr.variantUsed].filter(Boolean).join(' | ') || null,
    lines: [...frontLines, ...backLines],
    boxes: [...frontBoxes, ...backBoxes],
    frontLines,
    backLines,
    quality: {
      front: frontOcr.quality || null,
      back: backOcr.quality || null,
      isBlurry: Boolean(frontOcr.quality?.isBlurry || backOcr.quality?.isBlurry),
      isLowLight: Boolean(frontOcr.quality?.isLowLight || backOcr.quality?.isLowLight),
      hasShadows: Boolean(frontOcr.quality?.hasShadows || backOcr.quality?.hasShadows)
    },
    visualFeatures: {
      front: frontOcr.visualFeatures || null,
      back: backOcr.visualFeatures || null
    },
    forensics: mergeForensics(frontOcr.forensics, backOcr.forensics),
    attempts: [
      ...(frontOcr.attempts || []).map((a) => ({ ...a, side: 'front' })),
      ...(backOcr.attempts || []).map((a) => ({ ...a, side: 'back' }))
    ],
    enhancedImageBase64: frontOcr.enhancedImageBase64 || backOcr.enhancedImageBase64 || null,
    enhancedImageMimeType: frontOcr.enhancedImageMimeType || backOcr.enhancedImageMimeType || null
  };
}
