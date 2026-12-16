import crypto from 'node:crypto';
import db from '../../database/database.js';
import { AppError } from '../utils/errors.js';

export const MOCK_DB_DISCLAIMER =
  'This comparison runs exclusively against PRAMAAN internal mock/test team records. It is NOT a government database. "RECORD NOT FOUND" does not imply a document is fake, and "DETAILS MATCH" does not prove official government authenticity.';

const DOC_TYPE_ALIASES = {
  aadhaar: 'Aadhaar Card',
  'aadhaar card': 'Aadhaar Card',
  aadhar: 'Aadhaar Card',
  'aadhar card': 'Aadhaar Card',
  pan: 'PAN Card',
  'pan card': 'PAN Card',
  passport: 'Passport',
  'voter id': 'Voter ID',
  epic: 'Voter ID',
  'driving licence': 'Driving Licence',
  'driving license': 'Driving Licence',
  dl: 'Driving Licence',
  'mark sheet': 'Mark Sheet',
  marksheet: 'Mark Sheet',
  '10th marksheet': 'Mark Sheet',
  '12th marksheet': 'Mark Sheet',
  'university marksheet': 'Mark Sheet',
  'degree certificate': 'Degree Certificate',
  degree: 'Degree Certificate',
  diploma: 'Diploma',
  'college id': 'College ID',
  'other certificate': 'Other Certificate',
  transcript: 'Transcript',
  'school certificate': 'School Certificate',
  'bank statement': 'Bank Statement',
  'salary slip': 'Salary Slip',
  payslip: 'Salary Slip',
  'tax document': 'Tax Document',
  'invoice / receipt': 'Invoice / Receipt',
  invoice: 'Invoice / Receipt',
  'gst registration certificate': 'GST Registration Certificate',
  'gst registration': 'GST Registration Certificate',
  gst: 'GST Registration Certificate',
  'udyam registration certificate': 'Udyam Registration Certificate',
  'udyam registration': 'Udyam Registration Certificate',
  udyam: 'Udyam Registration Certificate',
  'company registration certificate': 'Company Registration Certificate',
  'company registration': 'Company Registration Certificate',
  'business licence': 'Business Licence',
  'business license': 'Business Licence',
  affidavit: 'Affidavit',
  'legal notice': 'Legal Notice',
  'legal certificate': 'Legal Certificate',
  agreement: 'Legal Contract / Agreement',
  contract: 'Legal Contract / Agreement',
  'legal contract / agreement': 'Legal Contract / Agreement',
  'birth certificate': 'Birth Certificate',
  'caste certificate': 'Caste Certificate',
  'domicile certificate': 'Domicile Certificate',
  'income certificate': 'Income Certificate',
  'residence certificate': 'Residence Certificate',
  'ration card': 'Ration Card',
  'vehicle rc': 'Vehicle RC',
  rc: 'Vehicle RC',
  'vehicle insurance': 'Motor Insurance Policy',
  'motor insurance policy': 'Motor Insurance Policy',
  'puc certificate': 'PUC Certificate',
  'vehicle fitness certificate': 'Vehicle Permit / Fitness Certificate',
  'transport permit': 'Vehicle Permit / Fitness Certificate',
  'vehicle permit / fitness certificate': 'Vehicle Permit / Fitness Certificate'
};

export function canonicalizeDocType(rawType = '') {
  const cleaned = String(rawType || '').trim();
  const key = cleaned.toLowerCase();
  return DOC_TYPE_ALIASES[key] || cleaned || 'General Document';
}

export function normalizeIdentifier(raw = '') {
  return String(raw || '')
    .toUpperCase()
    .replace(/[\s\-_./]+/g, '')
    .trim();
}

export function hashDocumentNumber(docType, rawNumber) {
  const canonType = canonicalizeDocType(docType).toLowerCase();
  const normNum = normalizeIdentifier(rawNumber);
  return crypto.createHash('sha256').update(`${canonType}::${normNum}`).digest('hex');
}

