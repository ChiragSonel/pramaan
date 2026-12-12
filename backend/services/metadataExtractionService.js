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
  'General',
  'Unknown'
]);

const PLACEHOLDER_VALUES = new Set(['-', '--', 'n/a', 'na', 'none', 'null', 'not detected', 'unknown']);

const KNOWN_STOP_LABEL_PATTERN =
  /^(?:full\s+name|name|student\s+name|employee\s+name|father(?:'s)?\s+name|mother(?:'s)?\s+name|s\/o|d\/o|w\/o|c\/o|dob|date\s+of\s+birth|gender|sex|document\s+n(?:o|umber)|id\s+n(?:o|umber)|aadhaar|pan|passport|address|issue\s+date|expiry\s+date|valid|roll\s+n(?:o|umber)|registration\s+n(?:o|umber)|institution|course|degree|marks|percentage|passing\s+year|invoice|seller|buyer|total|tax|account|bank|ifsc|opening|closing|basic|gross|net|designation|pay\s+period|phone|mobile|email|signature|नाम|पिता\s+का\s+नाम|पता|जन्म\s+तिथि)\b/i;

const ADDRESS_STOP_LABEL_PATTERN =
  /^(?:full\s+name|name|student\s+name|employee\s+name|dob|date\s+of\s+birth|gender|sex|document\s+n(?:o|umber)|id\s+n(?:o|umber)|aadhaar|pan|passport|issue\s+date|expiry\s+date|valid|roll\s+n(?:o|umber)|registration\s+n(?:o|umber)|institution|course|degree|marks|percentage|passing\s+year|invoice|seller|buyer|total|tax|account|bank|ifsc|opening|closing|basic|gross|net|designation|pay\s+period|phone|mobile|email|signature|powered\s+by|नाम|पता|जन्म\s+तिथि)\b/i;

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
    .replace(/^[\s:|\-–—]+/, '')
    .replace(/[\s|]+$/, '')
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
    sourceSide: val ? result?.sourceSide || sourceSide || 'front' : null
  };
}

/**
 * Spatial label-value extractor leveraging bounding-box cells, horizontal alignment,
 * and single-column stacking to avoid mixing adjacent columns.
 */
