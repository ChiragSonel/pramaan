import { classifyDocumentUniversal, hasUsableTextDensity } from './documentClassifierService.js';

/**
 * Universal Document Classification & Dynamic Metadata Extraction Service.
 * Combines spatial bounding-box OCR lines with dynamic schema rules and
 * strict non-fabrication guarantees.
 */

const CATEGORY_MAP = new Set([
  'Identity',
  'Educational',
  'Financial',
  'Business',
  'Legal',
  'Government Certificate',
  'Transport',
  'Employment',
  'Forms',
  'General',
  'Unknown'
]);

const PLACEHOLDER_VALUES = new Set(['-', '--', 'n/a', 'na', 'none', 'null', 'not detected', 'unknown']);

const KNOWN_STOP_LABEL_PATTERN =
  /^(?:full\s+name|name|student\s+name|candidate(?:'s)?\s+name|employee\s+name|father(?:'s)?\s+name|mother(?:'s)?\s+name|s\/o|d\/o|w\/o|c\/o|s\/d\/w\s*of|dob|date\s+of\s+birth|place\s+of\s+birth|gender|sex|blood\s+group|organ\s+donor|document\s+n(?:o|umber)|id\s+n(?:o|umber)|aadhaar|pan|permanent\s+account\s+number|passport|address|issue\s+date|date\s+of\s+issue|date\s+of\s+first\s+issue|expiry\s+date|valid|validity|roll\s+n(?:o|umber)|registration\s+n(?:o|umber)|institution|course|degree|marks|percentage|passing\s+year|invoice|seller|buyer|total|tax|account|bank|ifsc|opening|closing|basic|gross|net|designation|pay\s+period|phone|mobile|email|signature|holder(?:'s)?\s+signature|remarks|verified\s+by\s+digilocker|digitally\s+signed|powered\s+by|digilocker|disclaimer|नाम|पिता\s+का\s+नाम|पता|जन्म\s+तिथि)\b/i;