export function maskIdentifier(raw = '') {
  const cleaned = String(raw || '').trim();
  if (!cleaned) return '';
  const compact = cleaned.replace(/\s+/g, '');
  if (compact.length <= 4) return 'XXXX';
  const last4 = compact.slice(-4);
  if (/^\d{12}$/.test(compact)) {
    return `XXXX XXXX ${last4}`;
  }
  const maskedPrefix = compact.slice(0, -4).replace(/[A-Za-z0-9]/g, 'X');
  return `${maskedPrefix}${last4}`;
}

function normalizeTextName(name = '') {
  return String(name || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function levenshtein(a, b) {
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;
  const dp = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(0));
  for (let i = 0; i <= m; i++) dp[i][0] = i;
  for (let j = 0; j <= n; j++) dp[0][j] = j;
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + cost);
    }
  }
  return dp[m][n];
}

function nameSimilarity(a, b) {
  const na = normalizeTextName(a);
  const nb = normalizeTextName(b);
  if (!na || !nb) return 0;
  if (na === nb) return 1;
  const maxLen = Math.max(na.length, nb.length);
  const editSim = 1 - levenshtein(na, nb) / maxLen;

  const ta = new Set(na.split(' ').filter((t) => t.length >= 2));
  const tb = new Set(nb.split(' ').filter((t) => t.length >= 2));
  let tokenOverlap = 0;
  if (ta.size > 0 && tb.size > 0) {
    let common = 0;
    for (const t of ta) {
      if (tb.has(t)) common++;
    }
    tokenOverlap = common / Math.max(ta.size, tb.size);
  }
  return Math.max(editSim, tokenOverlap);
}

const MONTHS = {
  jan: 1,
  feb: 2,
  mar: 3,
  apr: 4,
  may: 5,
  jun: 6,
  jul: 7,
  aug: 8,
  sep: 9,
  sept: 9,
  oct: 10,
  nov: 11,
  dec: 12
};

function parseComparableDate(raw = '') {
  const s = String(raw || '').trim();
  if (!s) return null;
  if (/^(?:19|20)\d{2}$/.test(s)) return { year: Number(s), month: null, day: null };

  let m = s.match(/^(\d{1,2})[\/.\-](\d{1,2})[\/.\-](\d{4})$/);
  if (m) return { day: Number(m[1]), month: Number(m[2]), year: Number(m[3]) };

  m = s.match(/^(\d{4})[\/.\-](\d{1,2})[\/.\-](\d{1,2})$/);
  if (m) return { year: Number(m[1]), month: Number(m[2]), day: Number(m[3]) };

  m = s.match(/^(\d{1,2})\s+([A-Za-z]{3,9})[,\s\-]+(\d{4})$/);
  if (m) {
    const mon = MONTHS[m[2].slice(0, 4).toLowerCase()] || MONTHS[m[2].slice(0, 3).toLowerCase()];
    if (mon) return { day: Number(m[1]), month: mon, year: Number(m[3]) };
  }
  return null;
}

function datesMatch(rawA, rawB) {
  const a = parseComparableDate(rawA);
  const b = parseComparableDate(rawB);
  if (!a || !b) return normalizeIdentifier(rawA) === normalizeIdentifier(rawB);
  if (a.year !== b.year) return false;
  if (a.month === null || b.month === null) return true; // Year-of-birth compatible
  return a.month === b.month && a.day === b.day;
}

function getFieldConfidence(fieldObj) {
  if (!fieldObj) return 0;
  const c = Number(fieldObj.confidence);
  if (!Number.isFinite(c)) return 0.8;
  return c > 1 ? c / 100 : c;
}