function extractSpatialLabeledField(ocrLines, textLines, labels, options = {}) {
  const { allowNextLine = true, valueValidator = null } = options;
  const labelPattern = labels.map(escapeRegex).join('|');
  const inlineRegex = new RegExp(`^(?:${labelPattern})\\s*(?:[:\\-–—]|is)\\s*(.+)$`, 'i');
  const bareLabelRegex = new RegExp(`^(?:${labelPattern})\\s*[:\\-–—]?$`, 'i');
  const midLineRegex = new RegExp(`(?:^|[|\\t]|\\s{3,})(?:${labelPattern})\\s*[:\\-–—]\\s*([^|\\n]+)`, 'i');

  if (Array.isArray(ocrLines) && ocrLines.length > 0) {
    // Pass 1A: Prefer explicit "Label: Value" / "Label - Value" across all rows first
    for (let i = 0; i < ocrLines.length; i++) {
      const line = ocrLines[i];
      const lineText = String(line.text || '').trim();
      const lineConf = toNormalizedConf(line.confidence, 0.85);
      const cells = Array.isArray(line.cells) ? line.cells : [];

      for (const cell of cells) {
        const cellInline = String(cell.text || '').trim().match(inlineRegex);
        if (cellInline) {
          const candidate = cleanValue(cellInline[1]);
          if (candidate && (!valueValidator || valueValidator(candidate))) {
            return { value: candidate, confidence: toNormalizedConf(cell.confidence, lineConf) };
          }
        }
      }

      const inlineMatch = lineText.match(inlineRegex) || lineText.match(midLineRegex);
      if (inlineMatch) {
        let candidate = cleanValue(inlineMatch[1]);
        if (candidate && /\s{3,}[A-Za-z\u0900-\u097F]/.test(candidate)) {
          const splitSegments = candidate.split(/\s{3,}/);
          const kept = [splitSegments[0]];
          for (let s = 1; s < splitSegments.length; s++) {
            if (splitSegments[s].includes(':') || KNOWN_STOP_LABEL_PATTERN.test(splitSegments[s])) break;
            kept.push(splitSegments[s]);
          }
          candidate = cleanValue(kept.join(' '));
        }
        if (candidate && (!valueValidator || valueValidator(candidate))) {
          return { value: candidate, confidence: lineConf };
        }
      }
    }

    // Pass 1B: Spatial adjacent-cell (table row) & vertical column-stacking fallback
    for (let i = 0; i < ocrLines.length; i++) {
      const line = ocrLines[i];
      const lineText = String(line.text || '').trim();
      const lineConf = toNormalizedConf(line.confidence, 0.85);
      const cells = Array.isArray(line.cells) ? line.cells : [];

      if (cells.length >= 2) {
        for (let c = 0; c < cells.length; c++) {
          const cellTxt = String(cells[c].text || '').trim();
          const prevTxt = c > 0 ? String(cells[c - 1].text || '').trim() : '';
          // Skip if previous word sits right next to it with normal word spacing (inside a heading/sentence)
          const labelBox = cells[c].box || [0, 0, 0, 0];
          const prevBox = c > 0 ? cells[c - 1].box || [0, 0, 0, 0] : null;
          const isTightAfterPrev =
            prevBox && prevTxt && labelBox[0] - prevBox[2] <= Math.max(12, (labelBox[3] - labelBox[1]) * 0.75);

          if (!isTightAfterPrev && bareLabelRegex.test(cellTxt) && c + 1 < cells.length) {
            const valParts = [];
            const valConfs = [];
            let prevX2 = labelBox[2];
            for (let k = c + 1; k < cells.length; k++) {
              const nextCell = cells[k];
              const nextTxt = String(nextCell.text || '').trim();
              if (nextTxt.includes(':')) break;
              if (valParts.length > 0 && nextCell.box && nextCell.box[0] - prevX2 > 85) {
                break;
              }
              valParts.push(nextTxt);
              valConfs.push(toNormalizedConf(nextCell.confidence, lineConf));
              prevX2 = nextCell.box ? nextCell.box[2] : prevX2;
            }
            const joined = cleanValue(valParts.join(' '));
            if (joined && (!valueValidator || valueValidator(joined))) {
              const meanConf = valConfs.reduce((a, b) => a + b, 0) / Math.max(1, valConfs.length);
              return { value: joined, confidence: Number(meanConf.toFixed(2)) };
            }
          }
        }
      }

      if (allowNextLine && bareLabelRegex.test(lineText) && i + 1 < ocrLines.length) {
        const nextLine = ocrLines[i + 1];
        if (nextLine.page === line.page) {
          const lBox = line.box || [0, 0, 500, 20];
          const nBox = nextLine.box || [0, 0, 500, 20];
          const verticalGap = nBox[1] - lBox[3];
          const horizOverlap = Math.min(lBox[2] + 180, nBox[2]) - Math.max(lBox[0] - 40, nBox[0]);
          const nextCandidate = cleanValue(nextLine.text);
          if (
            nextCandidate &&
            !nextCandidate.includes(':') &&
            !KNOWN_STOP_LABEL_PATTERN.test(nextCandidate) &&
            verticalGap <= Math.max(40, (lBox[3] - lBox[1]) * 2.2) &&
            horizOverlap > 0 &&
            (!valueValidator || valueValidator(nextCandidate))
          ) {
            return {
              value: nextCandidate,
              confidence: toNormalizedConf(nextLine.confidence, lineConf * 0.94)
            };
          }
        }
      }
    }
  }

  // Pass 2: Plain line text fallback
  for (let i = 0; i < textLines.length; i++) {
    const line = textLines[i];
    const inlineMatch = line.match(inlineRegex) || line.match(midLineRegex);
    if (inlineMatch) {
      let candidate = cleanValue(inlineMatch[1]);
      if (candidate && /\s{2,}[A-Za-z][A-Za-z /]+:/.test(candidate)) {
        candidate = cleanValue(candidate.split(/\s{2,}(?=[A-Za-z][A-Za-z /]+:)/)[0]);
      }
      if (candidate && (!valueValidator || valueValidator(candidate))) {
        return { value: candidate, confidence: 0.88 };
      }
    }

    if (allowNextLine && bareLabelRegex.test(line) && i + 1 < textLines.length) {
      const nextCandidate = cleanValue(textLines[i + 1]);
      if (nextCandidate && !nextCandidate.includes(':') && (!valueValidator || valueValidator(nextCandidate))) {
        return { value: nextCandidate, confidence: 0.80 };
      }
    }
  }

  return { value: null, confidence: null };
}

