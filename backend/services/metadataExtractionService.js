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

function buildField(key, label, result) {
  const val = result?.value || null;
  const { confidence, status } = classifyFieldStatus(result?.confidence, val);
  return {
    key,
    label,
    value: val,
    confidence,
    status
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

        for (let j = i + 1; j < Math.min(ocrLines.length, i + 5); j++) {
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
          if (/\b\d{5,6}\b/.test(cleaned)) break;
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

      for (let j = i + 1; j < Math.min(textLines.length, i + 4); j++) {
        if ((textLines[j].includes(':') && !/^(?:s\/o|d\/o|w\/o|c\/o)\b/i.test(textLines[j])) || ADDRESS_STOP_LABEL_PATTERN.test(textLines[j])) break;
        const nextPart = cleanValue(textLines[j]);
        if (!nextPart) break;
        parts.push(nextPart);
        if (/\b\d{5,6}\b/.test(nextPart)) break;
      }

      const joined = cleanValue(parts.join(', ').replace(/,\s*,+/g, ', '));
      if (joined) {
        return { value: joined, confidence: 0.84 };
      }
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

function hasUsableTextDensity(text) {
  const trimmed = (text || '').trim();
  if (trimmed.length < 16) return false;
  const alphaNumWords = trimmed.split(/\s+/).filter((w) => /[A-Za-z0-9\u0900-\u097F]{2,}/.test(w));
  return alphaNumWords.length >= 2;
}

/**
 * Classifies a document into category and specific documentType from extracted OCR content.
 */
export function classifyDocument(text, originalName = '') {
  if (!hasUsableTextDensity(text)) {
    return {
      category: 'Unknown',
      documentType: 'Unknown Document',
      classificationConfidence: 30
    };
  }

  const lower = text.toLowerCase();
  const fileLower = (originalName || '').toLowerCase();

  const candidates = [
    {
      category: 'Financial',
      documentType: 'Bank Statement',
      score:
        (lower.includes('bank statement') || lower.includes('statement of account') || lower.includes('account statement') ? 5 : 0) +
        (lower.includes('opening balance') ? 4 : 0) +
        (lower.includes('closing balance') ? 4 : 0) +
        (lower.includes('statement period') ? 3 : 0) +
        (lower.includes('ifsc') || lower.includes('account number') || lower.includes('account no') ? 2 : 0) +
        (lower.includes('debit') && lower.includes('credit') ? 2 : 0) +
        (fileLower.includes('bank') || fileLower.includes('statement') ? 1 : 0)
    },
    {
      category: 'Financial',
      documentType: 'Salary Slip',
      score:
        (lower.includes('salary slip') || lower.includes('payslip') || lower.includes('pay slip') ? 6 : 0) +
        (lower.includes('basic salary') || lower.includes('basic pay') ? 4 : 0) +
        (lower.includes('gross salary') || lower.includes('gross earnings') ? 4 : 0) +
        (lower.includes('net salary') || lower.includes('net pay') ? 4 : 0) +
        (lower.includes('pay period') || lower.includes('designation') ? 2 : 0) +
        (lower.includes('employee id') || lower.includes('emp id') ? 2 : 0) +
        (fileLower.includes('salary') || fileLower.includes('payslip') ? 1 : 0)
    },
    {
      category: 'Financial',
      documentType: 'Invoice / Receipt',
      score:
        (lower.includes('tax invoice') || lower.includes('invoice no') || lower.includes('invoice number') ? 5 : 0) +
        (lower.includes('receipt no') || lower.includes('payment receipt') ? 5 : 0) +
        (lower.includes('seller') || lower.includes('bill to') || lower.includes('buyer') ? 3 : 0) +
        (lower.includes('total amount') || lower.includes('grand total') || lower.includes('subtotal') ? 3 : 0) +
        (lower.includes('tax amount') || lower.includes('gstin') || lower.includes('gst') ? 2 : 0) +
        (lower.includes('due date') || lower.includes('invoice date') ? 2 : 0) +
        (fileLower.includes('invoice') || fileLower.includes('receipt') ? 1 : 0)
    },
    {
      category: 'Educational',
      documentType: 'Mark Sheet',
      score:
        (lower.includes('mark sheet') || lower.includes('marksheet') || lower.includes('marks statement') || lower.includes('grade sheet') ? 6 : 0) +
        (lower.includes('marks obtained') || lower.includes('max marks') || lower.includes('total marks') ? 4 : 0) +
        (lower.includes('subject code') || lower.includes('subject name') || lower.includes('credits') ? 4 : 0) +
        (lower.includes('cgpa') || lower.includes('sgpa') || lower.includes('percentage') ? 3 : 0) +
        (lower.includes('roll number') || lower.includes('roll no') || lower.includes('semester') ? 2 : 0) +
        (lower.includes('subjects') || lower.includes('passing year') || /result\s*:\s*(?:pass|fail)/i.test(text) ? 2 : 0)
    },
    {
      category: 'Educational',
      documentType: 'Transcript',
      score:
        (lower.includes('official transcript') || lower.includes('academic transcript') || lower.includes('transcript') ? 6 : 0) +
        (lower.includes('credit hours') || lower.includes('gpa') ? 3 : 0) +
        (lower.includes('student name') || lower.includes('registration no') ? 2 : 0)
    },
    {
      category: 'Educational',
      documentType: 'Degree Certificate',
      score:
        (lower.includes('degree certificate') || lower.includes('provisional certificate') || lower.includes('conferred upon') ? 7 : 0) +
        ((lower.includes('bachelor of') || lower.includes('master of') || lower.includes('doctor of philosophy')) &&
        !lower.includes('subject code') &&
        !lower.includes('sgpa')
          ? 5
          : 0) +
        (lower.includes('university') || lower.includes('institution') || lower.includes('convocation') ? 3 : 0) +
        (lower.includes('student name') || lower.includes('passing year') || lower.includes('roll no') ? 2 : 0)
    },
    {
      category: 'Educational',
      documentType: 'School Certificate',
      score:
        (lower.includes('transfer certificate') || lower.includes('bonafide certificate') || lower.includes('school certificate') ? 6 : 0) +
        (lower.includes('student name') && (lower.includes('school') || lower.includes('principal') || lower.includes('class')) ? 4 : 0)
    },
    {
      category: 'Identity',
      documentType: 'Aadhaar Card',
      score:
        (lower.includes('aadhaar') || lower.includes('uidai') || lower.includes('unique identification') || text.includes('आधार') ? 6 : 0) +
        (/\b\d{4}\s\d{4}\s\d{4}\b/.test(text) ? 4 : 0) +
        (lower.includes('date of birth') || lower.includes('dob') || text.includes('जन्म') ? 2 : 0)
    },
    {
      category: 'Identity',
      documentType: 'PAN Card',
      score:
        (lower.includes('permanent account number') || lower.includes('income tax department') ? 6 : 0) +
        (/\b[A-Z]{5}\d{4}[A-Z]\b/.test(text) ? 5 : 0) +
        (lower.includes('pan card') || lower.includes('pan no') ? 4 : 0)
    },
    {
      category: 'Identity',
      documentType: 'Passport',
      score:
        (lower.includes('passport') ? 6 : 0) +
        (lower.includes('passport no') || lower.includes('place of birth') || lower.includes('nationality') ? 4 : 0) +
        (lower.includes('expiry date') || lower.includes('date of expiry') ? 2 : 0)
    },
    {
      category: 'Identity',
      documentType: 'Voter ID',
      score:
        (lower.includes('election commission of india') || lower.includes('elector photo identity') || lower.includes('voter id') ? 7 : 0) +
        (/\b[A-Z]{3}\d{7}\b/.test(text) ? 5 : 0) +
        (lower.includes('elector') && (lower.includes('constituency') || lower.includes('father')) ? 3 : 0)
    },
    {
      category: 'Identity',
      documentType: 'Driving Licence',
      score:
        (lower.includes('driving licence') || lower.includes('driving license') || lower.includes('driver license') ? 7 : 0) +
        (lower.includes('dl no') || lower.includes('class of vehicle') || lower.includes('transport authority') || lower.includes('valid till') ? 4 : 0)
    },
    {
      category: 'Identity',
      documentType: 'Identity Document',
      score:
        (lower.includes('identity card') || lower.includes('national id') || text.includes('पहचान पत्र') ? 5 : 0) +
        ((lower.includes('date of birth') || lower.includes('dob') || text.includes('जन्म तिथि')) &&
        (lower.includes('gender') || lower.includes('document number') || lower.includes('id number') || text.includes('नाम'))
          ? 4
          : 0)
    },
    {
      category: 'Government Certificate',
      documentType: 'Birth Certificate',
      score:
        (lower.includes('birth certificate') || lower.includes('certificate of birth') || lower.includes('registration of birth') ? 8 : 0) +
        (lower.includes('date of birth') && (lower.includes('place of birth') || lower.includes('municipal') || lower.includes('registrar')) ? 4 : 0)
    },
    {
      category: 'Government Certificate',
      documentType: 'Caste Certificate',
      score:
        (lower.includes('caste certificate') || lower.includes('community certificate') ? 8 : 0) +
        (lower.includes('scheduled caste') || lower.includes('scheduled tribe') || lower.includes('obc') || lower.includes('tehsildar') ? 3 : 0)
    },
    {
      category: 'Government Certificate',
      documentType: 'Domicile Certificate',
      score:
        (lower.includes('domicile certificate') ? 8 : 0) +
        (lower.includes('permanent resident') || lower.includes('tehsildar') || lower.includes('district magistrate') ? 3 : 0)
    },
    {
      category: 'Government Certificate',
      documentType: 'Income Certificate',
      score:
        (lower.includes('income certificate') ? 8 : 0) +
        (lower.includes('annual income') || lower.includes('family income') || lower.includes('tehsildar') ? 4 : 0)
    },
    {
      category: 'Government Certificate',
      documentType: 'Residence Certificate',
      score:
        (lower.includes('residence certificate') || lower.includes('residential certificate') ? 8 : 0) +
        (lower.includes('residing at') || lower.includes('tehsildar') ? 3 : 0)
    },
    {
      category: 'Transport',
      documentType: 'Vehicle RC',
      score:
        (lower.includes('certificate of registration') || lower.includes('registration certificate') && (lower.includes('chassis') || lower.includes('engine') || lower.includes('vehicle')) ? 8 : 0) +
        (lower.includes('vehicle rc') || lower.includes('registering authority') || lower.includes('chassis no') ? 6 : 0) +
        (/\b[A-Z]{2}[- ]?\d{1,2}[- ]?[A-Z]{1,3}[- ]?\d{4}\b/.test(text) && (lower.includes('chassis') || lower.includes('fuel') || lower.includes('owner')) ? 4 : 0)
    },
    {
      category: 'Transport',
      documentType: 'Motor Insurance Policy',
      score:
        ((lower.includes('motor') || lower.includes('vehicle') || lower.includes('two wheeler') || lower.includes('private car')) && lower.includes('insurance') ? 7 : 0) +
        (lower.includes('policy no') || lower.includes('idv') || lower.includes('third party') ? 4 : 0)
    },
    {
      category: 'Transport',
      documentType: 'PUC Certificate',
      score:
        (lower.includes('pollution under control') || lower.includes('puc certificate') || lower.includes('puc no') ? 8 : 0) +
        (lower.includes('emission') && (lower.includes('co') || lower.includes('hc') || lower.includes('vehicle')) ? 4 : 0)
    },
    {
      category: 'Transport',
      documentType: 'Vehicle Permit / Fitness Certificate',
      score:
        (lower.includes('fitness certificate') || lower.includes('goods carriage permit') || lower.includes('national permit') || lower.includes('vehicle permit') ? 8 : 0) +
        (lower.includes('chassis') || lower.includes('permit no') || lower.includes('rto') ? 3 : 0)
    },
    {
      category: 'Business',
      documentType: 'GST Registration Certificate',
      score:
        (lower.includes('gst registration') || lower.includes('goods and services tax') || lower.includes('form gst reg') ? 7 : 0) +
        (/\b[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]\b/.test(text) ? 5 : 0)
    },
    {
      category: 'Business',
      documentType: 'Udyam Registration Certificate',
      score:
        (lower.includes('udyam registration') || lower.includes('msme') && lower.includes('udyam') ? 7 : 0) +
        (/\bUDYAM-[A-Z]{2}-\d{2}-\d{7}\b/i.test(text) ? 5 : 0)
    },
    {
      category: 'Business',
      documentType: 'Company Registration Certificate',
      score:
        (lower.includes('certificate of incorporation') || lower.includes('company registration') ? 7 : 0) +
        (lower.includes('corporate identity number') || lower.includes('cin:') || lower.includes('registrar of companies') ? 5 : 0) +
        (lower.includes('llp') || lower.includes('private limited') ? 2 : 0)
    },
    {
      category: 'Business',
      documentType: 'Business Licence',
      score:
        (lower.includes('business licence') || lower.includes('business license') || lower.includes('trade licence') || lower.includes('trade license') ? 8 : 0) +
        (lower.includes('licensing authority') || lower.includes('permit no') ? 4 : 0)
    },
    {
      category: 'Legal',
      documentType: 'Affidavit',
      score:
        (lower.includes('affidavit') || lower.includes('solemnly affirm') || lower.includes('deponent') ? 7 : 0) +
        (lower.includes('notary') || lower.includes('sworn before') ? 3 : 0)
    },
    {
      category: 'Legal',
      documentType: 'Legal Notice',
      score:
        (lower.includes('legal notice') || lower.includes('cease and desist') ? 7 : 0) +
        (lower.includes('advocate') || lower.includes('under instructions') ? 3 : 0)
    },
    {
      category: 'Legal',
      documentType: 'Legal Contract / Agreement',
      score:
        (lower.includes('agreement') || lower.includes('contract') ? 4 : 0) +
        (lower.includes('parties') || (lower.includes('between') && lower.includes('and')) ? 3 : 0) +
        (lower.includes('effective date') || lower.includes('governing law') || lower.includes('witnesseth') || lower.includes('terms and conditions') ? 4 : 0) +
        (lower.includes('reference number') || lower.includes('ref no') ? 1 : 0)
    },
    {
      category: 'General',
      documentType: 'Resume / CV',
      score:
        (lower.includes('curriculum vitae') || lower.includes('resume') ? 5 : 0) +
        (lower.includes('work experience') || lower.includes('experience') ? 2 : 0) +
        (lower.includes('education') && lower.includes('skills') ? 3 : 0)
    },
    {
      category: 'General',
      documentType: 'Application / Form',
      score:
        (lower.includes('application form') || lower.includes('form no') || lower.includes('applicant') ? 5 : 0) +
        (lower.includes('declaration') || lower.includes('application date') ? 2 : 0)
    },
    {
      category: 'General',
      documentType: 'Letter',
      score:
        (lower.includes('dear sir') || lower.includes('dear madam') || lower.includes('to whom it may concern') ? 5 : 0) +
        (lower.includes('yours sincerely') || lower.includes('yours faithfully') || lower.includes('subject:') ? 3 : 0)
    }
  ];

  candidates.sort((a, b) => b.score - a.score);
  const best = candidates[0];

  if (!best || best.score < 4) {
    return {
      category: 'General',
      documentType: 'General Document',
      classificationConfidence: 60
    };
  }

  return {
    category: best.category,
    documentType: best.documentType,
    classificationConfidence: Math.min(98, 62 + best.score * 4)
  };
}

function extractUnlabeledIdName(ocrLines, textLines, documentType) {
  if (!['Aadhaar Card', 'PAN Card', 'Identity Document'].includes(documentType)) {
    return { value: null, confidence: null };
  }

  const lines =
    Array.isArray(ocrLines) && ocrLines.length > 0
      ? ocrLines.map((l) => ({ text: String(l.text || ''), confidence: toNormalizedConf(l.confidence, 0.85) }))
      : (textLines || []).map((t) => ({ text: String(t || ''), confidence: 0.82 }));

  let anchorIdx = lines.findIndex((l) =>
    /(?:date\s*of\s*birth|d\.?o\.?b\.?|year\s*of\s*birth|जन्म\s*तिथि|^\s*(?:19|20)\d{2}[\/\-]\d{2}[\/\-]\d{2}\s*$|^\s*\d{2}[\/\-]\d{2}[\/\-](?:19|20)\d{2}\s*$)/i.test(
      l.text
    )
  );
  if (anchorIdx <= 0) {
    anchorIdx = lines.findIndex((l) => /\b(?:male|female|transgender)\b/i.test(l.text));
  }
  if (anchorIdx <= 0) return { value: null, confidence: null };

  const boilerplateRe =
    /\b(government|india|govt|unique|identification|authority|uidai|aadhaar|aadhar|mera|pehchan|income|tax|department|permanent|account|number|card|male|female|transgender|dob|birth|issued|download|address|enrolment|enrollment|vid|help|gov|org)\b/i;

  for (let i = anchorIdx - 1; i >= Math.max(0, anchorIdx - 4); i--) {
    let raw = lines[i].text.trim();
    if (!raw) continue;
    // If bilingual line combined Hindi and English segments, inspect the English portion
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
    if (lines[i].confidence < 0.70) continue;

    return {
      value: cleaned,
      confidence: Number((lines[i].confidence * 0.92).toFixed(2))
    };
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
    ['date of birth', 'dob', 'd.o.b', 'birth date', 'year of birth', 'जन्म तिथि'],
    /(?:^|[\s/|])(?:date\s*of\s*birth|d\.?o\.?b\.?|year\s*of\s*birth|जन्म\s*तिथि)\s*[:\-–—]?\s*(\d{2}[\/\-]\d{2}[\/\-]\d{2,4}|\d{4}[\/\-]\d{2}[\/\-]\d{2})/i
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
    docNumber = extractFirstRegex(text, /\b(\d{4}\s\d{4}\s\d{4})\b/, 1, ocrLines, 0.84);
    if (!docNumber.value) {
      docNumber = extractFirstRegex(text, /\b([xX*]{4,8}\s?\d{4})\b/, 1, ocrLines, 0.84);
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
      status: f.status
    };
  }
  return map;
}

function extractDeterministicMetadata(text, originalName, rawOcrConfidence, ocrLines = []) {
  const { category, documentType, classificationConfidence } = classifyDocument(text, originalName);
  const textLines = normalizeLines(text);
  const ocrConfidence = computeOcrExtractionConfidence(text, rawOcrConfidence);

  let fields = [];
  if (category === 'Identity') {
    fields = extractIdentityFields(text, textLines, ocrLines, documentType);
  } else if (category === 'Educational') {
    fields = extractEducationalFields(text, textLines, ocrLines);
  } else if (documentType === 'Bank Statement') {
    fields = extractBankStatementFields(text, textLines, ocrLines);
  } else if (documentType === 'Invoice / Receipt') {
    fields = extractInvoiceFields(text, textLines, ocrLines);
  } else if (documentType === 'Salary Slip') {
    fields = extractSalarySlipFields(text, textLines, ocrLines);
  } else if (category === 'Business') {
    fields = extractBusinessFields(text, textLines, ocrLines);
  } else if (category === 'Government Certificate') {
    fields = extractGovernmentCertificateFields(text, textLines, ocrLines);
  } else if (category === 'Transport') {
    fields = extractTransportFields(text, textLines, ocrLines);
  } else if (category === 'Legal') {
    fields = extractLegalFields(text, textLines, ocrLines);
  } else {
    fields = extractGeneralFields(text, textLines, ocrLines);
  }

  return {
    category,
    documentType,
    classificationConfidence,
    extractionConfidence: ocrConfidence,
    ocrQuality: ocrConfidence >= 80 ? 'Clear' : ocrConfidence >= 55 ? 'Moderate' : 'Low / Unclear',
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
  ocrLines = [],
  originalName = '',
  rawOcrConfidence = null
}) {
  try {
    const aiResult = await extractWithGemini(extractedText, originalName, rawOcrConfidence);
    if (aiResult && aiResult.fields.length > 0) {
      return aiResult;
    }
  } catch (err) {
    console.warn('[Gemini Metadata Fallback]:', err?.message || err);
  }

  return extractDeterministicMetadata(extractedText, originalName, rawOcrConfidence, ocrLines);
}