export function sanitizeMockRecordForAdmin(row) {
  if (!row) return null;
  let extra = {};
  try {
    extra = typeof row.extra_fields === 'string' ? JSON.parse(row.extra_fields) : row.extra_fields || {};
  } catch {
    extra = {};
  }
  return {
    id: row.id,
    recordSource: row.record_source,
    isMock: Boolean(row.is_mock),
    documentCategory: row.document_category,
    documentType: row.document_type,
    documentNumberMasked: row.document_number_masked,
    documentNumberLast4: row.document_number_last4,
    holderName: row.holder_name,
    dateOfBirth: row.date_of_birth,
    issueDate: row.issue_date,
    expiryDate: row.expiry_date,
    extraFields: extra,
    memberGroup: row.member_group,
    notes: row.notes,
    isActive: Boolean(row.is_active),
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

export function createMockRecord(payload, adminUserId = null) {
  const docType = canonicalizeDocType(payload.documentType);
  const normId = normalizeIdentifier(payload.documentNumber);
  if (!normId || normId.length < 3) {
    throw new AppError('Valid document number is required', 400, 'INVALID_DOCUMENT_NUMBER');
  }

  const docHash = hashDocumentNumber(docType, normId);
  const existing = db
    .prepare('SELECT id FROM mock_records WHERE document_type = ? AND document_number_hash = ?')
    .get(docType, docHash);
  if (existing) {
    throw new AppError(`A mock record for ${docType} with this document number already exists`, 409, 'MOCK_RECORD_EXISTS');
  }

  const id = `mock-${crypto.randomUUID()}`;
  const now = new Date().toISOString();
  const masked = maskIdentifier(payload.documentNumber);
  const last4 = normId.slice(-4);

  db.prepare(`
    INSERT INTO mock_records (
      id, record_source, is_mock, document_category, document_type,
      document_number_hash, document_number_masked, document_number_last4,
      holder_name, date_of_birth, issue_date, expiry_date, extra_fields,
      member_group, notes, created_by, is_active, created_at, updated_at
    )
    VALUES (?, 'MOCK_TEAM_DB', 1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
  `).run(
    id,
    payload.documentCategory || 'Identity',
    docType,
    docHash,
    masked,
    last4,
    String(payload.holderName || '').trim(),
    payload.dateOfBirth ? String(payload.dateOfBirth).trim() : null,
    payload.issueDate ? String(payload.issueDate).trim() : null,
    payload.expiryDate ? String(payload.expiryDate).trim() : null,
    JSON.stringify(payload.extraFields || {}),
    payload.memberGroup || 'Team Member',
    payload.notes || '',
    adminUserId,
    now,
    now
  );

  return sanitizeMockRecordForAdmin(db.prepare('SELECT * FROM mock_records WHERE id = ?').get(id));
}

export function updateMockRecord(id, patch = {}) {
  const row = db.prepare('SELECT * FROM mock_records WHERE id = ?').get(id);
  if (!row) {
    throw new AppError('Mock record not found', 404, 'MOCK_RECORD_NOT_FOUND');
  }

  const nextType = patch.documentType ? canonicalizeDocType(patch.documentType) : row.document_type;
  let nextHash = row.document_number_hash;
  let nextMasked = row.document_number_masked;
  let nextLast4 = row.document_number_last4;

  if (patch.documentNumber) {
    const norm = normalizeIdentifier(patch.documentNumber);
    nextHash = hashDocumentNumber(nextType, norm);
    nextMasked = maskIdentifier(patch.documentNumber);
    nextLast4 = norm.slice(-4);
  }

  const now = new Date().toISOString();
  db.prepare(`
    UPDATE mock_records
    SET document_category = ?,
        document_type = ?,
        document_number_hash = ?,
        document_number_masked = ?,
        document_number_last4 = ?,
        holder_name = ?,
        date_of_birth = ?,
        issue_date = ?,
        expiry_date = ?,
        extra_fields = ?,
        member_group = ?,
        notes = ?,
        is_active = ?,
        updated_at = ?
    WHERE id = ?
  `).run(
    patch.documentCategory ?? row.document_category,
    nextType,
    nextHash,
    nextMasked,
    nextLast4,
    patch.holderName !== undefined ? String(patch.holderName).trim() : row.holder_name,
    patch.dateOfBirth !== undefined ? patch.dateOfBirth : row.date_of_birth,
    patch.issueDate !== undefined ? patch.issueDate : row.issue_date,
    patch.expiryDate !== undefined ? patch.expiryDate : row.expiry_date,
    patch.extraFields !== undefined ? JSON.stringify(patch.extraFields) : row.extra_fields,
    patch.memberGroup ?? row.member_group,
    patch.notes !== undefined ? patch.notes : row.notes,
    patch.isActive !== undefined ? (patch.isActive ? 1 : 0) : row.is_active,
    now,
    id
  );

  return sanitizeMockRecordForAdmin(db.prepare('SELECT * FROM mock_records WHERE id = ?').get(id));
}

export function listMockRecords({ category = '', search = '' } = {}) {
  const conditions = [];
  const params = [];
  if (category && category !== 'all') {
    conditions.push('document_category = ?');
    params.push(category);
  }
  if (search) {
    conditions.push('(LOWER(holder_name) LIKE ? OR LOWER(document_type) LIKE ? OR LOWER(document_number_masked) LIKE ?)');
    const q = `%${search.toLowerCase()}%`;
    params.push(q, q, q);
  }
  const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  const rows = db.prepare(`SELECT * FROM mock_records ${where} ORDER BY updated_at DESC`).all(...params);
  return rows.map(sanitizeMockRecordForAdmin);
}

export function deleteMockRecord(id) {
  const existing = db.prepare('SELECT id FROM mock_records WHERE id = ?').get(id);
  if (!existing) {
    throw new AppError('Mock record not found', 404, 'MOCK_RECORD_NOT_FOUND');
  }
  db.prepare('DELETE FROM mock_records WHERE id = ?').run(id);
  return { ok: true, id };
}

/**
 * Check Two: Compares OCR-extracted fields strictly against PRAMAAN internal mock/test team records.
 * Never auto-creates records, never labels missing records fake, and respects low-OCR confidence.
 */
export function matchAgainstMockDatabase({ metadataResult }) {
  const matchedAt = new Date().toISOString();
  const category = metadataResult?.category || 'General';
  const documentType = canonicalizeDocType(metadataResult?.documentType || 'General Document');
  const ocrConfidence = Number(metadataResult?.extractionConfidence ?? 0);
  const fieldsMap = metadataResult?.fieldsMap || {};

  const docNumField =
    fieldsMap.documentNumber ||
    fieldsMap.registrationNumber ||
    fieldsMap.rollNumber ||
    fieldsMap.certificateNumber ||
    fieldsMap.accountNumber ||
    fieldsMap.employeeId ||
    fieldsMap.invoiceNumber ||
    null;

  const holderField =
    fieldsMap.fullName ||
    fieldsMap.studentName ||
    fieldsMap.employeeName ||
    fieldsMap.accountHolderName ||
    fieldsMap.entityName ||
    null;

  const dobField = fieldsMap.dateOfBirth || null;
  const issueField = fieldsMap.issueDate || null;
  const expiryField = fieldsMap.expiryDate || null;

  try {
    // 1. Guard: Insufficient readable OCR data
    if (
      category === 'Unknown' ||
      documentType === 'Unknown Document' ||
      (!docNumField?.value && !holderField?.value) ||
      (ocrConfidence < 45 && !docNumField?.value)
    ) {
      return {
        existenceStatus: 'INSUFFICIENT DATA',
        detailStatus: 'INSUFFICIENT DATA',
        mockRecordId: null,
        recordSource: 'MOCK_TEAM_DB',
        isMockDatabase: true,
        matchedFields: [],
        explanation:
          'OCR could not extract sufficient identifying fields (Document Number / Holder Name) to query the internal mock database safely.',
        disclaimer: MOCK_DB_DISCLAIMER,
        matchedAt
      };
    }

    let matchedRecord = null;
    let matchedBySecondaryPersonKey = false;

    // 2. Primary lookup by Document Type + hashed Document Number
    if (docNumField?.value) {
      const docHash = hashDocumentNumber(documentType, docNumField.value);
      matchedRecord = db
        .prepare('SELECT * FROM mock_records WHERE document_type = ? AND document_number_hash = ? AND is_active = 1')
        .get(documentType, docHash);

      // Broad fallback within category if generic Identity Document classifier fired
      if (!matchedRecord && documentType === 'Identity Document') {
        const candidates = db
          .prepare('SELECT * FROM mock_records WHERE document_category = ? AND is_active = 1')
          .all(category);
        for (const cand of candidates) {
          if (hashDocumentNumber(cand.document_type, docNumField.value) === cand.document_number_hash) {
            matchedRecord = cand;
            break;
          }
        }
      }
    }

    // 3. Cautious secondary lookup ONLY when high-confidence Name + DOB match an existing team record of same type
    //    (surfaces tampered/mismatched document number on an existing team member's document without affecting unrelated people)
    if (!matchedRecord && holderField?.value && dobField?.value) {
      const nameConf = getFieldConfidence(holderField);
      const dobConf = getFieldConfidence(dobField);
      if (nameConf >= 0.72 && dobConf >= 0.72) {
        const typeCandidates = db
          .prepare('SELECT * FROM mock_records WHERE document_type = ? AND is_active = 1')
          .all(documentType);
        for (const cand of typeCandidates) {
          if (cand.date_of_birth && datesMatch(dobField.value, cand.date_of_birth) && nameSimilarity(holderField.value, cand.holder_name) >= 0.9) {
            matchedRecord = cand;
            matchedBySecondaryPersonKey = true;
            break;
          }
        }
      }
    }

    // 4. Record Not Found (never labeled fake!)
    if (!matchedRecord) {
      return {
        existenceStatus: 'RECORD NOT FOUND',
        detailStatus: 'RECORD NOT FOUND',
        mockRecordId: null,
        recordSource: 'MOCK_TEAM_DB',
        isMockDatabase: true,
        matchedFields: [
          ...(docNumField?.value
            ? [
                {
                  field: 'documentNumber',
                  label: docNumField.label || 'Document Number',
                  extractedMasked: maskIdentifier(docNumField.value),
                  recordMasked: 'No matching record',
                  matchStatus: 'NOT_FOUND'
                }
              ]
            : []),
          ...(holderField?.value
            ? [
                {
                  field: 'holderName',
                  label: holderField.label || 'Holder Name',
                  extractedMasked: holderField.value,
                  recordMasked: 'No matching record',
                  matchStatus: 'NOT_FOUND'
                }
              ]
            : [])
        ],
        explanation: `No matching ${documentType} record exists in PRAMAAN's internal mock database. Record absence simply means the individual/document is not part of the test dataset — it does not indicate forgery.`,
        disclaimer: MOCK_DB_DISCLAIMER,
        matchedAt
      };
    }

    // 5. Compare fields cleanly while protecting low-confidence OCR
    const matchedFields = [];
    let hardMismatchCount = 0;
    let uncertainOcrCount = 0;
    let verifiedMatchCount = 0;
    let docNumberMatched = false;
    let nameMatched = false;
    let dobMatched = !matchedRecord.date_of_birth;
    let issueDateMatched = false;
    let expiryDateMatched = false;

    const evaluateDateComparison = ({ fieldKey, label, extractedField, storedValue, isCore = false }) => {
      if (!storedValue) return false;
      if (extractedField?.value) {
        const conf = getFieldConfidence(extractedField);
        if (datesMatch(extractedField.value, storedValue)) {
          verifiedMatchCount++;
          matchedFields.push({
            field: fieldKey,
            label,
            extractedMasked: extractedField.value,
            recordMasked: storedValue,
            matchStatus: 'MATCH',
            note: `${label} matches mock record.`
          });
          return true;
        }
        if (conf < 0.72) {
          uncertainOcrCount++;
          matchedFields.push({
            field: fieldKey,
            label,
            extractedMasked: extractedField.value,
            recordMasked: isCore ? '[Protected until clear OCR]' : storedValue,
            matchStatus: 'UNCERTAIN_OCR',
            note: `Low OCR confidence (${Math.round(conf * 100)}%) on ${label} — not marked as a mismatch.`
          });
          return false;
        }
        hardMismatchCount++;
        matchedFields.push({
          field: fieldKey,
          label,
          extractedMasked: extractedField.value,
          recordMasked: storedValue,
          matchStatus: 'MISMATCH',
          note: `Extracted ${label.toLowerCase()} differs from stored mock record.`
        });
        return false;
      }

      uncertainOcrCount++;
      matchedFields.push({
        field: fieldKey,
        label,
        extractedMasked: 'Not Detected',
        recordMasked: isCore ? '[Present in mock DB]' : storedValue,
        matchStatus: 'NOT_READ',
        note: `${label} not detected in OCR output.`
      });
      return false;
    };

    // A. Document Number comparison (core field)
    if (docNumField?.value) {
      const idConf = getFieldConfidence(docNumField);
      const idExact =
        hashDocumentNumber(matchedRecord.document_type, docNumField.value) === matchedRecord.document_number_hash;

      if (idExact) {
        verifiedMatchCount++;
        docNumberMatched = true;
        matchedFields.push({
          field: 'documentNumber',
          label: 'Document Number',
          extractedMasked: maskIdentifier(docNumField.value),
          recordMasked: matchedRecord.document_number_masked,
          matchStatus: 'MATCH',
          note: 'Matched mock team record identifier hash.'
        });
      } else if (idConf < 0.72) {
        uncertainOcrCount++;
        matchedFields.push({
          field: 'documentNumber',
          label: 'Document Number',
          extractedMasked: maskIdentifier(docNumField.value),
          recordMasked: matchedRecord.document_number_masked,
          matchStatus: 'UNCERTAIN_OCR',
          note: `OCR confidence (${Math.round(idConf * 100)}%) too low to confirm a hard ID mismatch.`
        });
      } else {
        hardMismatchCount++;
        matchedFields.push({
          field: 'documentNumber',
          label: 'Document Number',
          extractedMasked: maskIdentifier(docNumField.value),
          recordMasked: matchedRecord.document_number_masked,
          matchStatus: 'MISMATCH',
          note: 'Extracted document number differs from stored mock record.'
        });
      }
    } else {
      uncertainOcrCount++;
      matchedFields.push({
        field: 'documentNumber',
        label: 'Document Number',
        extractedMasked: 'Not Detected',
        recordMasked: matchedRecord.document_number_masked,
        matchStatus: 'NOT_READ',
        note: 'Document number could not be read by OCR.'
      });
    }

    // B. Holder Name comparison (core field)
    if (holderField?.value) {
      const nameConf = getFieldConfidence(holderField);
      const sim = nameSimilarity(holderField.value, matchedRecord.holder_name);
      if (sim >= 0.82) {
        verifiedMatchCount++;
        nameMatched = true;
        matchedFields.push({
          field: 'holderName',
          label: 'Holder Name',
          extractedMasked: holderField.value,
          recordMasked: matchedRecord.holder_name,
          matchStatus: 'MATCH',
          note: sim === 1 ? 'Exact name match.' : `Matched within fuzzy tolerance (${Math.round(sim * 100)}% similarity).`
        });
      } else if (nameConf < 0.72) {
        uncertainOcrCount++;
        matchedFields.push({
          field: 'holderName',
          label: 'Holder Name',
          extractedMasked: holderField.value,
          recordMasked: '[Protected until clear OCR]',
          matchStatus: 'UNCERTAIN_OCR',
          note: `Low OCR confidence (${Math.round(nameConf * 100)}%) on Name — not marked as a mismatch.`
        });
      } else {
        hardMismatchCount++;
        matchedFields.push({
          field: 'holderName',
          label: 'Holder Name',
          extractedMasked: holderField.value,
          recordMasked: matchedRecord.holder_name,
          matchStatus: 'MISMATCH',
          note: 'Extracted name does not match the name stored on this mock record.'
        });
      }
    } else {
      uncertainOcrCount++;
      matchedFields.push({
        field: 'holderName',
        label: 'Holder Name',
        extractedMasked: 'Not Detected',
        recordMasked: '[Present in mock DB]',
        matchStatus: 'NOT_READ',
        note: 'Name not detected in OCR output.'
      });
    }

    // C. Date of Birth comparison (core field when stored on mock record)
    if (matchedRecord.date_of_birth) {
      dobMatched = evaluateDateComparison({
        fieldKey: 'dateOfBirth',
        label: 'Date of Birth',
        extractedField: dobField,
        storedValue: matchedRecord.date_of_birth,
        isCore: true
      });
    }

    // D. Issue Date & Expiry Date comparisons (verified when stored on mock record)
    if (matchedRecord.issue_date) {
      issueDateMatched = evaluateDateComparison({
        fieldKey: 'issueDate',
        label: 'Issue Date',
        extractedField: issueField,
        storedValue: matchedRecord.issue_date,
        isCore: false
      });
    }
    if (matchedRecord.expiry_date) {
      expiryDateMatched = evaluateDateComparison({
        fieldKey: 'expiryDate',
        label: 'Expiry Date',
        extractedField: expiryField,
        storedValue: matchedRecord.expiry_date,
        isCore: false
      });
    }

    const coreFieldsMatched = Boolean(docNumberMatched && nameMatched && dobMatched);
    const issueOk = !matchedRecord.issue_date || !issueField?.value || issueDateMatched;
    const expiryOk = !matchedRecord.expiry_date || !expiryField?.value || expiryDateMatched;
    const dataValidAndMatched = Boolean(hardMismatchCount === 0 && coreFieldsMatched && issueOk && expiryOk);

    let detailStatus = 'DETAILS MATCH';
    let validationLabel = 'DATA VALID & MATCHED';
    let explanation = '';

    if (hardMismatchCount > 0) {
      detailStatus = 'DETAILS MISMATCH';
      validationLabel = 'DATA MISMATCH';
      explanation = matchedBySecondaryPersonKey
        ? 'A team mock record exists for this Name + Date of Birth, but the extracted Document Number differs from the stored mock record.'
        : `Mock record found for ${matchedRecord.document_type} (${matchedRecord.document_number_masked}), but ${hardMismatchCount} extracted field(s) contradict the stored mock record.`;
    } else if (verifiedMatchCount === 0 || (matchedRecord.holder_name && !holderField?.value && !dobField?.value && ocrConfidence < 65)) {
      detailStatus = 'INSUFFICIENT DATA';
      validationLabel = 'INSUFFICIENT DATA';
      explanation =
        'Mock record exists, but OCR could not clearly read secondary details (such as Name or Date of Birth) cleanly enough to confirm DETAILS MATCH.';
    } else if (dataValidAndMatched) {
      detailStatus = 'DETAILS MATCH';
      validationLabel = 'DATA VALID & MATCHED';
      const matchedLabels = matchedFields.filter((f) => f.matchStatus === 'MATCH').map((f) => f.label);
      explanation = `Data is Valid and Matched against ${matchedRecord.document_type} mock record (${matchedRecord.document_number_masked}). Verified matching fields: ${matchedLabels.join(', ')}.`;
    } else {
      detailStatus = 'DETAILS MATCH';
      validationLabel = 'PARTIAL MATCH (VERIFY)';
      explanation =
        `Mock record found for ${matchedRecord.document_type} (${matchedRecord.document_number_masked}). Readable fields match (${uncertainOcrCount} field(s) could not be read cleanly by OCR).`;
    }

    return {
      existenceStatus: 'RECORD FOUND',
      detailStatus,
      dataValidAndMatched,
      validationLabel,
      coreFieldsMatched,
      mockRecordId: matchedRecord.id,
      memberGroup: matchedRecord.member_group,
      recordSource: 'MOCK_TEAM_DB',
      isMockDatabase: true,
      matchedFields,
      explanation,
      disclaimer: MOCK_DB_DISCLAIMER,
      matchedAt
    };
  } catch (err) {
    console.warn('[Mock Database Check Error]:', err?.message || err);
    return {
      existenceStatus: 'DATABASE CHECK UNAVAILABLE',
      detailStatus: 'DATABASE CHECK UNAVAILABLE',
      mockRecordId: null,
      recordSource: 'MOCK_TEAM_DB',
      isMockDatabase: true,
      matchedFields: [],
      explanation: 'Mock database comparison could not be completed due to a database access error.',
      disclaimer: MOCK_DB_DISCLAIMER,
      matchedAt
    };
  }
}