const ADDRESS_STOP_LABEL_PATTERN =
  /^(?:full\s+name|name|student\s+name|candidate(?:'s)?\s+name|employee\s+name|dob|date\s+of\s+birth|gender|sex|document\s+n(?:o|umber)|id\s+n(?:o|umber)|aadhaar|pan|permanent\s+account\s+number|passport|issue\s+date|expiry\s+date|valid|roll\s+n(?:o|umber)|registration\s+n(?:o|umber)|institution|course|degree|marks|percentage|passing\s+year|invoice|seller|buyer|total|tax|account|bank|ifsc|opening|closing|basic|gross|net|designation|pay\s+period|phone|mobile|email|signature|powered\s+by|verified\s+by\s+digilocker|digitally\s+signed|generated\s+on|download\s+date|digilocker|disclaimer|नाम|पता|जन्म\s+तिथि)\b/i;

/**
 * Masks sensitive bank account digits while keeping the trailing 4 characters visible.
 */
export function maskAccountNumber(raw) {
  if (!raw) return null;
  const cleaned = String(raw).replace(/\s+/g, '');
  if (cleaned.length <= 4) return 'XXXX';
  const last4 = cleaned.slice(-4);
  const maskedPrefix = cleaned.slice(0, -4).replace(/[A-Za-z0-9]/g, 'X');
  return `${maskedPrefix}${last4}`;
}

function normalizeLines(text = '') {
  return String(text)
    .replace(/\r/g, '\n')
    .split('\n')
    .map((line) => line.replace(/[ \t]+/g, ' ').trim())
    .filter(Boolean);
}

function escapeRegex(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function isMeaningfulValue(val) {
  if (!val) return false;
  const trimmed = String(val).trim();
  if (!trimmed || trimmed.length > 260) return false;
  if (PLACEHOLDER_VALUES.has(trimmed.toLowerCase())) return false;
  return /[A-Za-z0-9\u0900-\u097F]/.test(trimmed);
}

function cleanValue(val) {
  if (!val) return null;
  const trimmed = String(val)
    .replace(/^[\s:|\-–—/]+/, '')
    .replace(/[\s|/]+$/, '')
    .trim();
  return isMeaningfulValue(trimmed) ? trimmed : null;
}

/**
 * Converts OCR line/cell match confidence (0-1 or 0-100) into Section 7 status & normalized 0-1 confidence.
 */
function classifyFieldStatus(confNormalized, value) {
  if (!value) {
    return { confidence: null, status: 'missing' };
  }
  const c = Math.max(0.05, Math.min(0.99, Number((Number(confNormalized) || 0.7).toFixed(2))));
  let status = 'low_confidence';
  if (c >= 0.85) status = 'high_confidence';
  else if (c >= 0.70) status = 'medium_confidence';
  return { confidence: c, status };
}

function toNormalizedConf(rawConf, fallback = 0.82) {
  if (rawConf === null || rawConf === undefined || Number.isNaN(Number(rawConf))) {
    return fallback;
  }
  const n = Number(rawConf);
  return n > 1 ? Math.min(0.99, n / 100) : Math.max(0.05, Math.min(0.99, n));
}

function buildField(key, label, result, sourceSide = null) {
  const val = result?.value || null;
  const { confidence, status } = classifyFieldStatus(result?.confidence, val);
  return {
    key,
    label,
    value: val,
    confidence,
    status,
    uncertain: Boolean(val && (result?.uncertain || (confidence !== null && confidence < 0.72))),
    box: val ? result?.box || null : null,
    page: val ? result?.page || null : null,
    sourceSide: val ? result?.sourceSide || sourceSide || 'front' : null
  };
}

/**
 * Normalizes bilingual/OCR-noisy label fragments (e.g. "पिता का नाम । Father's Name | बन",
 * "LegaI Name", "/ame") into a canonical label string for structural matching.
 */
function normalizeLabelCandidate(raw = '') {
  let s = String(raw || '').trim();
  // Strip trailing pipe noise on bilingual headers (e.g. "Father's Name | बन")
  s = s.replace(/\s*[|।]\s*[^:|।]{1,12}$/i, '').trim();
  // Take trailing segment after bilingual separator ("नाम / Name", "पिता का नाम । Father's Name")
  if (/[\/।|]/.test(s)) {
    const parts = s.split(/[\/।|]/).map((p) => p.trim()).filter(Boolean);
    if (parts.length > 0) {
      s = parts[parts.length - 1];
    }
  }
  // Fix common OCR uppercase-I / lowercase-l confusion inside label words (e.g. "LegaI" -> "Legal")
  s = s.replace(/([a-z])I(?=\b|\s|[:\-–—])/g, '$1l');
  return s.replace(/\s*[:\-–—]+$/, '').trim();
}

function matchesLabelToken(raw, bareLabelRegex, labels) {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return false;
  if (bareLabelRegex.test(trimmed)) return true;

  const norm = normalizeLabelCandidate(trimmed);
  if (norm && bareLabelRegex.test(norm)) return true;

  // Handle 1-char clipped label immediately after "/" (e.g. "/ame" -> "Name")
  if (trimmed.includes('/') && norm && norm.length >= 3) {
    const normLower = norm.toLowerCase();
    return labels.some((lbl) => lbl.length >= 4 && lbl.toLowerCase().slice(1) === normLower);
  }
  return false;
}

function isLabelColonText(str = '') {
  return /[A-Za-z\u0900-\u097F]\s*:/.test(String(str || ''));
}

function cleanNextLineCandidate(raw = '') {
  let s = String(raw || '').trim();
  if (!s) return null;
  // Strip embedded trailing bilingual stop-labels (e.g. "NARENDRA SONEL f  F/Father's Name   26032026")
  s = s.replace(/\s+(?:[A-Za-z]{1,2}\s+)?[A-Za-z]{0,4}\/(?:father(?:'s)?\s*name|mother(?:'s)?\s*name|date\s*of\s*birth|signature).*$/i, '').trim();
  if (/\s{2,}/.test(s)) {
    const segs = s.split(/\s{2,}/);
    const kept = [segs[0]];
    for (let k = 1; k < segs.length; k++) {
      if (segs[k].includes(':') || KNOWN_STOP_LABEL_PATTERN.test(segs[k]) || /^\d{6,}$/.test(segs[k].trim())) break;
      kept.push(segs[k]);
    }
    s = kept.join(' ');
  }
  return cleanValue(s);
}

function isValidDateLikeValue(val) {
  const cleaned = cleanValue(val);
  if (!cleaned) return false;
  if (KNOWN_STOP_LABEL_PATTERN.test(cleaned)) return false;
  if (/\b(?:signature|validity|place\s+of\s+birth|blood\s+group|organ\s+donor)\b/i.test(cleaned)) return false;
  return (
    /\b\d{1,2}[\/.\-]\d{1,2}[\/.\-]\d{2,4}\b/.test(cleaned) ||
    /\b(?:19|20)\d{2}[\/.\-]\d{1,2}[\/.\-]\d{1,2}\b/.test(cleaned) ||
    /\b\d{1,2}\s+[A-Za-z]{3,9}[,\s\-]+(?:19|20)\d{2}\b/i.test(cleaned) ||
    /^(?:19|20)\d{2}$/.test(cleaned.trim())
  );
}

/**
 * Spatial label-value extractor leveraging bounding-box cells, horizontal alignment,
 * and column-aware vertical stacking (below or side-by-side) to avoid mixing adjacent columns.
 */
function extractSpatialLabeledField(ocrLines, textLines, labels, options = {}) {
  const { allowNextLine = true, valueValidator = null } = options;
  const labelPattern = labels.map(escapeRegex).join('|');
  // Allow optional short bilingual prefix before "/" or short list index (e.g. "71 NAME:", "/Name", "नाम / Name")
  const bilingualPrefix = '(?:[A-Za-z0-9\\u0900-\\u097F.\\s]{0,20}\\/\\s*|\\d{1,3}[.)]?\\s+)?';
  const inlineRegex = new RegExp(`^${bilingualPrefix}(?:${labelPattern})\\s*(?:[:\\-–—]|is)\\s*(.+)$`, 'i');
  const bareLabelRegex = new RegExp(`^${bilingualPrefix}(?:${labelPattern})\\s*[:\\-–—]?$`, 'i');
  const midLineRegex = new RegExp(`(?:^|[|\\t]|\\s{2,}|\\b\\d{1,3}\\s+)${bilingualPrefix}(?:${labelPattern})\\s*[:\\-–—]\\s*([^|\\n]+)`, 'i');

  const isStopOrLabelText = (txt) => {
    const t = String(txt || '').trim();
    if (!t) return true;
    if (KNOWN_STOP_LABEL_PATTERN.test(t)) return true;
    if (matchesLabelToken(t, bareLabelRegex, labels)) return true;
    return /^(?:[A-Za-z0-9\u0900-\u097F.\s]{0,16}\/\s*)?(?:signature|validity|valid\s*(?:upto|till)|place\s+of\s+birth|blood\s+group|organ\s+donor|remarks)\b/i.test(t);
  };

  const sanitizeInlineCandidate = (raw) => {
    let candidate = cleanValue(raw);
    if (!candidate) return null;
    if (/[|]/.test(candidate)) {
      candidate = cleanValue(candidate.split(/[|]/)[0]);
    }
    if (candidate && /\s{2,}[A-Za-z0-9\u0900-\u097F/]/.test(candidate)) {
      const splitSegments = candidate.split(/\s{2,}/);
      const kept = [splitSegments[0]];
      for (let s = 1; s < splitSegments.length; s++) {
        if (splitSegments[s].includes(':') || isStopOrLabelText(splitSegments[s])) break;
        kept.push(splitSegments[s]);
      }
      candidate = cleanValue(kept.join(' '));
    }
    // Strip trailing stop-label fragments attached by single space (e.g. "16-08-2006 Blood Group: --")
    candidate = cleanValue(
      String(candidate || '').replace(
        /\s+(?:[A-Za-z]{0,4}\/)?(?:blood\s+group|organ\s+donor|signature|validity(?:\s*\([a-z]+\))?|place\s+of\s+birth|sex|gender|dob|date\s+of\s+(?:birth|issue|first\s+issue))\b.*$/i,
        ''
      )
    );
    return candidate;
  };

  if (Array.isArray(ocrLines) && ocrLines.length > 0) {
    // Pass 1A: Prefer explicit "Label: Value" / "Label - Value" across all rows first
    for (let i = 0; i < ocrLines.length; i++) {
      const line = ocrLines[i];
      const lineText = String(line.text || '').trim();
      const lineConf = toNormalizedConf(line.confidence, 0.85);
      const cells = Array.isArray(line.cells) ? line.cells : [];

      for (const cell of cells) {
        const cellNorm = String(cell.text || '').replace(/([a-z])I(?=\b|\s|[:\-–—])/g, '$1l').trim();
        const cellInline = cellNorm.match(inlineRegex) || cellNorm.match(midLineRegex);
        if (cellInline) {
          const candidate = sanitizeInlineCandidate(cellInline[1]);
          if (candidate && !isStopOrLabelText(candidate) && (!valueValidator || valueValidator(candidate))) {
            return {
              value: candidate,
              confidence: toNormalizedConf(cell.confidence, lineConf),
              box: cell.box || line.box || null,
              page: cell.page || line.page || 1
            };
          }
        }
      }

      const lineNorm = lineText.replace(/([a-z])I(?=\b|\s|[:\-–—])/g, '$1l');
      const inlineMatch = lineNorm.match(inlineRegex) || lineNorm.match(midLineRegex);
      if (inlineMatch) {
        const candidate = sanitizeInlineCandidate(inlineMatch[1]);
        if (candidate && !isStopOrLabelText(candidate) && (!valueValidator || valueValidator(candidate))) {
          return {
            value: candidate,
            confidence: lineConf,
            box: line.box || null,
            page: line.page || 1
          };
        }
      }
    }

    // Pass 1B: Spatial adjacent-cell (side-by-side) & vertical column-stacking (below) fallback
    for (let i = 0; i < ocrLines.length; i++) {
      const line = ocrLines[i];
      const lineText = String(line.text || '').trim();
      const lineConf = toNormalizedConf(line.confidence, 0.85);
      const cells = Array.isArray(line.cells) ? line.cells : [];

      if (cells.length >= 2) {
        for (let c = 0; c < cells.length; c++) {
          const cellTxt = String(cells[c].text || '').trim();
          const prevTxt = c > 0 ? String(cells[c - 1].text || '').trim() : '';
          const labelBox = cells[c].box || [0, 0, 0, 0];
          const prevBox = c > 0 ? cells[c - 1].box || [0, 0, 0, 0] : null;
          const nextBox = c + 1 < cells.length ? cells[c + 1].box || [0, 0, 0, 0] : null;
          const hasWideColumnGapToNext =
            nextBox && nextBox[0] - labelBox[2] >= Math.max(18, (labelBox[3] - labelBox[1]) * 0.85);
          const isTightAfterPrev =
            prevBox &&
            prevTxt &&
            !hasWideColumnGapToNext &&
            labelBox[0] - prevBox[2] <= Math.max(12, (labelBox[3] - labelBox[1]) * 0.75);

          if (!isTightAfterPrev && matchesLabelToken(cellTxt, bareLabelRegex, labels)) {
            // 1) Try immediate right-hand cell(s) on the same row
            if (c + 1 < cells.length) {
              const valParts = [];
              const valConfs = [];
              let prevX2 = labelBox[2];
              const labelH = Math.max(10, labelBox[3] - labelBox[1]);
              for (let k = c + 1; k < cells.length; k++) {
                const nextCell = cells[k];
                const nextTxt = String(nextCell.text || '').trim();
                if (isLabelColonText(nextTxt) || isStopOrLabelText(nextTxt)) break;
                const nb = nextCell.box;
                // Skip rotated far-right margin text (e.g. vertical "Date of First Issue" stamp on DL)
                if (nb && (nb[3] - nb[1]) > (nb[2] - nb[0]) * 2.0 && (nb[2] - nb[0]) < 65) {
                  break;
                }
                const gapFromPrev = nb ? nb[0] - prevX2 : 0;
                if (valParts.length === 0 && nb && gapFromPrev > Math.max(220, labelH * 5.5)) {
                  break;
                }
                if (valParts.length > 0 && nb && gapFromPrev > 85) {
                  break;
                }
                valParts.push(nextTxt);
                valConfs.push(toNormalizedConf(nextCell.confidence, lineConf));
                prevX2 = nb ? nb[2] : prevX2;
              }
              const joined = cleanValue(valParts.join(' '));
              if (joined && !isStopOrLabelText(joined) && (!valueValidator || valueValidator(joined))) {
                const meanConf = valConfs.reduce((a, b) => a + b, 0) / Math.max(1, valConfs.length);
                return {
                  value: joined,
                  confidence: Number(meanConf.toFixed(2)),
                  box: line.box || null,
                  page: line.page || 1
                };
              }
            }

            // 2) Cell-level vertical column alignment: value sits below this column label (1-2 rows down)
            if (allowNextLine) {
              const labelH = Math.max(10, labelBox[3] - labelBox[1]);
              const labelCx = (labelBox[0] + labelBox[2]) / 2;
              let bestMatch = null;
              let bestDist = Infinity;

              for (let step = 1; step <= 2 && i + step < ocrLines.length; step++) {
                const nextLine = ocrLines[i + step];
                if (nextLine.page !== line.page) break;
                const nBox = nextLine.box || [0, 0, 500, 20];
                const vGap = nBox[1] - labelBox[3];
                if (vGap < -8 || vGap > Math.max(70, labelH * 3.8)) continue;

                const nCells = Array.isArray(nextLine.cells) && nextLine.cells.length > 0
                  ? nextLine.cells
                  : [{ text: nextLine.text, box: nBox, confidence: nextLine.confidence, page: nextLine.page }];

                for (const nc of nCells) {
                  const candTxt = cleanNextLineCandidate(nc.text);
                  if (!candTxt || isLabelColonText(candTxt) || isStopOrLabelText(candTxt)) continue;
                  if (valueValidator && !valueValidator(candTxt)) continue;
                  const cBox = nc.box || nBox;
                  const horizOverlap = Math.min(labelBox[2] + 90, cBox[2]) - Math.max(labelBox[0] - 40, cBox[0]);
                  if (horizOverlap <= 0) continue;
                  const cCx = (cBox[0] + cBox[2]) / 2;
                  const dist = Math.abs(cCx - labelCx) + (step - 1) * 25;
                  if (dist < bestDist) {
                    bestDist = dist;
                    bestMatch = {
                      value: candTxt,
                      confidence: toNormalizedConf(nc.confidence, lineConf * 0.93),
                      box: cBox,
                      page: nc.page || nextLine.page || 1
                    };
                  }
                }
                if (bestMatch) return bestMatch;
              }
            }
          }
        }
      }

      if (allowNextLine && matchesLabelToken(lineText, bareLabelRegex, labels) && i + 1 < ocrLines.length) {
        const lBox = line.box || [0, 0, 500, 20];
        const lH = Math.max(10, lBox[3] - lBox[1]);
        for (let step = 1; step <= 2 && i + step < ocrLines.length; step++) {
          const nextLine = ocrLines[i + step];
          if (nextLine.page !== line.page) break;
          const nBox = nextLine.box || [0, 0, 500, 20];
          const verticalGap = nBox[1] - lBox[3];
          const horizOverlap = Math.min(lBox[2] + 180, nBox[2]) - Math.max(lBox[0] - 40, nBox[0]);
          const nextCandidate = cleanNextLineCandidate(nextLine.text);
          if (
            nextCandidate &&
            !isLabelColonText(nextCandidate) &&
            !isStopOrLabelText(nextCandidate) &&
            verticalGap <= Math.max(60, lH * 3.5) &&
            horizOverlap > 0 &&
            (!valueValidator || valueValidator(nextCandidate))
          ) {
            return {
              value: nextCandidate,
              confidence: toNormalizedConf(nextLine.confidence, lineConf * 0.94),
              box: nextLine.box || null,
              page: nextLine.page || 1
            };
          }
        }
      }
    }
  }

  // Pass 2: Plain line text fallback (supports inline, mid-line, and values 1-2 lines below)
  for (let i = 0; i < textLines.length; i++) {
    const line = textLines[i].replace(/([a-z])I(?=\b|\s|[:\-–—])/g, '$1l');
    const inlineMatch = line.match(inlineRegex) || line.match(midLineRegex);
    if (inlineMatch) {
      const candidate = sanitizeInlineCandidate(inlineMatch[1]);
      if (candidate && !isStopOrLabelText(candidate) && (!valueValidator || valueValidator(candidate))) {
        return { value: candidate, confidence: 0.88 };
      }
    }

    const bareOrHeaderMatch =
      matchesLabelToken(textLines[i], bareLabelRegex, labels) ||
      new RegExp(`(?:^|\\s{2,}|\\/)${bilingualPrefix}(?:${labelPattern})\\s*[:\\-–—]?(?:\\s{2,}|$)`, 'i').test(textLines[i]);

    if (allowNextLine && bareOrHeaderMatch && i + 1 < textLines.length) {
      for (let step = 1; step <= 2 && i + step < textLines.length; step++) {
        const nextCandidate = cleanNextLineCandidate(textLines[i + step]);
        if (
          nextCandidate &&
          !isLabelColonText(nextCandidate) &&
          !isStopOrLabelText(nextCandidate) &&
          (!valueValidator || valueValidator(nextCandidate))
        ) {
          return { value: nextCandidate, confidence: step === 1 ? 0.80 : 0.74 };
        }
      }
    }
  }

  return { value: null, confidence: null };
}

function extractFirstRegex(text, regex, groupIndex = 1, ocrLines = [], fallbackConf = 0.82) {
  const match = String(text).match(regex);
  const val = cleanValue(match?.[groupIndex]);
  if (!val) return { value: null, confidence: null };

  // Use the matched OCR line's actual confidence and bounding box if available
  const matchingLine = (ocrLines || []).find((l) => String(l.text || '').includes(val));
  const conf = matchingLine ? toNormalizedConf(matchingLine.confidence, fallbackConf) : fallbackConf;
  return {
    value: val,
    confidence: conf,
    box: matchingLine?.box || null,
    page: matchingLine?.page || null
  };
}

function extractDateByLabels(ocrLines, textLines, text, labels, fallbackRegex = null) {
  const labeled = extractSpatialLabeledField(ocrLines, textLines, labels, {
    valueValidator: isValidDateLikeValue
  });
  if (labeled.value) return labeled;
  if (fallbackRegex) {
    const fb = extractFirstRegex(text, fallbackRegex, 1, ocrLines, 0.78);
    if (fb.value && isValidDateLikeValue(fb.value)) return fb;
  }
  return { value: null, confidence: null };
}

function extractAmountByLabels(ocrLines, textLines, text, labels, fallbackRegex = null) {
  const labeled = extractSpatialLabeledField(ocrLines, textLines, labels);
  if (labeled.value) {
    const numMatch = labeled.value.match(
      /((?:INR|USD|EUR|GBP|Rs\.?|₹|\$)\s*[\d,]+(?:\.\d{1,2})?|[\d,]+(?:\.\d{1,2}))/i
    );
    if (numMatch) return { value: cleanValue(numMatch[1]), confidence: labeled.confidence };
    return labeled;
  }
  if (fallbackRegex) {
    return extractFirstRegex(text, fallbackRegex, 1, ocrLines, 0.76);
  }
  return { value: null, confidence: null };
}

/**
 * Extracts single-line or multiline addresses while preserving spaces, punctuation, and PIN/ZIP
 * codes, and preventing nearby column fields from leaking into the address.
 */
function extractMultilineAddress(ocrLines, textLines) {
  const addrGroups = [
    ['address', 'residential address', 'registered address', 'permanent address', 'correspondence address', 'present address'],
    ['पता']
  ];

  for (const addrLabels of addrGroups) {
    const labelPattern = addrLabels.map(escapeRegex).join('|');
    const startRegex = new RegExp(`^(?:${labelPattern})\\s*(?:[:\\-–—]|is)?\\s*(.*)$`, 'i');

    if (Array.isArray(ocrLines) && ocrLines.length > 0) {
      for (let i = 0; i < ocrLines.length; i++) {
        const line = ocrLines[i];
        const match = String(line.text || '').match(startRegex);
        if (!match) continue;

        const labelBox = line.box || [0, 0, 500, 20];
        const parts = [];
        const confs = [];

        let inlinePart = cleanValue(match[1]);
        if (inlinePart && /\s{3,}/.test(inlinePart)) {
          const segments = inlinePart.split(/\s{3,}/);
          const addrSegs = [];
          for (const seg of segments) {
            if (seg.includes(':') || KNOWN_STOP_LABEL_PATTERN.test(seg)) break;
            addrSegs.push(seg);
          }
          inlinePart = cleanValue(addrSegs.join(' '));
        }
        if (inlinePart) {
          parts.push(inlinePart);
          confs.push(toNormalizedConf(line.confidence, 0.88));
        }

        let prevBottom = labelBox[3];
        const lineH = Math.max(12, labelBox[3] - labelBox[1]);

        for (let j = i + 1; j < Math.min(ocrLines.length, i + 6); j++) {
          const next = ocrLines[j];
          if (next.page !== line.page) break;
          const nBox = next.box || [0, 0, 500, 20];
          if (nBox[1] - prevBottom > lineH * 2.2) break;
          if (Math.abs(nBox[0] - labelBox[0]) > 220 && nBox[0] > labelBox[2]) break;

          let nextTxt = String(next.text || '').trim();
          if (!nextTxt || (nextTxt.includes(':') && !/^(?:s\/o|d\/o|w\/o|c\/o)\b/i.test(nextTxt)) || ADDRESS_STOP_LABEL_PATTERN.test(nextTxt)) break;
          if (/\s{3,}/.test(nextTxt)) {
            nextTxt = nextTxt.split(/\s{3,}/)[0].trim();
          }
          const cleaned = cleanValue(nextTxt);
          if (!cleaned) break;

          parts.push(cleaned);
          confs.push(toNormalizedConf(next.confidence, 0.85));
          prevBottom = nBox[3];
          if (/\b[1-9]\d{5}\b/.test(cleaned)) break;
        }

        const joined = cleanValue(parts.join(', ').replace(/,\s*,+/g, ', '));
        if (joined) {
          const meanConf = confs.reduce((a, b) => a + b, 0) / Math.max(1, confs.length);
          return { value: joined, confidence: Number(meanConf.toFixed(2)) };
        }
      }
    }

    for (let i = 0; i < textLines.length; i++) {
      const match = textLines[i].match(startRegex);
      if (!match) continue;
      const parts = [];
      const first = cleanValue(match[1]);
      if (first) parts.push(first);

      for (let j = i + 1; j < Math.min(textLines.length, i + 5); j++) {
        if ((textLines[j].includes(':') && !/^(?:s\/o|d\/o|w\/o|c\/o)\b/i.test(textLines[j])) || ADDRESS_STOP_LABEL_PATTERN.test(textLines[j])) break;
        const nextPart = cleanValue(textLines[j]);
        if (!nextPart) break;
        parts.push(nextPart);
        if (/\b[1-9]\d{5}\b/.test(nextPart)) break;
      }

      const joined = cleanValue(parts.join(', ').replace(/,\s*,+/g, ', '));
      if (joined) {
        return { value: joined, confidence: 0.84 };
      }
    }
  }

  // Fallback for Aadhaar/ID back sides when "Address:" header is missing/noisy: capture S/O..PIN block
  const relationRe = /^(?:s\/o|d\/o|w\/o|c\/o)\b[:.\-\s]+/i;
  for (let i = 0; i < textLines.length; i++) {
    if (!relationRe.test(textLines[i])) continue;
    const parts = [cleanValue(textLines[i])].filter(Boolean);
    let hasPin = /\b[1-9]\d{5}\b/.test(textLines[i]);
    for (let j = i + 1; j < Math.min(textLines.length, i + 6) && !hasPin; j++) {
      const cand = cleanValue(textLines[j]);
      if (!cand || ADDRESS_STOP_LABEL_PATTERN.test(cand) || /\bvid\b|\b\d{4}\s\d{4}\s\d{4}\b/i.test(cand)) break;
      parts.push(cand);
      if (/\b[1-9]\d{5}\b/.test(cand)) hasPin = true;
    }
    if (hasPin && parts.length >= 1) {
      return { value: parts.join(', ').replace(/,\s*,+/g, ', '), confidence: 0.82 };
    }
  }

  return { value: null, confidence: null };
}

/**
 * Computes OCR text clarity confidence (0-100) separately from document authenticity confidence.
 */
export function computeOcrExtractionConfidence(text, rawOcrConfidence = null) {
  const trimmed = (text || '').trim();
  if (!trimmed) return 15;

  const words = trimmed.split(/\s+/).filter((w) => /[A-Za-z0-9\u0900-\u097F]/.test(w));
  const printableChars = (trimmed.match(/[A-Za-z0-9\u0900-\u097F\s.,:/\-()₹$%@#&]/g) || []).length;
  const printableRatio = trimmed.length > 0 ? printableChars / trimmed.length : 0;

  let clarityScore = Math.round(printableRatio * 96);
  if (words.length < 4) clarityScore = Math.min(clarityScore, 35);
  else if (words.length < 12) clarityScore = Math.min(clarityScore, 72);

  if (Number.isFinite(rawOcrConfidence) && rawOcrConfidence > 0) {
    const normalized = rawOcrConfidence <= 1 ? rawOcrConfidence * 100 : rawOcrConfidence;
    clarityScore = Math.round(normalized * 0.72 + clarityScore * 0.28);
  }

  return Math.max(10, Math.min(99, clarityScore));
}

/**
 * Classifies a document into category and specific documentType from extracted OCR content.
 */
export function classifyDocument(text, originalName = '', extra = {}) {
  const res = classifyDocumentUniversal({
    text,
    frontText: extra.frontText || '',
    backText: extra.backText || '',
    originalName,
    visualFeatures: extra.visualFeatures || {},
    forensics: extra.forensics || {},
    documentTypeHint: extra.documentTypeHint || ''
  });
  return {
    category: res.category,
    documentType: res.documentType,
    classificationConfidence: res.classificationConfidencePct,
    classificationConfidenceFloat: res.classificationConfidence,
    classificationStatus: res.classificationStatus,
    reason: res.reason,
    topCandidates: res.topCandidates
  };
}

function extractUnlabeledIdName(ocrLines, textLines, documentType) {
  if (!['Aadhaar Card', 'PAN Card', 'Voter ID', 'Driving Licence', 'Identity Document'].includes(documentType)) {
    return { value: null, confidence: null };
  }

  const lines =
    Array.isArray(ocrLines) && ocrLines.length > 0
      ? ocrLines.map((l) => ({ text: String(l.text || ''), confidence: toNormalizedConf(l.confidence, 0.85) }))
      : (textLines || []).map((t) => ({ text: String(t || ''), confidence: 0.82 }));

  // Strongly prefer an explicit DOB/YOB label anchor before falling back to bare dates (which can appear in addresses)
  let anchorIdx = lines.findIndex((l) =>
    /(?:date\s*of\s*birth|d\.?[o0]\.?[b8]\.?|[o0]0[b8]|year\s*of\s*birth|\byob\b|जन्म\s*तिथि)/i.test(l.text)
  );
  if (anchorIdx <= 0) {
    anchorIdx = lines.findIndex((l) =>
      /\b(?:\d{2}[\/.\-]\d{2}[\/.\-](?:19|20)\d{2}|(?:19|20)\d{2}[\/.\-]\d{2}[\/.\-]\d{2})\b/.test(l.text)
    );
  }
  if (anchorIdx <= 0) {
    anchorIdx = lines.findIndex((l) => /\b(?:male|female|transgender|पुरुष|महिला)\b/i.test(l.text));
  }
  if (anchorIdx <= 0 && documentType === 'Aadhaar Card') {
    anchorIdx = lines.findIndex((l) => /\b[2-9]\d{3}\s?\d{4}\s?\d{4}\b/.test(l.text));
  }

  const boilerplateRe =
    /\b(government|india|govt|unique|identification|authority|uidai|aadhaar|aadhar|mera|pehchan|income|tax|department|permanent|account|number|card|male|female|transgender|dob|birth|issued|download|address|enrolment|enrollment|vid|help|gov|org|election|commission|driving|licence|license|republic|father|mother|guardian|husband|wife|son|daughter|signature|sign|name|date|gender|sex|minor|valid|validity|to|of|the|and|for)\b/i;

  const isCleanCandidate = (rawLine, lineConf, allowDevanagari = false) => {
    let raw = String(rawLine || '').trim();
    if (!raw) return null;
    // Skip guardian / relation lines ("S/O ...", "D/O ...", "W/O ...", "C/O ...")
    if (/^\s*(?:s\/o|d\/o|w\/o|c\/o|s\/d\/w)\b/i.test(raw)) return null;
    if (/[\u0900-\u097F]/.test(raw) && /[A-Za-z]{2,}/.test(raw)) {
      const latinSeg = raw.replace(/[\u0900-\u097F|\/]+/g, ' ').trim();
      if (latinSeg) raw = latinSeg;
    }
    raw = raw.replace(/^[^A-Za-z\u0900-\u097F]+|[^A-Za-z\u0900-\u097F.]+$/g, '').trim();
    const cleaned = cleanValue(raw);
    if (!cleaned || cleaned.length < 3 || cleaned.length > 52) return null;
    if (/\d|[:@]/.test(cleaned) || boilerplateRe.test(cleaned) || !isValidPersonName(cleaned)) return null;

    if (!allowDevanagari) {
      if (!/^[A-Za-z][A-Za-z.'\s-]{2,50}$/.test(cleaned)) return null;
    } else if (!/^[\u0900-\u097FA-Za-z][\u0900-\u097FA-Za-z.'\s-]{2,50}$/.test(cleaned)) {
      return null;
    }

    const words = cleaned.split(/\s+/).filter(Boolean);
    if (words.length < 1 || words.length > 5 || !words.some((w) => w.length >= 2)) return null;
    if (lineConf < 0.42) return null;
    return cleaned;
  };

  // If a Father/Guardian label appears above the DOB/Gender anchor, look above the guardian line first
  // so an unlabeled cardholder name is never confused with a guardian name.
  const guardianLabelIdx = lines.findIndex(
    (l, idx) => idx > 0 && idx < anchorIdx && /(?:father(?:'s)?\s*name|mother(?:'s)?\s*name|guardian\s*name|पिता\s*का\s*नाम)/i.test(l.text)
  );
  const searchAnchors = guardianLabelIdx > 0 ? [guardianLabelIdx, anchorIdx] : [anchorIdx];

  for (const allowDevanagari of [false, true]) {
    for (const anchor of searchAnchors) {
      if (anchor <= 0) continue;
      for (let i = anchor - 1; i >= Math.max(0, anchor - 8); i--) {
        const cleaned = isCleanCandidate(lines[i].text, lines[i].confidence, allowDevanagari);
        if (cleaned) {
          return {
            value: cleaned,
            confidence: Number((Math.max(0.45, lines[i].confidence) * 0.92).toFixed(2))
          };
        }
      }
    }

    // Top-down fallback for Aadhaar / PAN when address or S/O sits between Name and DOB:
    // look immediately below "Government of India" / "To" / "Permanent Account Number Card"
    const topHeaderIdx = lines.findIndex((l) =>
      /(?:government\s+of\s+india|unique\s+identification|भारत\s+सरकार|^\s*to\s*$|permanent\s+account\s+number\s+card|\b[A-Z]{5}\d{4}[A-Z]\b)/i.test(
        l.text
      )
    );
    if (topHeaderIdx >= 0) {
      for (let i = topHeaderIdx + 1; i < Math.min(lines.length, topHeaderIdx + 6); i++) {
        if (/(?:enrolment|enrollment|aadhaar|father|dob|date\s*of\s*birth)/i.test(lines[i].text)) continue;
        const cleaned = isCleanCandidate(lines[i].text, lines[i].confidence, allowDevanagari);
        if (cleaned) {
          return {
            value: cleaned,
            confidence: Number((Math.max(0.45, lines[i].confidence) * 0.90).toFixed(2))
          };
        }
      }
    }
  }

  return { value: null, confidence: null };
}

function normalizeDateToken(result) {
  if (!result?.value) return result;
  const m = String(result.value).match(/(\d{1,2}[\/.\-]\d{1,2}[\/.\-]\d{2,4}|\d{4}[\/.\-]\d{1,2}[\/.\-]\d{1,2}|\b(?:19|20)\d{2}\b)/);
  if (!m) return result;
  return { ...result, value: m[1] };
}

const ADDRESS_OR_NON_NAME_RE =
  /\b(?:road|rd|street|st|lane|nagar|colony|sector|phase|block|plot|flat|house|floor|district|dist|tehsil|taluka|village|post|pin|pincode|state|india|pradesh|maharashtra|karnataka|gujarat|delhi|mumbai|pune|indore|bengaluru|bangalore|chennai|kolkata|hyderabad|address|signature|validity|valid|minor)\b/i;

const NON_NAME_SINGLE_WORDS = new Set([
  'of', 'the', 'and', 'for', 'from', 'to', 'in', 'on', 'by', 'with', 'at', 'as', 'is', 'or',
  'yes', 'no', 'na', 'nil', 'male', 'female', 'transgender', 'other', 'minor', 'signature', 'sign',
  'validity', 'valid', 'name', 'date', 'birth', 'dob', 'sex', 'gender', 'card', 'govt', 'government',
  'india', 'department', 'authority', 'number', 'permanent', 'account', 'income', 'tax', 'form', 'nt', 'tr'
]);

function dedupeRepeatedPhrase(val) {
  const cleaned = cleanValue(val);
  if (!cleaned) return null;
  const words = cleaned.split(/\s+/);
  if (words.length >= 2 && words.length % 2 === 0) {
    const mid = words.length / 2;
    const first = words.slice(0, mid).join(' ');
    const second = words.slice(mid).join(' ');
    if (first.toLowerCase() === second.toLowerCase()) {
      return first;
    }
  }
  return cleaned;
}

function isValidPersonName(val) {
  const cleaned = cleanValue(val);
  if (!cleaned || cleaned.length < 2 || cleaned.length > 60) return false;
  if (/\d|[:@]/.test(cleaned)) return false;
  if (ADDRESS_OR_NON_NAME_RE.test(cleaned)) return false;
  const words = cleaned.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0 || words.every((w) => NON_NAME_SINGLE_WORDS.has(w))) return false;
  return /[A-Za-z\u0900-\u097F]{2,}/.test(cleaned);
}

function extractGuardianName(ocrLines, textLines, text) {
  const labeled = extractSpatialLabeledField(
    ocrLines,
    textLines,
    ["father's name", 'father name', "mother's name", 'mother name', 'guardian name', 'पिता का नाम', 'माता का नाम'],
    { valueValidator: isValidPersonName }
  );
  if (labeled.value) return { ...labeled, value: dedupeRepeatedPhrase(labeled.value) };

  // Extract S/O, D/O, W/O, C/O, S/D/W/O, S/D/W of, Son/Daughter/Wife of name before any comma or house number
  const relMatch = extractFirstRegex(
    text,
    /(?:^|[\s:;])(?:s\/d\/w\/o|s\/d\/w\s*of|s\/w\/d\s*of|son\/daughter\/wife\s+of|s\/o|d\/o|w\/o|c\/o)\s*[:\-–—.]?\s*([A-Za-z\u0900-\u097F][A-Za-z\u0900-\u097F.\s']{1,42}?)(?=,|\s+\d|\r?\n|$)/im,
    1,
    ocrLines,
    0.84
  );
  if (relMatch.value && isValidPersonName(relMatch.value)) {
    return { value: dedupeRepeatedPhrase(relMatch.value), confidence: relMatch.confidence };
  }
  return { value: null, confidence: null };
}

function extractPinCode(addressResult, text, ocrLines) {
  if (addressResult?.value) {
    const m = String(addressResult.value).match(/\b([1-9]\d{5})\b/);
    if (m) {
      return { value: m[1], confidence: addressResult.confidence ?? 0.85, sourceSide: addressResult.sourceSide };
    }
  }
  const explicitPin = extractFirstRegex(
    text,
    /(?:pin\s*(?:code)?|pincode|postal\s*code)\s*[:\-–—]?\s*([1-9]\d{5})\b/i,
    1,
    ocrLines,
    0.86
  );
  if (explicitPin.value) return explicitPin;

  const dashPin = extractFirstRegex(text, /[,–—-]\s*([1-9]\d{5})\b/, 1, ocrLines, 0.82);
  if (dashPin.value) return dashPin;
  return { value: null, confidence: null };
}

function extractIdentityFields(text, textLines, ocrLines, documentType) {
  let fullName = extractSpatialLabeledField(
    ocrLines,
    textLines,
    ['full name', 'name', 'holder name', 'cardholder name'],
    { valueValidator: isValidPersonName }
  );
  if (!fullName.value) {
    fullName = extractSpatialLabeledField(ocrLines, textLines, ['नाम'], { valueValidator: isValidPersonName });
  }
  if (!fullName.value) {
    fullName = extractUnlabeledIdName(ocrLines, textLines, documentType);
  }
  if (fullName.value) {
    fullName = { ...fullName, value: dedupeRepeatedPhrase(fullName.value) };
  }
  const fathersName = extractGuardianName(ocrLines, textLines, text);
  let dob = extractDateByLabels(
    ocrLines,
    textLines,
    text,
    ['date of birth', 'dob', 'd0b', 'do8', '008', 'd.o.b', 'birth date', 'year of birth', 'जन्म तिथि'],
    /(?:^|[\s/|])(?:date\s*of\s*birth|d\.?[o0]\.?[b8]\.?|[o0]0[b8]|year\s*of\s*birth|जन्म\s*तिथि)\s*[:\-–—]?\s*(\d{1,2}[\/.\-]\d{1,2}[\/.\-]\d{2,4}|\d{4}[\/.\-]\d{1,2}[\/.\-]\d{1,2})/i
  );
  if (!dob.value && (documentType === 'Aadhaar Card' || documentType === 'PAN Card')) {
    dob = extractFirstRegex(
      text,
      /\b((?:19|20)\d{2}[\/.\-]\d{2}[\/.\-]\d{2}|\d{2}[\/.\-]\d{2}[\/.\-](?:19|20)\d{2})\b/,
      1,
      ocrLines,
      0.86
    );
  }
  if (!dob.value) {
    dob = extractFirstRegex(
      text,
      /(?:year\s*of\s*birth|yob|dob|जन्म\s*तिथि)\s*[:\-–—/]?\s*((?:19|20)\d{2})/i,
      1,
      ocrLines,
      0.82
    );
  }
  dob = normalizeDateToken(dob);

  let gender = extractSpatialLabeledField(ocrLines, textLines, ['gender', 'sex', 'लिंग']);
  if (!gender.value) {
    gender = extractFirstRegex(text, /\b(Male|Female|Transgender|Other|पुरुष|महिला)\b/i, 1, ocrLines, 0.80);
  }

  const isValidIdentityNumber = (val) => {
    const cleaned = cleanValue(val);
    if (!cleaned || KNOWN_STOP_LABEL_PATTERN.test(cleaned)) return false;
    if (/^(?:card|minor|signature|valid|validity|male|female)$/i.test(cleaned)) return false;
    if (documentType === 'PAN Card') return /^[A-Z]{5}\d{4}[A-Z]$/i.test(cleaned.replace(/\s+/g, ''));
    if (documentType === 'Aadhaar Card') {
      const compact = cleaned.replace(/\s+/g, '');
      return /^(?:[2-9]\d{11}|[xX*]{4,8}\d{4})$/.test(compact);
    }
    return /\d/.test(cleaned) && cleaned.length >= 6 && cleaned.length <= 28;
  };

  let docNumber = extractSpatialLabeledField(
    ocrLines,
    textLines,
    [
      'document number',
      'document no',
      'id number',
      'id no',
      'aadhaar number',
      'aadhaar no',
      'masked aadhaar',
      'permanent account number (pan)',
      'permanent account number',
      'pan number',
      'pan no',
      'pan',
      'passport number',
      'passport no',
      'dl number',
      'dl no',
      'licence number',
      'licence no',
      'license number',
      'license no',
      'पहचान संख्या'
    ],
    { valueValidator: isValidIdentityNumber }
  );
  if (!docNumber.value && documentType === 'Aadhaar Card') {
    // Strip 16-digit VID lines so VID is never mistaken for the 12-digit Aadhaar number
    const textWithoutVid = text.replace(/(?:vid\s*[:\-]?\s*)?\b\d{4}\s?\d{4}\s?\d{4}\s?\d{4}\b/gi, ' ');
    docNumber = extractFirstRegex(textWithoutVid, /\b([2-9]\d{3}\s?\d{4}\s?\d{4})\b/, 1, ocrLines, 0.86);
    if (!docNumber.value) {
      docNumber = extractFirstRegex(textWithoutVid, /\b((?:[xX*]{4}\s?){1,2}\d{4})\b/, 1, ocrLines, 0.85);
    }
    if (!docNumber.value) {
      docNumber = extractFirstRegex(textWithoutVid, /\b(\d{4}\s?\d{4}\s?\d{4})\b/, 1, ocrLines, 0.80);
    }
  } else if (!docNumber.value && documentType === 'PAN Card') {
    docNumber = extractFirstRegex(text, /\b([A-Z]{5}\d{4}[A-Z])\b/, 1, ocrLines, 0.88);
  } else if (!docNumber.value && documentType === 'Passport') {
    docNumber = extractFirstRegex(text, /\b([A-Z]\d{7})\b/, 1, ocrLines, 0.80);
  } else if (!docNumber.value && documentType === 'Voter ID') {
    docNumber = extractFirstRegex(text, /\b([A-Z]{3}\d{7})\b/, 1, ocrLines, 0.86);
  } else if (!docNumber.value && documentType === 'Driving Licence') {
    docNumber = extractFirstRegex(text, /\b([A-Z]{2}[- ]?\d{2}[- ]?(?:19|20)\d{2}[- ]?\d{7})\b/, 1, ocrLines, 0.85);
  }

  // Passport TD3 MRZ fallback extraction when printed lines are blurred
  if (documentType === 'Passport') {
    const compactLines = textLines.map((l) => l.replace(/\s+/g, '').toUpperCase());
    const l2 = compactLines.find((l) => /^[A-Z0-9<]{9}\d[A-Z]{3}\d{7}[MF<]\d{7}/.test(l));
    if (l2) {
      if (!docNumber.value) {
        const mrzPassNo = l2.slice(0, 9).replace(/<+$/, '');
        if (mrzPassNo) docNumber = { value: mrzPassNo, confidence: 0.85 };
      }
      if (!dob.value && /^\d{6}$/.test(l2.slice(13, 19))) {
        const yy = Number(l2.slice(13, 15));
        const yyyy = yy <= 26 ? 2000 + yy : 1900 + yy;
        dob = { value: `${l2.slice(17, 19)}/${l2.slice(15, 17)}/${yyyy}`, confidence: 0.84 };
      }
      if (!gender.value && (l2[20] === 'M' || l2[20] === 'F')) {
        gender = { value: l2[20] === 'M' ? 'Male' : 'Female', confidence: 0.84 };
      }
    }
  }

  const address = extractMultilineAddress(ocrLines, textLines);
  const pinCode = extractPinCode(address, text, ocrLines);
  const issueDate = normalizeDateToken(
    extractDateByLabels(
      ocrLines,
      textLines,
      text,
      ['issue date', 'date of issue', 'issued on', 'aadhaar no. issued', 'aadhaar no issued', 'download date'],
      /(?:aadhaar\s*no\.?\s*issued|issue\s*date|date\s*of\s*issue|issued\s*(?:on|date)?|download\s*date)\s*[:\-–—]?\s*(\d{2}[\/\-]\d{2}[\/\-]\d{2,4}|\d{4}[\/\-]\d{2}[\/\-]\d{2})/i
    )
  );
  const expiryDate = normalizeDateToken(
    extractDateByLabels(ocrLines, textLines, text, [
      'expiry date',
      'date of expiry',
      'validity (nt)validity(tr)',
      'validity (nt) validity(tr)',
      'validity (nt) validity (tr)',
      'validity (nt)',
      'validity(nt)',
      'validity (tr)',
      'validity(tr)',
      'valid till (nt)',
      'valid upto (nt)',
      'valid till',
      'valid upto',
      'expires on'
    ])
  );

  const fields = [
    buildField('fullName', 'Full Name', fullName),
    ...(fathersName.value ? [buildField('fathersName', "Father's / Guardian Name", fathersName)] : []),
    buildField('dateOfBirth', 'Date of Birth', dob),
    buildField('gender', 'Gender', gender),
    buildField('documentNumber', 'Document Number', docNumber),
    buildField('address', 'Address', address),
    ...(pinCode.value || address.value ? [buildField('pinCode', 'PIN Code', pinCode)] : []),
    buildField('issueDate', 'Issue Date', issueDate),
    buildField('expiryDate', 'Expiry Date', expiryDate)
  ];
  return fields;
}

function extractEducationalFields(text, textLines, ocrLines) {
  let studentName = extractSpatialLabeledField(ocrLines, textLines, [
    'student name',
    "candidate's name",
    'candidates name',
    'candidate name',
    'name of student',
    'name of candidate',
    'name',
    'छात्र का नाम'
  ]);
  if (!studentName.value) {
    // Support CBSE/Board narrative certificates ("This certifies that ANISH JOSHI" / "यह प्रमाणित किया जाता है कि ANISH JOSHI")
    studentName = extractFirstRegex(
      text,
      /(?:this\s+(?:is\s+to\s+)?certif(?:y|ies)\s+that|certif(?:y|ies)\s+that|awarded\s+to|conferred\s+upon|यह\s+प्रमाणित\s+किया\s+जाता\s+है\s+कि)\s*[:\-]?\s*([A-Za-z][A-Za-z.\s']{2,48})(?=\r?\n|$)/i,
      1,
      ocrLines,
      0.86
    );
  }

  let institutionName = extractSpatialLabeledField(ocrLines, textLines, [
    'institution name',
    'instt.',
    'instt',
    'university',
    'college',
    'institute',
    'school name',
    'school',
    'विद्यालय',
    'संस्थान'
  ]);
  if (!institutionName.value) {
    // Prefer school / instt / university / college line, or fall back to official Board header
    institutionName = extractFirstRegex(
      text,
      /(?:विद्यालय|instt?\.?|school|college|university|institute)[\s.:-]*([A-Za-z0-9][A-Za-z0-9\s.,&()\-]{4,75})(?=\r?\n|$)/i,
      1,
      ocrLines,
      0.86
    );
    if (institutionName.value && /^(?:name|of|examination|education)\b/i.test(institutionName.value)) {
      institutionName = { value: null, confidence: null };
    }
  }
  if (!institutionName.value) {
    institutionName = extractFirstRegex(
      text,
      /(?:^|\n)((?:CENTRAL\s+BOARD\s+OF\s+SECONDARY\s+EDUCATION|COUNCIL\s+FOR\s+THE\s+INDIAN\s+SCHOOL\s+CERTIFICATE|[^\n]{4,60}(?:UNIVERSITY|BOARD\s+OF[\sA-Z]+EDUCATION|INSTITUTE\s+OF[\sA-Z& ]+|TECHNOLOGY\s*&\s*RESEARCH)))\s*(?=\r?\n|$)/im,
      1,
      ocrLines,
      0.85
    );
  }

  let course = extractSpatialLabeledField(ocrLines, textLines, [
    'course / degree',
    'course',
    'degree',
    'program',
    'programme',
    'stream'
  ]);
  if (!course.value) {
    course = extractFirstRegex(
      text,
      /\b((?:Bachelor\s+of\s+[A-Za-z &()\-]{3,65}|Master\s+of\s+[A-Za-z &()\-]{3,65}|Diploma\s+in\s+[A-Za-z &()\-]{3,60}|(?:B\.?\s*Tech|M\.?\s*Tech|B\.?\s*E\.?|M\.?\s*E\.?|B\.?\s*Sc|M\.?\s*Sc|B\.?\s*Com|M\.?\s*Com|BCA|MCA|BBA|MBA)\b[^\r\n]{2,65}))(?=\r?\n|$)/im,
      1,
      ocrLines,
      0.92
    );
  }
  if (!course.value) {
    course = extractFirstRegex(
      text,
      /(?:^|\n)((?:SECONDARY|SENIOR\s+SCHOOL|HIGHER\s+SECONDARY|HIGH\s+SCHOOL|MATRICULATION|INTERMEDIATE|BACHELOR|MASTER)[A-Z\s]+(?:EXAMINATION|CERTIFICATE|DEGREE|DIPLOMA))/im,
      1,
      ocrLines,
      0.85
    );
  }
  if (!course.value) {
    const examCourse = extractSpatialLabeledField(ocrLines, textLines, ['examination']);
    if (
      examCourse.value &&
      !/^(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*[\s\-–—]+(?:19|20)\d{2}$/i.test(examCourse.value)
    ) {
      course = examCourse;
    }
  }

  let rollNumber = extractSpatialLabeledField(ocrLines, textLines, ['roll number', 'roll no', 'seat no', 'seat number']);
  if (!rollNumber.value) {
    rollNumber = extractFirstRegex(
      text,
      /(?:roll\s*(?:no\.?|number)|seat\s*(?:no\.?|number))[\s.:-]*([A-Z0-9\-\/]{4,22})/i,
      1,
      ocrLines,
      0.88
    );
  }

  let regNumber = extractSpatialLabeledField(ocrLines, textLines, [
    'registration number',
    'registration no',
    'reg no',
    'enrollment number',
    'enrolment no',
    'certificate id',
    'certificate no'
  ]);
  if (!regNumber.value) {
    regNumber = extractFirstRegex(
      text,
      /(?:^|\n|\s)((?:in\.gov\.[a-z]+-[A-Z0-9\-]+|(?:reg(?:istration)?|enrol(?:l)?ment)\s*(?:no\.?|number|id)[\s.:-]*[A-Z0-9\-\/]{4,24}))/im,
      1,
      ocrLines,
      0.86
    );
    if (regNumber.value) {
      regNumber = {
        ...regNumber,
        value: regNumber.value.replace(/^(?:reg(?:istration)?|enrol(?:l)?ment)\s*(?:no\.?|number|id)[\s.:-]*/i, '').trim()
      };
    }
  }

  let subjects = extractSpatialLabeledField(ocrLines, textLines, ['subjects', 'courses', 'papers']);
  const tabularSubjectRows = [];
  const universitySubjects = [];
  if (Array.isArray(textLines)) {
    for (const line of textLines) {
      // CBSE/Board numeric table row: 184 ENGLISH LNG & LIT. 040 018 058 FIFTY EIGHT D1
      const cbseMatch = line.match(
        /^(?:[A-Z]{0,3}\d{2,4}\s+)?([A-Z][A-Z0-9\s.&/\-]{2,34}?)\s+(\d{2,3})\s+(?:\d{2,3}\s+)?(\d{2,3})\s+[A-Z\s]{3,}\s+[A-D1-9E*+-]{1,3}$/
      );
      if (cbseMatch && !/SUBJECT|TOTAL|THEORY|INTERNAL/i.test(cbseMatch[1])) {
        tabularSubjectRows.push({ name: cleanValue(cbseMatch[1]), total: Number(cbseMatch[3]) });
        continue;
      }

      // University credit/grade table row: [CD] C401 Introduction to Data Science 4 4 B OR CD402 [T] ...
      const univMatch = line.match(
        /^(?:\[?[A-Z0-9]{1,5}\]?\s*)?[A-Z0-9]{2,7}(?:\s*\[[A-Z]\])?\s+([A-Za-z][A-Za-z0-9\s.&/,\-]{3,52}?)(?:\s+-\s+(?:NOT\s+OPTED|OPTED))?\s+(?:\d{1,3}|NA)(?:\s+\d{1,3})?\s+(?:[A-F][+-]?|O|P|PASS|FAIL|AB|NA\s*[»>*]?)\s*$/i
      );
      if (univMatch && !/SUBJECT|TOTAL|CREDIT|GRADE|RESULT|STATUS/i.test(univMatch[1])) {
        const sName = cleanValue(univMatch[1]);
        if (sName && !universitySubjects.includes(sName)) {
          universitySubjects.push(sName);
        }
      }
    }
  }
  if (!subjects.value && tabularSubjectRows.length >= 2) {
    const subjList = tabularSubjectRows.map((s) => s.name).filter(Boolean).join(', ');
    if (subjList) {
      subjects = { value: subjList, confidence: 0.88 };
    }
  } else if (!subjects.value && universitySubjects.length >= 2) {
    subjects = { value: universitySubjects.join(', '), confidence: 0.90 };
  }

  // Extract SGPA / CGPA / Percentage cleanly before bare RESULT keyword so "PASS SGPA" never truncates numeric score
  let marks = extractSpatialLabeledField(ocrLines, textLines, [
    'sgpa',
    'cgpa',
    'percentage',
    'marks / grades',
    'marks obtained',
    'total marks',
    'marks',
    'grade',
    'result'
  ]);
  const sgpaMatch = extractFirstRegex(text, /\b(SGPA|CGPA)\s*[:\-–—]?\s*([0-9]{1,2}\.[0-9]{1,2})\b/i, 0, ocrLines, 0.92);
  const resultPassMatch = extractFirstRegex(text, /\bRESULT\s*[:\-–—]?\s*(PASS|FAIL|PROMOTED)\b/i, 1, ocrLines, 0.92);
  if (sgpaMatch.value) {
    const cleanedScore = sgpaMatch.value.replace(/\s+/g, ' ').replace(/\s*:\s*/, ': ');
    marks = {
      value: resultPassMatch.value ? `${cleanedScore} (${resultPassMatch.value.toUpperCase()})` : cleanedScore,
      confidence: sgpaMatch.confidence
    };
  } else if (marks.value && /^pass$/i.test(marks.value) && tabularSubjectRows.length >= 2) {
    const sumMarks = tabularSubjectRows.reduce((acc, r) => acc + (Number.isFinite(r.total) ? r.total : 0), 0);
    if (sumMarks > 0) {
      marks = { ...marks, value: `Total ${sumMarks} (${marks.value.toUpperCase()})` };
    }
  }

  let passingYear = extractSpatialLabeledField(ocrLines, textLines, [
    'passing year',
    'year of passing',
    'year of completion',
    'session',
    'graduated'
  ]);
  if (!passingYear.value) {
    passingYear = extractFirstRegex(
      text,
      /(?:passed|passing|conferred|year|examination|declaration\s+of\s+result)[^0-9\n]{0,35}(?:\d{2}[\/\-]\d{2}[\/\-])?((?:19|20)\d{2})/i,
      1,
      ocrLines,
      0.84
    );
  }

  const guardianName = extractGuardianName(ocrLines, textLines, text);

  return [
    buildField('studentName', 'Student Name', studentName),
    ...(guardianName.value ? [buildField('fathersName', "Father's / Guardian Name", guardianName)] : []),
    buildField('institutionName', 'Institution Name', institutionName),
    buildField('courseDegree', 'Course / Degree', course),
    buildField('rollNumber', 'Roll Number', rollNumber),
    buildField('registrationNumber', 'Registration Number', regNumber),
    buildField('subjects', 'Subjects', subjects),
    buildField('marksGrades', 'Marks / Percentage', marks),
    buildField('passingYear', 'Passing Year', passingYear)
  ];
}

function extractTaxDocumentFields(text, textLines, ocrLines) {
  const taxpayerName = extractSpatialLabeledField(ocrLines, textLines, [
    'name of assessee',
    'name of employee',
    'taxpayer name',
    'assessee name',
    'name'
  ]);
  let pan = extractSpatialLabeledField(ocrLines, textLines, ['pan of assessee', 'pan of employee', 'pan', 'permanent account number']);
  if (!pan.value) {
    pan = extractFirstRegex(text, /\b([A-Z]{3}[PCHABGJLFT][A-Z]\d{4}[A-Z])\b/, 1, ocrLines, 0.88);
  }
  const ackNumber = extractSpatialLabeledField(ocrLines, textLines, [
    'acknowledgement number',
    'acknowledgement no',
    'certificate no',
    'challan no',
    'bsr code'
  ]);
  const assessmentYear = extractSpatialLabeledField(ocrLines, textLines, [
    'assessment year',
    'a.y.',
    'financial year',
    'f.y.'
  ]);
  const totalIncome = extractAmountByLabels(ocrLines, textLines, text, ['gross total income', 'total income', 'taxable income']);
  const taxPaid = extractAmountByLabels(ocrLines, textLines, text, ['tax payable', 'total tax paid', 'total tax deducted', 'net tax payable']);

  return [
    buildField('fullName', 'Taxpayer / Assessee Name', taxpayerName),
    buildField('documentNumber', 'PAN / Reference No', pan.value ? pan : ackNumber),
    buildField('assessmentYear', 'Assessment / Financial Year', assessmentYear),
    buildField('totalIncome', 'Gross / Taxable Income', totalIncome),
    buildField('taxAmount', 'Tax Paid / Payable', taxPaid)
  ];
}

function extractRationCardFields(text, textLines, ocrLines) {
  const headName = extractSpatialLabeledField(ocrLines, textLines, [
    'head of family',
    'cardholder name',
    'beneficiary name',
    'name',
    'मुखिया का नाम'
  ]);
  const cardNo = extractSpatialLabeledField(ocrLines, textLines, [
    'ration card no',
    'ration card number',
    'card no',
    'rc no',
    'राशन कार्ड संख्या'
  ]);
  let cardType = extractSpatialLabeledField(ocrLines, textLines, ['card type', 'category', 'scheme']);
  if (!cardType.value) {
    cardType = extractFirstRegex(text, /\b(AAY|PHH|BPL|APL|Antyodaya|Priority Household)\b/i, 1, ocrLines, 0.82);
  }
  const authority = extractSpatialLabeledField(ocrLines, textLines, ['issuing authority', 'fps', 'fair price shop', 'district', 'food & civil supplies']);
  const address = extractMultilineAddress(ocrLines, textLines);

  return [
    buildField('fullName', 'Head of Family', headName),
    buildField('documentNumber', 'Ration Card Number', cardNo),
    buildField('cardType', 'Card Category / Scheme', cardType),
    buildField('issuingAuthority', 'Issuing Authority / District', authority),
    buildField('address', 'Address', address)
  ];
}

function extractBankStatementFields(text, textLines, ocrLines) {
  const accountHolder = extractSpatialLabeledField(ocrLines, textLines, [
    'account holder name',
    'account holder',
    'customer name',
    'name'
  ]);
  let bankName = extractSpatialLabeledField(ocrLines, textLines, ['bank name', 'bank', 'financial institution']);
  if (!bankName.value) {
    bankName = extractFirstRegex(
      text,
      /\b([A-Z][A-Za-z &]+Bank(?:\s+of\s+[A-Za-z]+|\s+Ltd\.?)?)\b/,
      1,
      ocrLines,
      0.80
    );
  }
  const rawAccountNo = extractSpatialLabeledField(ocrLines, textLines, ['account number', 'account no', 'a/c no', 'acct no']);
  const maskedAccount = rawAccountNo.value
    ? { value: maskAccountNumber(rawAccountNo.value), confidence: rawAccountNo.confidence }
    : { value: null, confidence: null };
  const period = extractSpatialLabeledField(ocrLines, textLines, ['statement period', 'period', 'from date', 'duration']);
  const openingBalance = extractAmountByLabels(ocrLines, textLines, text, ['opening balance', 'beginning balance', 'opening bal']);
  const closingBalance = extractAmountByLabels(ocrLines, textLines, text, ['closing balance', 'ending balance', 'available balance', 'closing bal']);

  return [
    buildField('accountHolderName', 'Account Holder Name', accountHolder),
    buildField('bankName', 'Bank Name', bankName),
    buildField('accountNumber', 'Account Number', maskedAccount),
    buildField('statementPeriod', 'Statement Period', period),
    buildField('openingBalance', 'Opening Balance', openingBalance),
    buildField('closingBalance', 'Closing Balance', closingBalance)
  ];
}

function extractInvoiceFields(text, textLines, ocrLines) {
  const invoiceNumber = extractSpatialLabeledField(ocrLines, textLines, [
    'invoice number',
    'invoice no',
    'receipt number',
    'receipt no',
    'bill no',
    'inv no'
  ]);
  const sellerName = extractSpatialLabeledField(ocrLines, textLines, [
    'seller name',
    'seller',
    'vendor',
    'billed by',
    'merchant',
    'sold by',
    'issued by'
  ]);
  const buyerName = extractSpatialLabeledField(ocrLines, textLines, [
    'buyer name',
    'buyer',
    'bill to',
    'billed to',
    'customer name',
    'customer'
  ]);
  const invoiceDate = extractDateByLabels(ocrLines, textLines, text, ['invoice date', 'receipt date', 'bill date', 'date']);
  const dueDate = extractDateByLabels(ocrLines, textLines, text, ['due date', 'payment due date']);
  const totalAmount = extractAmountByLabels(ocrLines, textLines, text, [
    'total amount',
    'grand total',
    'amount paid',
    'total payable',
    'total'
  ]);
  const taxAmount = extractAmountByLabels(ocrLines, textLines, text, ['tax amount', 'gst', 'cgst + sgst', 'vat', 'tax']);

  return [
    buildField('invoiceNumber', 'Invoice Number', invoiceNumber),
    buildField('sellerName', 'Seller Name', sellerName),
    buildField('buyerName', 'Buyer Name', buyerName),
    buildField('invoiceDate', 'Invoice Date', invoiceDate),
    buildField('dueDate', 'Due Date', dueDate),
    buildField('totalAmount', 'Total Amount', totalAmount),
    buildField('taxAmount', 'Tax Amount', taxAmount)
  ];
}

function extractSalarySlipFields(text, textLines, ocrLines) {
  const employeeName = extractSpatialLabeledField(ocrLines, textLines, ['employee name', 'emp name', 'name']);
  const employeeId = extractSpatialLabeledField(ocrLines, textLines, ['employee id', 'emp id', 'employee code', 'staff id']);
  const companyName = extractSpatialLabeledField(ocrLines, textLines, ['company name', 'employer', 'organization', 'company']);
  const designation = extractSpatialLabeledField(ocrLines, textLines, ['designation', 'role', 'job title', 'position']);
  const payPeriod = extractSpatialLabeledField(ocrLines, textLines, ['pay period', 'salary month', 'pay month', 'month / year', 'period']);
  const basicSalary = extractAmountByLabels(ocrLines, textLines, text, ['basic salary', 'basic pay', 'basic']);
  const grossSalary = extractAmountByLabels(ocrLines, textLines, text, ['gross salary', 'gross earnings', 'gross pay', 'total earnings']);
  const netSalary = extractAmountByLabels(ocrLines, textLines, text, ['net salary', 'net pay', 'take home', 'net payable']);

  return [
    buildField('employeeName', 'Employee Name', employeeName),
    buildField('employeeId', 'Employee ID', employeeId),
    buildField('companyName', 'Company Name', companyName),
    buildField('designation', 'Designation', designation),
    buildField('payPeriod', 'Pay Period', payPeriod),
    buildField('basicSalary', 'Basic Salary', basicSalary),
    buildField('grossSalary', 'Gross Salary', grossSalary),
    buildField('netSalary', 'Net Salary', netSalary)
  ];
}

function extractBusinessFields(text, textLines, ocrLines) {
  const entityName = extractSpatialLabeledField(ocrLines, textLines, [
    'company name',
    'entity name',
    'business name',
    'legal name',
    'trade name',
    'enterprise name',
    'organization',
    'firm name',
    'applicant name'
  ]);
  let regNumber = extractSpatialLabeledField(ocrLines, textLines, [
    'corporate identity number',
    'registration number',
    'registration no',
    'cin',
    'licence number',
    'license number',
    'gstin',
    'udyam registration number',
    'udyam number',
    'permit number'
  ]);
  if (!regNumber.value) {
    regNumber =
      extractFirstRegex(text, /\b([0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z])\b/, 1, ocrLines, 0.88).value
        ? extractFirstRegex(text, /\b([0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z])\b/, 1, ocrLines, 0.88)
        : extractFirstRegex(text, /\b(UDYAM-[A-Z]{2}-\d{2}-\d{7})\b/i, 1, ocrLines, 0.88).value
        ? extractFirstRegex(text, /\b(UDYAM-[A-Z]{2}-\d{2}-\d{7})\b/i, 1, ocrLines, 0.88)
        : extractFirstRegex(text, /\b([LU]\d{5}[A-Z]{2}\d{4}[A-Z]{3}\d{6})\b/, 1, ocrLines, 0.86);
  }
  const businessType = extractSpatialLabeledField(ocrLines, textLines, [
    'business type',
    'company type',
    'entity type',
    'nature of business',
    'category'
  ]);
  const authority = extractSpatialLabeledField(ocrLines, textLines, ['issuing authority', 'issued by', 'registrar', 'authority']);
  const issueDate = extractDateByLabels(ocrLines, textLines, text, [
    'issue date',
    'date of incorporation',
    'date of registration',
    'issued on'
  ]);
  const expiryDate = extractDateByLabels(ocrLines, textLines, text, ['expiry date', 'valid till', 'renewal date', 'valid upto']);
  const address = extractMultilineAddress(ocrLines, textLines);
  const pinCode = extractPinCode(address, text, ocrLines);

  return [
    buildField('entityName', 'Company / Entity Name', entityName),
    buildField('registrationNumber', 'Registration / Licence No', regNumber),
    buildField('businessType', 'Business Type', businessType),
    buildField('issuingAuthority', 'Issuing Authority', authority),
    buildField('issueDate', 'Issue Date', issueDate),
    buildField('expiryDate', 'Expiry Date', expiryDate),
    buildField('registeredAddress', 'Registered Address', address),
    ...(pinCode.value ? [buildField('pinCode', 'PIN Code', pinCode)] : [])
  ];
}

function extractGovernmentCertificateFields(text, textLines, ocrLines) {
  const fullName = extractSpatialLabeledField(
    ocrLines,
    textLines,
    ['applicant name', 'child name', 'name of child', 'beneficiary name', 'full name', 'name'],
    { valueValidator: isValidPersonName }
  );
  const parentName = extractGuardianName(ocrLines, textLines, text);
  const certificateNumber = extractSpatialLabeledField(ocrLines, textLines, [
    'certificate number',
    'certificate no',
    'registration number',
    'registration no',
    'cert no',
    'application no'
  ]);
  const authority = extractSpatialLabeledField(ocrLines, textLines, [
    'issuing authority',
    'issued by',
    'authority',
    'registrar',
    'tehsildar',
    'district'
  ]);
  const issueDate = normalizeDateToken(
    extractDateByLabels(ocrLines, textLines, text, ['issue date', 'date of issue', 'date of registration', 'issued on'])
  );
  const validUpto = normalizeDateToken(
    extractDateByLabels(ocrLines, textLines, text, ['valid upto', 'valid till', 'expiry date'])
  );
  const address = extractMultilineAddress(ocrLines, textLines);
  const pinCode = extractPinCode(address, text, ocrLines);
  const dob = normalizeDateToken(
    extractDateByLabels(ocrLines, textLines, text, ['date of birth', 'dob'])
  );

  return [
    buildField('fullName', 'Applicant / Beneficiary Name', fullName),
    ...(parentName.value ? [buildField('fathersName', "Father's / Parent Name", parentName)] : []),
    buildField('documentNumber', 'Certificate Number', certificateNumber),
    ...(dob.value ? [buildField('dateOfBirth', 'Date of Birth', dob)] : []),
    buildField('issuingAuthority', 'Issuing Authority', authority),
    buildField('issueDate', 'Issue Date', issueDate),
    ...(validUpto.value ? [buildField('expiryDate', 'Valid Until', validUpto)] : []),
    buildField('address', 'Address', address),
    ...(pinCode.value ? [buildField('pinCode', 'PIN Code', pinCode)] : [])
  ];
}

function extractTransportFields(text, textLines, ocrLines) {
  const ownerName = extractSpatialLabeledField(ocrLines, textLines, [
    "owner's name",
    'owner name',
    'registered owner',
    'insured name',
    'policyholder',
    'name'
  ]);
  let docNumber = extractSpatialLabeledField(ocrLines, textLines, [
    'regn. no',
    'regn no',
    'registration no',
    'registration number',
    'reg no',
    'vehicle no',
    'vehicle number',
    'policy number',
    'policy no',
    'puc no',
    'certificate no',
    'permit no'
  ]);
  if (!docNumber.value) {
    docNumber = extractFirstRegex(text, /\b([A-Z]{2}[- ]?\d{1,2}[- ]?[A-Z]{1,3}[- ]?\d{4})\b/, 1, ocrLines, 0.85);
  }
  const chassisNo = extractSpatialLabeledField(ocrLines, textLines, ['chassis no', 'chassis number', 'vin']);
  const engineNo = extractSpatialLabeledField(ocrLines, textLines, ['engine no', 'engine number']);
  const authority = extractSpatialLabeledField(ocrLines, textLines, ['registering authority', 'rto', 'insurer', 'testing centre', 'issuing authority']);
  const issueDate = normalizeDateToken(
    extractDateByLabels(ocrLines, textLines, text, ['regn. date', 'regn date', 'registration date', 'reg date', 'issue date', 'valid from', 'test date'])
  );
  const expiryDate = normalizeDateToken(
    extractDateByLabels(ocrLines, textLines, text, [
      'reg. validity',
      'reg validity',
      'validity (nt)validity(tr)',
      'validity (nt) validity(tr)',
      'validity (nt) validity (tr)',
      'validity (nt)',
      'validity(nt)',
      'validity (tr)',
      'validity(tr)',
      'valid upto',
      'valid till',
      'expiry date'
    ])
  );

  return [
    buildField('fullName', 'Owner / Holder Name', ownerName),
    buildField('documentNumber', 'Vehicle / Document Number', docNumber),
    ...(chassisNo.value ? [buildField('chassisNumber', 'Chassis Number', chassisNo)] : []),
    ...(engineNo.value ? [buildField('engineNumber', 'Engine Number', engineNo)] : []),
    buildField('issuingAuthority', 'Authority / Insurer', authority),
    buildField('issueDate', 'Issue / Reg Date', issueDate),
    buildField('expiryDate', 'Valid Until / Expiry Date', expiryDate)
  ];
}

function extractLegalFields(text, textLines, ocrLines) {
  let docTitle = extractSpatialLabeledField(ocrLines, textLines, ['document title', 'title', 'subject', 're']);
  if (!docTitle.value && textLines[0] && !textLines[0].includes(':') && textLines[0].length <= 90) {
    const firstBoxConf = ocrLines?.[0] ? toNormalizedConf(ocrLines[0].confidence, 0.78) : 0.78;
    docTitle = { value: textLines[0], confidence: firstBoxConf };
  }

  let parties = extractSpatialLabeledField(ocrLines, textLines, ['parties involved', 'parties', 'between']);
  if (!parties.value) {
    parties = extractFirstRegex(text, /between\s+([^\n,]+?)\s+and\s+([^\n,.]+)/i, 0, ocrLines, 0.76);
  }

  const refNumber = extractSpatialLabeledField(ocrLines, textLines, [
    'reference number',
    'reference no',
    'ref no',
    'case number',
    'agreement no',
    'contract id'
  ]);
  const docDate = extractDateByLabels(ocrLines, textLines, text, ['document date', 'execution date', 'dated', 'date']);
  const effectiveDate = extractDateByLabels(ocrLines, textLines, text, ['effective date', 'commencement date', 'start date']);
  const expiryDate = extractDateByLabels(ocrLines, textLines, text, ['expiry date', 'termination date', 'end date', 'valid until']);

  return [
    buildField('documentTitle', 'Document Title', docTitle),
    buildField('partiesInvolved', 'Parties Involved', parties),
    buildField('referenceNumber', 'Reference Number', refNumber),
    buildField('documentDate', 'Document Date', docDate),
    buildField('effectiveDate', 'Effective Date', effectiveDate),
    buildField('expiryDate', 'Expiry Date', expiryDate)
  ];
}

function extractGeneralFields(text, textLines, ocrLines) {
  const fields = [];
  const seenKeys = new Set();
  const kvRegex = /^([A-Za-z\u0900-\u097F][A-Za-z0-9\u0900-\u097F /()&'.\-]{1,34}?)\s*(?:[:\-]|(?:\bNo\.?))\s+(.+)$/i;

  const sourceList =
    Array.isArray(ocrLines) && ocrLines.length > 0
      ? ocrLines.map((l) => ({ text: l.text, conf: toNormalizedConf(l.confidence, 0.85) }))
      : textLines.map((t) => ({ text: t, conf: 0.85 }));

  // Capture explicit Title / Heading if first clear line has no colon
  if (sourceList[0]?.text && !sourceList[0].text.includes(':') && sourceList[0].text.length <= 70) {
    const heading = cleanValue(sourceList[0].text);
    if (heading) {
      seenKeys.add('document_heading');
      fields.push(buildField('documentHeading', 'Document Heading', { value: heading, confidence: sourceList[0].conf }));
    }
  }

  // Extract Sr. No / Mem No / Reg No / ID codes even when space/dot formatted
  const srNoMatch = extractFirstRegex(text, /\b(?:Sr\.?\s*No\.?|Serial\s*No\.?)\s*[:.\-]?\s*([A-Z0-9\-\s]{3,16})(?=\r?\n|$)/i, 1, ocrLines, 0.86);
  if (srNoMatch.value) {
    seenKeys.add('serial_number');
    fields.push(buildField('serialNumber', 'Serial / Reference No', srNoMatch));
  }

  const cardCodeMatch = extractFirstRegex(text, /\b([A-Z]{2,6}\d{4,10})\b/, 1, ocrLines, 0.88);
  if (cardCodeMatch.value && !seenKeys.has('id_code')) {
    seenKeys.add('id_code');
    fields.push(buildField('idCode', 'Card / Member ID', cardCodeMatch));
  }

  for (const row of sourceList) {
    if (fields.length >= 12) break;
    const match = String(row.text || '').match(kvRegex);
    if (!match) continue;
    const label = match[1].trim().replace(/[.:]+$/, '');
    const val = cleanValue(match[2]);
    if (!val || /^https?$/i.test(label) || label.length < 2) continue;
    const key = label.toLowerCase().replace(/[^a-z0-9]+/g, '_');
    if (seenKeys.has(key)) continue;
    seenKeys.add(key);
    fields.push(buildField(key, label, { value: val, confidence: row.conf }));
  }

  // Extract Institution / Organization name if mentioned across lines
  if (!seenKeys.has('organization') && !seenKeys.has('institution')) {
    const orgMatch = extractFirstRegex(
      text,
      /(?:^|\n)([^\n]{3,55}(?:INSTITUTE OF[^\n]*|TECHNOLOGY\s*&\s*RESEARCH|UNIVERSITY[^\n]*|COLLEGE[^\n]*|ACADEMY[^\n]*|CORPORATION[^\n]*))/im,
      1,
      ocrLines,
      0.86
    );
    if (orgMatch.value) {
      fields.push(buildField('organization', 'Organization / Institution', orgMatch));
    }
  }

  if (!seenKeys.has('email')) {
    const emailMatch = extractFirstRegex(text, /([A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,})/, 1, ocrLines, 0.90);
    if (emailMatch.value) {
      fields.push(buildField('email', 'Email Address', emailMatch));
    }
  }

  if (!seenKeys.has('phone') && !seenKeys.has('tel')) {
    const phoneMatch = extractFirstRegex(text, /(\+?\d[\d\s\-()]{8,16}\d)/, 1, ocrLines, 0.82);
    if (phoneMatch.value) {
      fields.push(buildField('phone', 'Contact Number', phoneMatch));
    }
  }

  return fields;
}

function extractResumeFields(text, textLines, ocrLines) {
  let fullName = extractSpatialLabeledField(
    ocrLines,
    textLines,
    ['full name', 'name', 'candidate name'],
    { valueValidator: isValidPersonName }
  );
  if (!fullName.value) {
    for (let i = 0; i < Math.min(4, textLines.length); i++) {
      const cand = cleanValue(textLines[i]);
      if (
        cand &&
        !/resume|curriculum\s*vitae|summary|objective|contact|email|phone|http|@/i.test(cand) &&
        isValidPersonName(cand) &&
        cand.split(/\s+/).length >= 2 &&
        cand.split(/\s+/).length <= 4
      ) {
        const lineObj = ocrLines?.[i];
        fullName = {
          value: cand,
          confidence: lineObj ? toNormalizedConf(lineObj.confidence, 0.86) : 0.84,
          box: lineObj?.box || null,
          page: lineObj?.page || 1
        };
        break;
      }
    }
  }

  const email = extractFirstRegex(text, /([A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,})/, 1, ocrLines, 0.90);
  const phone = extractFirstRegex(text, /(\+?\d[\d\s\-()]{8,16}\d)/, 1, ocrLines, 0.85);
  const address = extractMultilineAddress(ocrLines, textLines);

  let skills = extractSpatialLabeledField(ocrLines, textLines, [
    'technical skills',
    'key skills',
    'core skills',
    'skills',
    'technologies'
  ]);
  if (!skills.value) {
    const idx = textLines.findIndex((l) => /^(?:technical\s+)?skills\s*[:\-]?$/i.test(l));
    if (idx !== -1 && idx + 1 < textLines.length) {
      skills = { value: cleanValue(textLines.slice(idx + 1, idx + 3).join(', ')), confidence: 0.84 };
    }
  }

  let qualifications = extractSpatialLabeledField(ocrLines, textLines, [
    'qualification',
    'qualifications',
    'education',
    'degree',
    'academic background'
  ]);
  if (!qualifications.value) {
    qualifications = extractFirstRegex(
      text,
      /\b((?:Bachelor\s+of\s+[A-Za-z &()\-]{3,60}|Master\s+of\s+[A-Za-z &()\-]{3,60}|B\.?\s*Tech|M\.?\s*Tech|B\.?\s*E\.?|B\.?\s*Sc|M\.?\s*Sc|BCA|MCA|MBA|Ph\.?D)[^\r\n]{0,60})/i,
      1,
      ocrLines,
      0.86
    );
  }

  let experience = extractSpatialLabeledField(ocrLines, textLines, [
    'total experience',
    'work experience',
    'experience',
    'years of experience'
  ]);
  if (!experience.value) {
    experience = extractFirstRegex(
      text,
      /\b(\d+(?:\.\d+)?\+?\s*(?:years?|yrs?)\s*(?:of\s+experience)?)/i,
      1,
      ocrLines,
      0.85
    );
  }

  let organizationNames = extractSpatialLabeledField(ocrLines, textLines, [
    'current company',
    'organization',
    'employer',
    'company'
  ]);
  if (!organizationNames.value) {
    const orgMatches = [];
    const orgRe = /\b([A-Z][A-Za-z0-9&., ]{2,45}(?:Pvt\.?\s*Ltd\.?|Private Limited|Ltd\.?|Inc\.?|Technologies|Solutions|Systems|University|Institute|College))\b/g;
    let m;
    while ((m = orgRe.exec(text)) !== null && orgMatches.length < 3) {
      const org = cleanValue(m[1]);
      if (org && !orgMatches.includes(org)) orgMatches.push(org);
    }
    if (orgMatches.length > 0) {
      organizationNames = { value: orgMatches.join('; '), confidence: 0.80 };
    }
  }

  return [
    buildField('fullName', 'Full Name', fullName),
    buildField('email', 'Email Address', email),
    buildField('phoneNumber', 'Phone Number', phone),
    ...(address.value ? [buildField('address', 'Address', address)] : []),
    buildField('qualifications', 'Qualifications', qualifications),
    buildField('skills', 'Skills', skills),
    buildField('experience', 'Experience', experience),
    ...(organizationNames.value ? [buildField('organizationNames', 'Organization Names', organizationNames)] : [])
  ];
}

function extractExperienceLetterFields(text, textLines, ocrLines) {
  let fullName = extractSpatialLabeledField(
    ocrLines,
    textLines,
    ['employee name', 'name of employee', 'full name', 'name'],
    { valueValidator: isValidPersonName }
  );
  if (!fullName.value) {
    fullName = extractFirstRegex(
      text,
      /(?:this\s+is\s+to\s+certify\s+that|certify\s+that)\s+(?:Mr\.?|Ms\.?|Mrs\.?|Mx\.?)?\s*([A-Za-z][A-Za-z.\s']{2,45}?)(?=,|\s+(?:worked|was|has|emp|employee|bearing|holding)\b)/i,
      1,
      ocrLines,
      0.86
    );
  }

  let organizationName = extractSpatialLabeledField(ocrLines, textLines, [
    'organization name',
    'company name',
    'employer',
    'organization',
    'company'
  ]);
  if (!organizationName.value) {
    organizationName = extractFirstRegex(
      text,
      /(?:^|\n)\s*([A-Z][A-Za-z0-9&., ]{3,60}(?:Pvt\.?\s*Ltd\.?|Private Limited|Limited|Ltd\.?|Inc\.?|LLP|Solutions|Technologies|Systems|Corporation))\s*(?=\r?\n|$)/m,
      1,
      ocrLines,
      0.84
    );
  }

  let designation = extractSpatialLabeledField(ocrLines, textLines, ['designation', 'role', 'position', 'title']);
  if (!designation.value) {
    designation = extractFirstRegex(
      text,
      /(?:designated\s+as|worked\s+as|position\s+of|capacity\s+of)\s+(?:a\s+|an\s+)?([A-Za-z][A-Za-z0-9 &/\-]{2,45}?)(?=\s+(?:from|with|in|at|between)\b|,|\.|\r?\n|$)/i,
      1,
      ocrLines,
      0.83
    );
  }

  const joiningDate = normalizeDateToken(
    extractDateByLabels(
      ocrLines,
      textLines,
      text,
      ['date of joining', 'joining date', 'joined on', 'start date'],
      /\bfrom\s+(\d{1,2}[\/\-]\d{1,2}[\/\-]\d{2,4}|\d{1,2}\s+[A-Za-z]{3,9}\s+\d{4})\b/i
    )
  );
  const issueDate = normalizeDateToken(
    extractDateByLabels(
      ocrLines,
      textLines,
      text,
      ['last working day', 'relieving date', 'date of relieving', 'issue date', 'date'],
      /\b(?:to|until|till)\s+(\d{1,2}[\/\-]\d{1,2}[\/\-]\d{2,4}|\d{1,2}\s+[A-Za-z]{3,9}\s+\d{4})\b/i
    )
  );
  const experienceDuration = extractSpatialLabeledField(ocrLines, textLines, ['total experience', 'tenure', 'duration']);
  const refNumber = extractSpatialLabeledField(ocrLines, textLines, ['ref no', 'reference no', 'reference number', 'employee id', 'emp id']);
  const authority = extractSpatialLabeledField(ocrLines, textLines, ['authorized signatory', 'issuing authority', 'hr manager', 'signed by']);

  return [
    buildField('fullName', 'Employee Name', fullName),
    buildField('organizationName', 'Organization Name', organizationName),
    buildField('designation', 'Designation', designation),
    buildField('joiningDate', 'Joining Date', joiningDate),
    buildField('issueDate', 'Relieving / Issue Date', issueDate),
    ...(experienceDuration.value ? [buildField('experience', 'Experience Duration', experienceDuration)] : []),
    ...(refNumber.value ? [buildField('documentNumber', 'Reference / Employee ID', refNumber)] : []),
    ...(authority.value ? [buildField('issuingAuthority', 'Issuing Authority', authority)] : [])
  ];
}

function extractApplicationFormFields(text, textLines, ocrLines) {
  const fullName = extractSpatialLabeledField(
    ocrLines,
    textLines,
    ['applicant name', 'candidate name', 'full name', 'name of applicant', 'name'],
    { valueValidator: isValidPersonName }
  );
  const appNo = extractSpatialLabeledField(ocrLines, textLines, [
    'application number',
    'application no',
    'form no',
    'form number',
    'registration no',
    'registration number'
  ]);
  const dob = normalizeDateToken(extractDateByLabels(ocrLines, textLines, text, ['date of birth', 'dob']));
  const email = extractFirstRegex(text, /([A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,})/, 1, ocrLines, 0.90);
  const phone = extractFirstRegex(text, /(\+?\d[\d\s\-()]{8,16}\d)/, 1, ocrLines, 0.85);
  const address = extractMultilineAddress(ocrLines, textLines);
  const appliedFor = extractSpatialLabeledField(ocrLines, textLines, [
    'applied for',
    'position applied',
    'course applied',
    'post applied',
    'program',
    'category'
  ]);
  const issueDate = normalizeDateToken(extractDateByLabels(ocrLines, textLines, text, ['submission date', 'date', 'dated']));

  return [
    buildField('fullName', 'Applicant Name', fullName),
    buildField('documentNumber', 'Application / Form No', appNo),
    buildField('dateOfBirth', 'Date of Birth', dob),
    buildField('email', 'Email Address', email),
    buildField('phoneNumber', 'Phone Number', phone),
    buildField('address', 'Address', address),
    ...(appliedFor.value ? [buildField('appliedFor', 'Applied For', appliedFor)] : []),
    ...(issueDate.value ? [buildField('issueDate', 'Submission Date', issueDate)] : [])
  ];
}

function buildFieldsMap(fields) {
  const map = {};
  for (const f of fields) {
    map[f.key] = {
      label: f.label,
      value: f.value,
      confidence: f.confidence,
      status: f.status,
      uncertain: Boolean(f.uncertain),
      box: f.box || null,
      page: f.page || null,
      sourceSide: f.sourceSide || null
    };
  }
  return map;
}

function toSnakeKey(camelKey = '') {
  return String(camelKey)
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .toLowerCase();
}

function extractFieldsForType(category, documentType, text, textLines, ocrLines) {
  if (documentType === 'Resume / CV') {
    return extractResumeFields(text, textLines, ocrLines);
  }
  if (documentType === 'Experience Letter') {
    return extractExperienceLetterFields(text, textLines, ocrLines);
  }
  if (documentType === 'Application Form') {
    return extractApplicationFormFields(text, textLines, ocrLines);
  }
  if (documentType === 'Ration Card') {
    return extractRationCardFields(text, textLines, ocrLines);
  }
  if (documentType === 'Tax Document') {
    return extractTaxDocumentFields(text, textLines, ocrLines);
  }
  if (category === 'Identity') {
    return extractIdentityFields(text, textLines, ocrLines, documentType);
  }
  if (category === 'Educational') {
    return extractEducationalFields(text, textLines, ocrLines);
  }
  if (documentType === 'Bank Statement') {
    return extractBankStatementFields(text, textLines, ocrLines);
  }
  if (documentType === 'Invoice / Receipt') {
    return extractInvoiceFields(text, textLines, ocrLines);
  }
  if (documentType === 'Salary Slip') {
    return extractSalarySlipFields(text, textLines, ocrLines);
  }
  if (category === 'Business') {
    return extractBusinessFields(text, textLines, ocrLines);
  }
  if (category === 'Government Certificate') {
    return extractGovernmentCertificateFields(text, textLines, ocrLines);
  }
  if (category === 'Transport') {
    return extractTransportFields(text, textLines, ocrLines);
  }
  if (category === 'Legal') {
    return extractLegalFields(text, textLines, ocrLines);
  }
  if (category === 'Unknown') {
    return [];
  }
  return extractGeneralFields(text, textLines, ocrLines);
}

function normalizeForDedupe(val = '') {
  return String(val || '')
    .toLowerCase()
    .replace(/[^a-z0-9\u0900-\u097F]/g, '');
}

function mergeDualSideFields({ category, documentType, text, ocrLines, frontText, backText, forensics }) {
  const hasBack = Boolean(String(backText || '').trim()) || (ocrLines || []).some((l) => l.side === 'back');

  if (!hasBack) {
    const singleLines = normalizeLines(text);
    const fields = extractFieldsForType(category, documentType, text, singleLines, ocrLines).map((f) => ({
      ...f,
      sourceSide: f.value ? 'front' : null
    }));
    return applyQrCorroboration(fields, documentType, forensics);
  }

  const frontLinesArr = (ocrLines || []).filter((l) => l.side !== 'back');
  const backLinesArr = (ocrLines || []).filter((l) => l.side === 'back');
  const frontTextFinal = frontText || frontLinesArr.map((l) => l.text).join('\n');
  const backTextFinal = backText || backLinesArr.map((l) => l.text).join('\n');

  const frontFields = extractFieldsForType(
    category,
    documentType,
    frontTextFinal,
    normalizeLines(frontTextFinal),
    frontLinesArr
  );
  const backFields = extractFieldsForType(
    category,
    documentType,
    backTextFinal,
    normalizeLines(backTextFinal),
    backLinesArr
  );
  const combinedFields = extractFieldsForType(
    category,
    documentType,
    text,
    normalizeLines(text),
    ocrLines
  );

  const merged = [];
  const count = Math.max(frontFields.length, backFields.length, combinedFields.length);
  const byKey = new Map();

  const indexList = (list, sideName) => {
    for (const f of list) {
      if (!byKey.has(f.key)) byKey.set(f.key, { key: f.key, label: f.label });
      byKey.get(f.key)[sideName] = f;
    }
  };
  indexList(frontFields, 'front');
  indexList(backFields, 'back');
  indexList(combinedFields, 'combined');

  for (const entry of byKey.values()) {
    const f = entry.front;
    const b = entry.back;
    const c = entry.combined;

    if (f?.value && b?.value) {
      const fNorm = normalizeForDedupe(f.value);
      const bNorm = normalizeForDedupe(b.value);
      const sameValue = fNorm === bNorm || fNorm.includes(bNorm) || bNorm.includes(fNorm);
      const pick = (b.confidence || 0) > (f.confidence || 0) + 0.05 || b.value.length > f.value.length * 1.25 ? b : f;
      merged.push({
        ...pick,
        sourceSide: sameValue ? 'both' : pick === f ? 'front' : 'back'
      });
    } else if (f?.value) {
      merged.push({ ...f, sourceSide: 'front' });
    } else if (b?.value) {
      merged.push({ ...b, sourceSide: 'back' });
    } else if (c?.value) {
      merged.push({ ...c, sourceSide: 'both' });
    } else if (count > 0) {
      merged.push({ ...(c || f || b), sourceSide: null });
    }
  }

  return applyQrCorroboration(merged, documentType, forensics);
}

function applyQrCorroboration(fields, documentType, forensics) {
  const qr = forensics?.qr;
  if (!qr?.decoded || !qr?.parsedFields || documentType !== 'Aadhaar Card') return fields;
  const pf = qr.parsedFields;
  const qrSide = qr.sourceSide || 'back';

  return fields.map((f) => {
    if (f.value) return f;
    if (f.key === 'fullName' && pf.name) {
      return buildField('fullName', f.label, { value: pf.name, confidence: 0.90, sourceSide: qrSide }, qrSide);
    }
    if (f.key === 'dateOfBirth' && (pf.dob || pf.yob)) {
      return buildField('dateOfBirth', f.label, { value: pf.dob || pf.yob, confidence: 0.90, sourceSide: qrSide }, qrSide);
    }
    if (f.key === 'gender' && pf.gender) {
      const g = /^m$/i.test(pf.gender) ? 'Male' : /^f$/i.test(pf.gender) ? 'Female' : pf.gender;
      return buildField('gender', f.label, { value: g, confidence: 0.90, sourceSide: qrSide }, qrSide);
    }
    return f;
  });
}

function buildExtractedFieldsSchema(fields) {
  const out = {};
  for (const f of fields) {
    const snake = toSnakeKey(f.key);
    out[snake] = {
      value: f.value || null,
      confidence: f.confidence ?? null,
      uncertain: Boolean(f.uncertain),
      box: f.box || null,
      page: f.page || null,
      source_side: f.sourceSide || null,
      status: f.status
    };
  }
  return out;
}

function extractDeterministicMetadata({
  text,
  frontText = '',
  backText = '',
  originalName = '',
  rawOcrConfidence = null,
  ocrLines = [],
  visualFeatures = {},
  forensics = {},
  documentTypeHint = ''
}) {
  const cls = classifyDocumentUniversal({
    text,
    frontText,
    backText,
    originalName,
    visualFeatures,
    forensics,
    documentTypeHint
  });
  const ocrConfidence = computeOcrExtractionConfidence(text, rawOcrConfidence);

  const fields = mergeDualSideFields({
    category: cls.category,
    documentType: cls.documentType,
    text,
    ocrLines,
    frontText,
    backText,
    forensics
  });

  const missingFieldKeys = fields.filter((f) => !f.value).map((f) => toSnakeKey(f.key));

  return {
    category: cls.category,
    documentType: cls.documentType,
    classificationConfidence: cls.classificationConfidencePct,
    classificationConfidenceFloat: cls.classificationConfidence,
    classificationStatus: cls.classificationStatus,
    classificationReason: cls.reason,
    topCandidates: cls.topCandidates,
    extractionConfidence: ocrConfidence,
    ocrQuality: ocrConfidence >= 80 ? 'Clear' : ocrConfidence >= 55 ? 'Moderate' : 'Low / Unclear',
    document_category: cls.category,
    document_type: cls.documentType,
    classification_confidence: cls.classificationConfidence,
    classification_status: cls.classificationStatus,
    front_ocr_text: frontText || text || '',
    back_ocr_text: backText || '',
    extracted_fields: buildExtractedFieldsSchema(fields),
    missing_fields: missingFieldKeys,
    fields,
    fieldsMap: buildFieldsMap(fields)
  };
}

function verifyValueInSource(value, sourceText) {
  if (!isMeaningfulValue(value)) return false;
  const valStr = String(value).trim();
  const normalizedSource = sourceText.toLowerCase().replace(/\s+/g, ' ');
  const normalizedVal = valStr.toLowerCase().replace(/\s+/g, ' ');
  if (normalizedSource.includes(normalizedVal)) return true;

  const tokens = normalizedVal
    .replace(/[^a-z0-9\u0900-\u097F\s]/g, ' ')
    .split(/\s+/)
    .filter((t) => t.length >= 2);
  if (tokens.length === 0) return false;
  const matched = tokens.filter((t) => normalizedSource.includes(t));
  return matched.length / tokens.length >= 0.6;
}

async function extractWithGemini(
  text,
  originalName,
  rawOcrConfidence,
  { enhancedImageBase64 = null, enhancedImageMimeType = null } = {}
) {
  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey || (!hasUsableTextDensity(text) && !enhancedImageBase64)) return null;

  const model = (process.env.GEMINI_MODEL || 'gemini-2.0-flash').trim();
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;

  const prompt = [
    'You are a strict document classification and structured metadata extraction engine.',
    `Original Filename: ${originalName}`,
    'Instructions:',
    '1. Identify category from: Identity, Educational, Financial, Business, Legal, Government Certificate, Transport, General, Unknown.',
    '2. Identify the specific document_type (e.g., Aadhaar Card, PAN Card, Passport, Voter ID, Driving Licence, 10th Marksheet, 12th Marksheet, University Marksheet, Degree Certificate, Bank Statement, Invoice / Receipt, Salary Slip, GST Registration Certificate, Vehicle RC, Birth Certificate, Unknown Document).',
    '3. Distinguish fields strictly using document structure, layout, and nearby labels (never assign an address to fullName, never mix guardian name with address, and separate 6-digit PIN code).',
    '4. CRITICAL: If a field is missing, obscured, or unreadable in both the image and OCR text, set "value": null, "confidence": null, and "uncertain": true. NEVER invent or guess missing names, dates, or numbers.',
    '5. If a field is only partially legible or uncertain, set "uncertain": true and reflect low confidence (< 0.65).',
    '6. If this is a Bank Statement, mask all but the last 4 characters of Account Number (e.g. XXXXXXXX1234).',
    '',
    'Respond with STRICT JSON ONLY matching this schema:',
    '{',
    '  "category": "<Identity|Educational|Financial|Business|Legal|Government Certificate|Transport|General|Unknown>",',
    '  "document_type": "<string>",',
    '  "fields": [',
    '    { "key": "<camelCase>", "label": "<Human Label>", "value": "<string or null>", "confidence": <float 0.0-1.0 or null>, "uncertain": <boolean> }',
    '  ]',
    '}',
    '',
    'OCR Extracted Text:',
    text ? text.slice(0, 12000) : '[NO USABLE OCR TEXT]'
  ].join('\n');

  const parts = [{ text: prompt }];
  if (enhancedImageBase64 && enhancedImageMimeType) {
    parts.push({
      inlineData: {
        mimeType: enhancedImageMimeType,
        data: enhancedImageBase64
      }
    });
  }

  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [{ parts }],
      generationConfig: {
        temperature: 0.05,
        responseMimeType: 'application/json'
      }
    })
  });

  if (!response.ok) {
    const bodyText = await response.text().catch(() => '');
    console.warn(`[Gemini Metadata HTTP ${response.status}]: Check GEMINI_API_KEY in backend/.env. Continuing with local OCR pipeline. ${bodyText.slice(0, 140)}`);
    return null;
  }
  const data = await response.json();
  const raw = data?.candidates?.[0]?.content?.parts?.[0]?.text || '';
  const cleaned = raw.replace(/^```json\s*/i, '').replace(/```$/i, '').trim();
  const parsed = JSON.parse(cleaned);

  const category = CATEGORY_MAP.has(parsed.category) ? parsed.category : 'General';
  const documentType = cleanValue(parsed.document_type) || 'General Document';
  const ocrConfidence = computeOcrExtractionConfidence(text, rawOcrConfidence);

  const fields = Array.isArray(parsed.fields)
    ? parsed.fields
        .filter((f) => f && f.label)
        .map((f) => {
          let val = cleanValue(f.value);
          const isBankAcct =
            String(f.key || f.label).toLowerCase().includes('account') &&
            String(f.key || f.label).toLowerCase().includes('number');

          let corroboratedByOcr = true;
          if (val && isBankAcct) {
            const digitsOnly = val.replace(/[^A-Za-z0-9]/g, '');
            const last4 = digitsOnly.slice(-4);
            if (!last4 || (text && !text.includes(last4))) {
              corroboratedByOcr = false;
            }
            val = maskAccountNumber(val);
          } else if (val) {
            corroboratedByOcr = verifyValueInSource(val, text);
          }

          // Never treat uncorroborated AI-only readings as verified high-confidence values
          if (val && !corroboratedByOcr && !enhancedImageBase64) {
            val = null;
          }

          const rawConf = f.confidence ?? (corroboratedByOcr ? ocrConfidence / 100 : 0.55);
          let normConf = toNormalizedConf(rawConf, 0.55);
          if (!corroboratedByOcr || f.uncertain) {
            normConf = Math.min(normConf, 0.58);
          } else {
            normConf = Math.min(normConf, 0.82);
          }

          const key = String(f.key || f.label).replace(/[^a-zA-Z0-9_]+/g, '_');
          const built = buildField(key, String(f.label).trim(), { value: val, confidence: val ? normConf : null });
          return {
            ...built,
            aiGenerated: true,
            verifiedByOcr: Boolean(val && corroboratedByOcr)
          };
        })
    : [];

  return {
    category,
    documentType,
    classificationConfidence: category === 'Unknown' ? 35 : 84,
    extractionConfidence: ocrConfidence,
    ocrQuality: ocrConfidence >= 80 ? 'Clear' : ocrConfidence >= 55 ? 'Moderate' : 'Low / Unclear',
    fields,
    fieldsMap: buildFieldsMap(fields)
  };
}

/**
 * Runs universal document classification and dynamic metadata extraction for any uploaded document.
 */
export async function extractDocumentMetadata({
  extractedText,
  frontText = '',
  backText = '',
  ocrLines = [],
  originalName = '',
  rawOcrConfidence = null,
  visualFeatures = {},
  forensics = {},
  documentTypeHint = '',
  enhancedImageBase64 = null,
  enhancedImageMimeType = null
}) {
  const det = extractDeterministicMetadata({
    text: extractedText,
    frontText,
    backText,
    originalName,
    rawOcrConfidence,
    ocrLines,
    visualFeatures,
    forensics,
    documentTypeHint
  });

  // Invoke Gemini enrichment only when configured AND deterministic extraction is incomplete/uncertain
  const detectedCount = det.fields.filter((f) => f.value).length;
  const needsAiHelp =
    det.classificationStatus !== 'IDENTIFIED' ||
    detectedCount < 2 ||
    (rawOcrConfidence !== null && rawOcrConfidence < 70);

  if ((process.env.GEMINI_API_KEY || '').trim() && needsAiHelp) {
    try {
      const aiResult = await extractWithGemini(extractedText, originalName, rawOcrConfidence, {
        enhancedImageBase64,
        enhancedImageMimeType
      });
      if (aiResult) {
        // Preserve all deterministic OCR-verified fields; only fill missing gaps from Gemini
        const mergedFields = det.fields.map((df) => {
          if (df.value) return df;
          const aiMatch = aiResult.fields.find((af) => af.key === df.key && af.value);
          return aiMatch || df;
        });
        for (const af of aiResult.fields) {
          if (af.value && !mergedFields.some((mf) => mf.key === af.key)) {
            mergedFields.push(af);
          }
        }
        const resolvedType =
          det.classificationStatus === 'IDENTIFIED' ? det.documentType : aiResult.documentType || det.documentType;
        const resolvedCategory =
          det.classificationStatus === 'IDENTIFIED' ? det.category : aiResult.category || det.category;
        const resolvedStatus =
          det.classificationStatus === 'IDENTIFIED'
            ? 'IDENTIFIED'
            : resolvedCategory === 'Unknown'
            ? 'UNKNOWN DOCUMENT'
            : 'MANUAL REVIEW REQUIRED';

        return {
          ...det,
          category: resolvedCategory,
          documentType: resolvedType,
          document_category: resolvedCategory,
          document_type: resolvedType,
          classificationStatus: resolvedStatus,
          classification_status: resolvedStatus,
          fields: mergedFields,
          fieldsMap: buildFieldsMap(mergedFields),
          extracted_fields: buildExtractedFieldsSchema(mergedFields)
        };
      }
    } catch (err) {
      console.warn('[Gemini Metadata Fallback]:', err?.message || err);
    }
  }

  return det;
}