function extractFirstRegex(text, regex, groupIndex = 1, ocrLines = [], fallbackConf = 0.82) {
  const match = String(text).match(regex);
  const val = cleanValue(match?.[groupIndex]);
  if (!val) return { value: null, confidence: null };

  // Use the matched OCR line's actual confidence if available
  const matchingLine = (ocrLines || []).find((l) => String(l.text || '').includes(val));
  const conf = matchingLine ? toNormalizedConf(matchingLine.confidence, fallbackConf) : fallbackConf;
  return { value: val, confidence: conf };
}

function extractDateByLabels(ocrLines, textLines, text, labels, fallbackRegex = null) {
  const labeled = extractSpatialLabeledField(ocrLines, textLines, labels);
  if (labeled.value) return labeled;
  if (fallbackRegex) {
    return extractFirstRegex(text, fallbackRegex, 1, ocrLines, 0.78);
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

  let anchorIdx = lines.findIndex((l) =>
    /(?:date\s*of\s*birth|d\.?[o0]\.?[b8]\.?|00[b8]|year\s*of\s*birth|जन्म\s*तिथि|^\s*(?:19|20)\d{2}[\/\-]\d{2}[\/\-]\d{2}\s*$|^\s*\d{2}[\/\-]\d{2}[\/\-](?:19|20)\d{2}\s*$)/i.test(
      l.text
    )
  );
  if (anchorIdx <= 0) {
    anchorIdx = lines.findIndex((l) => /\b(?:male|female|transgender)\b/i.test(l.text));
  }

  const boilerplateRe =
    /\b(government|india|govt|unique|identification|authority|uidai|aadhaar|aadhar|mera|pehchan|income|tax|department|permanent|account|number|card|male|female|transgender|dob|birth|issued|download|address|enrolment|enrollment|vid|help|gov|org|election|commission|driving|licence|license|republic)\b/i;

  if (anchorIdx > 0) {
    for (let i = anchorIdx - 1; i >= Math.max(0, anchorIdx - 4); i--) {
      let raw = lines[i].text.trim();
      if (!raw) continue;
      if (/[\u0900-\u097F]/.test(raw) && /[A-Za-z]{2,}/.test(raw)) {
        const latinSeg = raw.replace(/[\u0900-\u097F|]+/g, ' ').trim();
        if (latinSeg) raw = latinSeg;
      }
      const cleaned = cleanValue(raw);
      if (!cleaned || cleaned.length < 3 || cleaned.length > 50) continue;
      if (/\d|:/.test(cleaned) || boilerplateRe.test(cleaned)) continue;
      if (!/^[A-Za-z][A-Za-z.'\s]{2,48}$/.test(cleaned)) continue;

      const words = cleaned.split(/\s+/).filter(Boolean);
      if (words.length < 1 || words.length > 5 || !words.some((w) => w.length >= 2)) continue;
      if (lines[i].confidence < 0.65) continue;

      return {
        value: cleaned,
        confidence: Number((lines[i].confidence * 0.92).toFixed(2))
      };
    }
  }

  return { value: null, confidence: null };
}

function normalizeDateToken(result) {
  if (!result?.value) return result;
  const m = String(result.value).match(/(\d{2}[\/\-]\d{2}[\/\-]\d{2,4}|\d{4}[\/\-]\d{2}[\/\-]\d{2}|\b(?:19|20)\d{2}\b)/);
  if (!m) return result;
  return { ...result, value: m[1] };
}

function extractIdentityFields(text, textLines, ocrLines, documentType) {
  let fullName = extractSpatialLabeledField(ocrLines, textLines, [
    'full name',
    'name',
    'holder name',
    'cardholder name'
  ]);
  if (!fullName.value) {
    fullName = extractSpatialLabeledField(ocrLines, textLines, ['नाम']);
  }
  if (!fullName.value) {
    fullName = extractUnlabeledIdName(ocrLines, textLines, documentType);
  }
  const fathersName = extractSpatialLabeledField(ocrLines, textLines, [
    "father's name",
    'father name',
    's/o',
    'd/o',
    'w/o',
    'c/o',
    'पिता का नाम'
  ]);
  let dob = extractDateByLabels(
    ocrLines,
    textLines,
    text,
    ['date of birth', 'dob', 'd0b', '008', 'd.o.b', 'birth date', 'year of birth', 'जन्म तिथि'],
    /(?:^|[\s/|])(?:date\s*of\s*birth|d\.?[o0]\.?[b8]\.?|00[b8]|year\s*of\s*birth|जन्म\s*तिथि)\s*[:\-–—]?\s*(\d{2}[\/\-]\d{2}[\/\-]\d{2,4}|\d{4}[\/\-]\d{2}[\/\-]\d{2})/i
  );
  if (!dob.value && documentType === 'Aadhaar Card') {
    dob = extractFirstRegex(
      text,
      /(?:^|\n)\s*((?:19|20)\d{2}-\d{2}-\d{2}|\d{2}[\/\-]\d{2}[\/\-](?:19|20)\d{2})\s*(?=\r?\n|$)/im,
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

  let docNumber = extractSpatialLabeledField(ocrLines, textLines, [
    'document number',
    'document no',
    'id number',
    'id no',
    'aadhaar number',
    'aadhaar no',
    'pan number',
    'pan no',
    'pan',
    'passport number',
    'passport no',
    'dl no',
    'licence number',
    'license number',
    'पहचान संख्या'
  ]);
  if (!docNumber.value && documentType === 'Aadhaar Card') {
    // Strip 16-digit VID lines so VID is never mistaken for the 12-digit Aadhaar number
    const textWithoutVid = text.replace(/(?:vid\s*[:\-]?\s*)?\b\d{4}\s?\d{4}\s?\d{4}\s?\d{4}\b/gi, ' ');
    docNumber = extractFirstRegex(textWithoutVid, /\b([2-9]\d{3}\s?\d{4}\s?\d{4})\b/, 1, ocrLines, 0.86);
    if (!docNumber.value) {
      docNumber = extractFirstRegex(textWithoutVid, /\b((?:[xX*]{4}\s?){1,2}\d{4})\b/, 1, ocrLines, 0.85);
    }
  } else if (!docNumber.value && documentType === 'PAN Card') {
    docNumber = extractFirstRegex(text, /\b([A-Z]{5}\d{4}[A-Z])\b/, 1, ocrLines, 0.88);
  } else if (!docNumber.value && documentType === 'Passport') {
    docNumber = extractFirstRegex(text, /\b([A-Z]\d{7})\b/, 1, ocrLines, 0.80);
  } else if (!docNumber.value && documentType === 'Voter ID') {
    docNumber = extractFirstRegex(text, /\b([A-Z]{3}\d{7})\b/, 1, ocrLines, 0.86);
  } else if (!docNumber.value && documentType === 'Driving Licence') {
    docNumber = extractFirstRegex(text, /\b([A-Z]{2}[- ]?\d{2}[- ]?(?:19|20)\d{2}\d{7})\b/, 1, ocrLines, 0.85);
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
      'valid till',
      'valid upto',
      'expires on'
    ])
  );

  const fields = [
    buildField('fullName', 'Full Name', fullName),
    ...(fathersName.value ? [buildField('fathersName', "Father's Name", fathersName)] : []),
    buildField('dateOfBirth', 'Date of Birth', dob),
    buildField('gender', 'Gender', gender),
    buildField('documentNumber', 'Document Number', docNumber),
    buildField('address', 'Address', address),
    buildField('issueDate', 'Issue Date', issueDate),
    buildField('expiryDate', 'Expiry Date', expiryDate)
  ];
  return fields;
}

function extractEducationalFields(text, textLines, ocrLines) {
  let studentName = extractSpatialLabeledField(ocrLines, textLines, [
    'student name',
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
    'examination',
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

  return [
    buildField('studentName', 'Student Name', studentName),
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

  return [
    buildField('entityName', 'Company / Entity Name', entityName),
    buildField('registrationNumber', 'Registration / Licence No', regNumber),
    buildField('businessType', 'Business Type', businessType),
    buildField('issuingAuthority', 'Issuing Authority', authority),
    buildField('issueDate', 'Issue Date', issueDate),
    buildField('expiryDate', 'Expiry Date', expiryDate),
    buildField('registeredAddress', 'Registered Address', address)
  ];
}

function extractGovernmentCertificateFields(text, textLines, ocrLines) {
  const fullName = extractSpatialLabeledField(ocrLines, textLines, [
    'applicant name',
    'child name',
    'name of child',
    'beneficiary name',
    'full name',
    'name'
  ]);
  const parentName = extractSpatialLabeledField(ocrLines, textLines, [
    "father's name",
    'father name',
    "mother's name",
    'parent name',
    's/o',
    'd/o',
    'w/o'
  ]);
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
    buildField('address', 'Address', address)
  ];
}

function extractTransportFields(text, textLines, ocrLines) {
  const ownerName = extractSpatialLabeledField(ocrLines, textLines, [
    'owner name',
    'registered owner',
    'insured name',
    'policyholder',
    'name'
  ]);
  let docNumber = extractSpatialLabeledField(ocrLines, textLines, [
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
    extractDateByLabels(ocrLines, textLines, text, ['registration date', 'reg date', 'issue date', 'valid from', 'test date'])
  );
  const expiryDate = normalizeDateToken(
    extractDateByLabels(ocrLines, textLines, text, ['valid upto', 'valid till', 'reg validity', 'expiry date'])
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

function buildFieldsMap(fields) {
  const map = {};
  for (const f of fields) {
    map[f.key] = {
      label: f.label,
      value: f.value,
      confidence: f.confidence,
      status: f.status,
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

async function extractWithGemini(text, originalName, rawOcrConfidence) {
  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey || !hasUsableTextDensity(text)) return null;

  const model = (process.env.GEMINI_MODEL || 'gemini-2.0-flash').trim();
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;

  const prompt = [
    'You are a strict document classification and metadata extraction engine.',
    `Original Filename: ${originalName}`,
    'Instructions:',
    '1. Identify category from: Identity, Educational, Financial, Business, Legal, General, Unknown.',
    '2. Identify the specific document_type (e.g., Aadhaar Card, PAN Card, Passport, Driving Licence, Mark Sheet, Degree Certificate, Transcript, Bank Statement, Invoice / Receipt, Salary Slip, Company Registration Certificate, Business Licence, Legal Contract, Affidavit, Legal Notice, Letter, Application / Form, General Document, Unknown Document).',
    '3. Extract relevant structured fields for THAT document type from the OCR text ONLY.',
    '4. CRITICAL: If a field is missing from the OCR text, set "value": null and "confidence": null. NEVER invent or guess missing names, dates, numbers, or amounts.',
    '5. If this is a Bank Statement, mask all but the last 4 characters of Account Number (e.g. XXXXXXXX1234).',
    '',
    'Respond with STRICT JSON ONLY matching this schema:',
    '{',
    '  "category": "<Identity|Educational|Financial|Business|Legal|General|Unknown>",',
    '  "document_type": "<string>",',
    '  "fields": [',
    '    { "key": "<camelCase>", "label": "<Human Label>", "value": "<string or null>", "confidence": <float 0.0-1.0 or null> }',
    '  ]',
    '}',
    '',
    'OCR Extracted Text:',
    text.slice(0, 12000)
  ].join('\n');

  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [{ parts: [{ text: prompt }] }],
      generationConfig: {
        temperature: 0.05,
        responseMimeType: 'application/json'
      }
    })
  });

  if (!response.ok) return null;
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

          if (val && !isBankAcct && !verifyValueInSource(val, text)) {
            val = null;
          } else if (val && isBankAcct) {
            const digitsOnly = val.replace(/[^A-Za-z0-9]/g, '');
            const last4 = digitsOnly.slice(-4);
            if (!last4 || !text.includes(last4)) {
              val = null;
            } else {
              val = maskAccountNumber(val);
            }
          }

          const rawConf = f.confidence ?? ocrConfidence / 100;
          const normConf = toNormalizedConf(rawConf, ocrConfidence / 100);
          const key = String(f.key || f.label).replace(/[^a-zA-Z0-9_]+/g, '_');
          return buildField(key, String(f.label).trim(), { value: val, confidence: val ? normConf : null });
        })
    : [];

  return {
    category,
    documentType,
    classificationConfidence: 90,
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
  documentTypeHint = ''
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

  // Only invoke Gemini enrichment when text is usable AND deterministic extraction found sparse fields
  const detectedCount = det.fields.filter((f) => f.value).length;
  if ((process.env.GEMINI_API_KEY || '').trim() && detectedCount < 2) {
    try {
      const aiResult = await extractWithGemini(extractedText, originalName, rawOcrConfidence);
      if (aiResult && aiResult.fields.length > detectedCount) {
        return {
          ...det,
          ...aiResult,
          document_category: aiResult.category,
          document_type: aiResult.documentType,
          classification_confidence: Number(((aiResult.classificationConfidence || 90) / 100).toFixed(2)),
          classification_status: aiResult.category === 'Unknown' ? 'UNKNOWN DOCUMENT' : 'IDENTIFIED',
          front_ocr_text: frontText || extractedText || '',
          back_ocr_text: backText || '',
          extracted_fields: buildExtractedFieldsSchema(aiResult.fields)
        };
      }
    } catch (err) {
      console.warn('[Gemini Metadata Fallback]:', err?.message || err);
    }
  }

  return det;
}
