/**
 * Check One: Official Document Format Validation Service
 *
 * Evaluates structural compliance, field formatting, ordering/placement, QR/MRZ integrity,
 * and tampering signals across all PRAMAAN document categories using public specifications.
 * IMPORTANT: Format consistency NEVER proves official government authenticity.
 */

const MONTH_MAP = {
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

export const FORMAT_DISCLAIMER =
  'Official format validation checks document structure, field formatting, ordering, QR/MRZ checksums, and visual integrity against public references. Format consistency does NOT prove government authenticity.';

function parseFlexibleDate(raw) {
  if (!raw) return null;
  const s = String(raw).trim();

  // Year only (e.g. YOB 1998)
  if (/^(?:19|20)\d{2}$/.test(s)) {
    return { year: Number(s), month: null, day: null, dateObj: new Date(Date.UTC(Number(s), 0, 1)), yearOnly: true };
  }

  // DD/MM/YYYY or DD-MM-YYYY
  let m = s.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})$/);
  if (m) {
    const day = Number(m[1]);
    const month = Number(m[2]);
    const year = Number(m[3]);
    if (month < 1 || month > 12 || day < 1 || day > 31 || year < 1900 || year > 2100) return { invalid: true, raw: s };
    const d = new Date(Date.UTC(year, month - 1, day));
    if (d.getUTCMonth() !== month - 1 || d.getUTCDate() !== day) return { invalid: true, raw: s };
    return { year, month, day, dateObj: d };
  }

  // YYYY-MM-DD
  m = s.match(/^(\d{4})[\/\-](\d{1,2})[\/\-](\d{1,2})$/);
  if (m) {
    const year = Number(m[1]);
    const month = Number(m[2]);
    const day = Number(m[3]);
    if (month < 1 || month > 12 || day < 1 || day > 31 || year < 1900 || year > 2100) return { invalid: true, raw: s };
    const d = new Date(Date.UTC(year, month - 1, day));
    return { year, month, day, dateObj: d };
  }

  // DD MMM YYYY or MMM YYYY
  m = s.match(/^(\d{1,2})?\s*([A-Za-z]{3,9})[,\s\-]+(\d{4})$/);
  if (m) {
    const mon = MONTH_MAP[m[2].slice(0, 4).toLowerCase()] || MONTH_MAP[m[2].slice(0, 3).toLowerCase()];
    const year = Number(m[3]);
    const day = m[1] ? Number(m[1]) : 1;
    if (!mon || day < 1 || day > 31 || year < 1900 || year > 2100) return { invalid: true, raw: s };
    return { year, month: mon, day, dateObj: new Date(Date.UTC(year, mon - 1, day)) };
  }

  return null;
}

function icaoCheckDigit(str) {
  const weights = [7, 3, 1];
  let sum = 0;
  for (let i = 0; i < str.length; i++) {
    const ch = str[i];
    let val = 0;
    if (ch >= '0' && ch <= '9') val = ch.charCodeAt(0) - 48;
    else if (ch >= 'A' && ch <= 'Z') val = ch.charCodeAt(0) - 55;
    else if (ch === '<') val = 0;
    sum += val * weights[i % 3];
  }
  return String(sum % 10);
}

/**
 * Validates Verhoeff checksum (UIDAI Aadhaar algorithm) cleanly as an advisory check.
 */
function verifyVerhoeff(numStr) {
  if (!/^\d{12}$/.test(numStr)) return false;
  const d = [
    [0, 1, 2, 3, 4, 5, 6, 7, 8, 9],
    [1, 2, 3, 4, 0, 6, 7, 8, 9, 5],
    [2, 3, 4, 0, 1, 7, 8, 9, 5, 6],
    [3, 4, 0, 1, 2, 8, 9, 5, 6, 7],
    [4, 0, 1, 2, 3, 9, 5, 6, 7, 8],
    [5, 9, 8, 7, 6, 0, 4, 3, 2, 1],
    [6, 5, 9, 8, 7, 1, 0, 4, 3, 2],
    [7, 6, 5, 9, 8, 2, 1, 0, 4, 3],
    [8, 7, 6, 5, 9, 3, 2, 1, 0, 4],
    [9, 8, 7, 6, 5, 4, 3, 2, 1, 0]
  ];
  const p = [
    [0, 1, 2, 3, 4, 5, 6, 7, 8, 9],
    [1, 5, 7, 6, 2, 8, 3, 0, 9, 4],
    [5, 8, 0, 3, 7, 9, 6, 1, 4, 2],
    [8, 9, 1, 6, 0, 4, 3, 5, 2, 7],
    [9, 4, 5, 3, 1, 2, 6, 8, 7, 0],
    [4, 2, 8, 6, 5, 7, 3, 9, 0, 1],
    [2, 7, 9, 3, 8, 0, 6, 4, 1, 5],
    [7, 0, 4, 6, 9, 1, 3, 2, 5, 8]
  ];
  let c = 0;
  const rev = numStr.split('').reverse().map(Number);
  for (let i = 0; i < rev.length; i++) {
    c = d[c][p[i % 8][rev[i]]];
  }
  return c === 0;
}

/**
 * Parses and validates ICAO 9303 TD3 2-line 44-char Passport MRZ when present in OCR lines.
 */
function inspectPassportMrz(extractedText, ocrLines = []) {
  const candidates = String(extractedText || '')
    .split(/\r?\n/)
    .map((l) => l.replace(/\s+/g, '').toUpperCase())
    .filter((l) => l.length >= 36 && /^[A-Z0-9<]+$/.test(l));

  if (candidates.length < 2) {
    return { applicable: false, present: false, valid: null, summary: 'No MRZ zone detected in uploaded passport scan/extract.' };
  }

  let l1 = null;
  let l2 = null;
  for (let i = 0; i < candidates.length - 1; i++) {
    if (candidates[i].startsWith('P<') || candidates[i].startsWith('P')) {
      l1 = candidates[i].padEnd(44, '<').slice(0, 44);
      l2 = candidates[i + 1].padEnd(44, '<').slice(0, 44);
      break;
    }
  }
  if (!l1 || !l2) {
    return { applicable: true, present: false, valid: null, summary: 'No standard 2-line TD3 MRZ found.' };
  }

  const passportNo = l2.slice(0, 9);
  const passportCd = l2[9];
  const dobRaw = l2.slice(13, 19);
  const dobCd = l2[19];
  const expiryRaw = l2.slice(21, 27);
  const expiryCd = l2[27];
  const compositeInput = l2.slice(0, 10) + l2.slice(13, 20) + l2.slice(21, 43);
  const compositeCd = l2[43];

  const cdResults = {
    passportNumberValid: icaoCheckDigit(passportNo) === passportCd,
    dobValid: icaoCheckDigit(dobRaw) === dobCd,
    expiryValid: icaoCheckDigit(expiryRaw) === expiryCd,
    compositeValid: icaoCheckDigit(compositeInput) === compositeCd
  };

  const allValid = Object.values(cdResults).every(Boolean);

  // Check bottom placement if OCR lines provide bounding boxes
  let placementOk = true;
  if (Array.isArray(ocrLines) && ocrLines.length > 0) {
    const maxBottom = Math.max(...ocrLines.map((l) => (l.box ? l.box[3] : 0)), 1);
    const mrzLine = ocrLines.find((l) => String(l.text || '').replace(/\s+/g, '').toUpperCase().includes(l2.slice(0, 12)));
    if (mrzLine?.box && mrzLine.box[1] < maxBottom * 0.45) {
      placementOk = false;
    }
  }

  return {
    applicable: true,
    present: true,
    valid: allValid && placementOk,
    passportNumberFromMrz: passportNo.replace(/<+$/, ''),
    placementOk,
    checkDigits: cdResults,
    summary: allValid
      ? 'ICAO 9303 TD3 MRZ structure and all check digits verified.'
      : 'ICAO 9303 MRZ check-digit verification failed — check digits do not match MRZ data.'
  };
}

function getSpecForDocument(category, documentType) {
  const specs = {
    'Aadhaar Card': {
      reference: 'UIDAI Aadhaar Card Public Visual Layout Spec',
      requiredFields: ['fullName', 'dateOfBirth', 'gender', 'documentNumber'],
      optionalFields: ['address', 'issueDate'],
      headerKeywords: ['government of india', 'unique identification', 'uidai', 'aadhaar', 'आधार'],
      idRegex: /^(?:[2-9]\d{3}\s?\d{4}\s?\d{4}|(?:[xX*]{4}\s?){1,2}\d{4})$/,
      idHint: '12 digits starting 2-9 (or DigiLocker masked Aadhaar format XXXX XXXX 1234 / XXXXXXXX1234)',
      supportsQr: true,
      supportsMrz: false
    },
    'PAN Card': {
      reference: 'Income Tax Department of India PAN Card Spec',
      requiredFields: ['fullName', 'documentNumber'],
      optionalFields: ['fathersName', 'dateOfBirth'],
      headerKeywords: ['income tax department', 'permanent account number', 'govt. of india', 'govt of india'],
      idRegex: /^[A-Z]{3}[PCHABGJLFT][A-Z]\d{4}[A-Z]$/,
      idHint: '10 characters (5 letters + 4 digits + 1 letter; 4th char valid entity code)',
      supportsQr: true,
      supportsMrz: false
    },
    Passport: {
      reference: 'ICAO 9303 TD3 Machine Readable Passport Spec',
      requiredFields: ['fullName', 'documentNumber', 'dateOfBirth', 'expiryDate'],
      optionalFields: ['gender', 'issueDate', 'address'],
      headerKeywords: ['passport', 'republic of india', 'nationality', 'place of birth'],
      idRegex: /^[A-Z][0-9]{7}$/,
      idHint: '1 uppercase letter followed by 7 digits (Indian passport format)',
      supportsQr: false,
      supportsMrz: true
    },
    'Voter ID': {
      reference: 'Election Commission of India EPIC Card Format',
      requiredFields: ['fullName', 'documentNumber'],
      optionalFields: ['fathersName', 'dateOfBirth', 'gender', 'address'],
      headerKeywords: ['election commission', 'elector', 'epic', 'voter'],
      idRegex: /^[A-Z]{3}\d{7}$/,
      idHint: '3 letters followed by 7 digits (EPIC format)',
      supportsQr: true,
      supportsMrz: false
    },
    'Driving Licence': {
      reference: 'MoRTH / Sarathi / DigiLocker Driving Licence Spec',
      requiredFields: ['fullName', 'documentNumber', 'dateOfBirth', 'expiryDate'],
      optionalFields: ['fathersName', 'issueDate', 'address'],
      headerKeywords: ['driving licen', 'transport', 'motor vehicle', 'sarathi', 'valid till', 'cov', 'digilocker'],
      idRegex: /^[A-Z]{2}[- ]?\d{2}[- ]?(?:19|20)\d{2}[- ]?\d{7}$/,
      idHint: 'State RTO code + YYYY + 7 digits (e.g. GJ01 20201234567 or MH12-2019-0012345)',
      supportsQr: true,
      supportsMrz: false
    },
    '10th Marksheet': {
      reference: 'Secondary Board (10th / SSC) Marks Statement Spec',
      requiredFields: ['studentName', 'institutionName', 'rollNumber', 'marksGrades'],
      optionalFields: ['courseDegree', 'registrationNumber', 'subjects', 'passingYear'],
      headerKeywords: ['mark', 'statement', 'board', 'secondary', 'roll'],
      supportsQr: true,
      supportsMrz: false
    },
    '12th Marksheet': {
      reference: 'Higher Secondary (12th / HSC) Marks Statement Spec',
      requiredFields: ['studentName', 'institutionName', 'rollNumber', 'marksGrades'],
      optionalFields: ['courseDegree', 'registrationNumber', 'subjects', 'passingYear'],
      headerKeywords: ['mark', 'statement', 'board', 'senior secondary', 'higher secondary', 'roll'],
      supportsQr: true,
      supportsMrz: false
    },
    'University Marksheet': {
      reference: 'University / College Academic Marks Statement Spec',
      requiredFields: ['studentName', 'institutionName', 'rollNumber', 'marksGrades'],
      optionalFields: ['courseDegree', 'registrationNumber', 'subjects', 'passingYear'],
      headerKeywords: ['mark', 'statement', 'university', 'semester', 'roll'],
      supportsQr: true,
      supportsMrz: false
    },
    '10th Marksheet': {
      reference: 'Secondary Board (10th / SSC) Marks Statement Spec',
      requiredFields: ['studentName', 'institutionName', 'rollNumber', 'marksGrades'],
      optionalFields: ['courseDegree', 'registrationNumber', 'subjects', 'passingYear'],
      headerKeywords: ['mark', 'statement', 'board', 'secondary', 'roll'],
      supportsQr: true,
      supportsMrz: false
    },
    '12th Marksheet': {
      reference: 'Higher Secondary (12th / HSC) Marks Statement Spec',
      requiredFields: ['studentName', 'institutionName', 'rollNumber', 'marksGrades'],
      optionalFields: ['courseDegree', 'registrationNumber', 'subjects', 'passingYear'],
      headerKeywords: ['mark', 'statement', 'board', 'senior secondary', 'higher secondary', 'roll'],
      supportsQr: true,
      supportsMrz: false
    },
    'University Marksheet': {
      reference: 'University / College Academic Marks Statement Spec',
      requiredFields: ['studentName', 'institutionName', 'rollNumber', 'marksGrades'],
      optionalFields: ['courseDegree', 'registrationNumber', 'subjects', 'passingYear'],
      headerKeywords: ['mark', 'statement', 'university', 'semester', 'roll'],
      supportsQr: true,
      supportsMrz: false
    },
    'Mark Sheet': {
      reference: 'Academic Marks Statement Structure Reference',
      requiredFields: ['studentName', 'institutionName', 'rollNumber', 'marksGrades'],
      optionalFields: ['courseDegree', 'registrationNumber', 'subjects', 'passingYear'],
      headerKeywords: ['mark', 'statement', 'university', 'board', 'examination', 'roll'],
      supportsQr: true,
      supportsMrz: false
    },
    'Degree Certificate': {
      reference: 'University / Board Degree Certificate Format Reference',
      requiredFields: ['studentName', 'institutionName', 'courseDegree', 'passingYear'],
      optionalFields: ['rollNumber', 'registrationNumber', 'marksGrades'],
      headerKeywords: ['degree', 'certificate', 'university', 'conferred', 'bachelor', 'master'],
      supportsQr: true,
      supportsMrz: false
    },
    Diploma: {
      reference: 'Technical Board / Polytechnic Diploma Certificate Spec',
      requiredFields: ['studentName', 'institutionName', 'courseDegree'],
      optionalFields: ['rollNumber', 'registrationNumber', 'passingYear'],
      headerKeywords: ['diploma', 'institute', 'technical', 'board'],
      supportsQr: true,
      supportsMrz: false
    },
    'College ID': {
      reference: 'Educational Institution Student ID Card Spec',
      requiredFields: ['studentName', 'institutionName'],
      optionalFields: ['rollNumber', 'registrationNumber', 'courseDegree'],
      headerKeywords: ['college', 'university', 'institute', 'student', 'id'],
      supportsQr: true,
      supportsMrz: false
    },
    'Other Certificate': {
      reference: 'Academic / School Leaving / Bonafide Certificate Spec',
      requiredFields: ['studentName', 'institutionName'],
      optionalFields: ['rollNumber', 'registrationNumber', 'passingYear'],
      headerKeywords: ['certificate', 'school', 'college', 'principal', 'institution'],
      supportsQr: false,
      supportsMrz: false
    },
    Transcript: {
      reference: 'Academic Official Transcript Format Reference',
      requiredFields: ['studentName', 'institutionName', 'courseDegree', 'marksGrades'],
      optionalFields: ['rollNumber', 'registrationNumber', 'passingYear'],
      headerKeywords: ['transcript', 'semester', 'university', 'credit'],
      supportsQr: true,
      supportsMrz: false
    },
    'School Certificate': {
      reference: 'School Leaving / Bonafide Certificate Reference',
      requiredFields: ['studentName', 'institutionName'],
      optionalFields: ['rollNumber', 'registrationNumber', 'passingYear'],
      headerKeywords: ['school', 'certificate', 'principal'],
      supportsQr: false,
      supportsMrz: false
    },
    'Bank Statement': {
      reference: 'RBI / Banking Account Statement Layout Spec',
      requiredFields: ['accountHolderName', 'bankName', 'accountNumber', 'closingBalance'],
      optionalFields: ['statementPeriod', 'openingBalance'],
      headerKeywords: ['bank', 'statement', 'account', 'balance'],
      supportsQr: false,
      supportsMrz: false
    },
    'Salary Slip': {
      reference: 'Standard Payroll Salary Slip Format Spec',
      requiredFields: ['employeeName', 'companyName', 'payPeriod', 'netSalary'],
      optionalFields: ['employeeId', 'designation', 'basicSalary', 'grossSalary'],
      headerKeywords: ['salary', 'pay', 'earnings', 'deductions'],
      supportsQr: false,
      supportsMrz: false
    },
    'Tax Document': {
      reference: 'Income Tax Department ITR / Form 16 / Challan Spec',
      requiredFields: ['fullName', 'documentNumber'],
      optionalFields: ['assessmentYear', 'totalIncome', 'taxAmount'],
      headerKeywords: ['income tax', 'assessment year', 'form 16', 'itr', 'acknowledgement', 'pan'],
      supportsQr: true,
      supportsMrz: false
    },
    'Invoice / Receipt': {
      reference: 'Commercial Tax Invoice / Payment Receipt Format Spec',
      requiredFields: ['invoiceNumber', 'sellerName', 'invoiceDate', 'totalAmount'],
      optionalFields: ['buyerName', 'dueDate', 'taxAmount'],
      headerKeywords: ['invoice', 'receipt', 'total', 'seller', 'bill'],
      supportsQr: true,
      supportsMrz: false
    },
    'GST Registration Certificate': {
      reference: 'GST REG-06 Public Certificate Spec',
      requiredFields: ['entityName', 'registrationNumber', 'issueDate'],
      optionalFields: ['registeredAddress', 'businessType', 'issuingAuthority'],
      headerKeywords: ['gst', 'goods and services tax', 'registration certificate'],
      idRegex: /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/,
      idHint: '15-character GSTIN (2 state digits + 10 PAN chars + entity + Z + checksum)',
      supportsQr: true,
      supportsMrz: false
    },
    'Udyam Registration Certificate': {
      reference: 'MSME Udyam Registration Certificate Format',
      requiredFields: ['entityName', 'registrationNumber'],
      optionalFields: ['businessType', 'issueDate', 'registeredAddress'],
      headerKeywords: ['udyam', 'msme', 'micro', 'enterprise'],
      idRegex: /^UDYAM-[A-Z]{2}-\d{2}-\d{7}$/i,
      idHint: 'UDYAM-XX-00-0000000 format',
      supportsQr: true,
      supportsMrz: false
    },
    'Company Registration Certificate': {
      reference: 'MCA Certificate of Incorporation Public Format',
      requiredFields: ['entityName', 'registrationNumber', 'issueDate'],
      optionalFields: ['issuingAuthority', 'registeredAddress', 'businessType'],
      headerKeywords: ['incorporation', 'company', 'registrar', 'corporate identity'],
      supportsQr: false,
      supportsMrz: false
    },
    'Business Licence': {
      reference: 'Municipal / Trade Business Licence Format Reference',
      requiredFields: ['entityName', 'registrationNumber', 'issueDate'],
      optionalFields: ['issuingAuthority', 'expiryDate', 'registeredAddress'],
      headerKeywords: ['licen', 'business', 'trade', 'authority'],
      supportsQr: true,
      supportsMrz: false
    },
    Affidavit: {
      reference: 'Sworn Affidavit Public Document Format',
      requiredFields: ['documentTitle', 'documentDate'],
      optionalFields: ['partiesInvolved', 'referenceNumber'],
      headerKeywords: ['affidavit', 'affirm', 'deponent', 'notary'],
      supportsQr: false,
      supportsMrz: false
    },
    'Legal Notice': {
      reference: 'Formal Legal Notice Structure',
      requiredFields: ['documentTitle', 'partiesInvolved', 'documentDate'],
      optionalFields: ['referenceNumber'],
      headerKeywords: ['legal notice', 'advocate', 'notice'],
      supportsQr: false,
      supportsMrz: false
    },
    'Legal Certificate': {
      reference: 'Court / Sub-Registrar Legal Certificate Format',
      requiredFields: ['documentTitle', 'documentDate'],
      optionalFields: ['partiesInvolved', 'referenceNumber'],
      headerKeywords: ['certificate', 'court', 'magistrate', 'registrar'],
      supportsQr: false,
      supportsMrz: false
    },
    Agreement: {
      reference: 'Standard Agreement Document Format',
      requiredFields: ['documentTitle', 'partiesInvolved', 'effectiveDate'],
      optionalFields: ['referenceNumber', 'documentDate', 'expiryDate'],
      headerKeywords: ['agreement', 'parties', 'between'],
      supportsQr: false,
      supportsMrz: false
    },
    Contract: {
      reference: 'Standard Legal Contract Format',
      requiredFields: ['documentTitle', 'partiesInvolved', 'effectiveDate'],
      optionalFields: ['referenceNumber', 'documentDate', 'expiryDate'],
      headerKeywords: ['contract', 'parties', 'between'],
      supportsQr: false,
      supportsMrz: false
    },
    'Legal Contract / Agreement': {
      reference: 'Standard Agreement / Legal Contract Format',
      requiredFields: ['documentTitle', 'partiesInvolved', 'effectiveDate'],
      optionalFields: ['referenceNumber', 'documentDate', 'expiryDate'],
      headerKeywords: ['agreement', 'contract', 'parties', 'between'],
      supportsQr: false,
      supportsMrz: false
    },
    'Birth Certificate': {
      reference: 'CRS / Municipal Birth Certificate Public Format',
      requiredFields: ['fullName', 'documentNumber', 'issueDate'],
      optionalFields: ['dateOfBirth', 'fathersName', 'issuingAuthority', 'address'],
      headerKeywords: ['birth', 'certificate', 'registrar', 'municipal'],
      supportsQr: true,
      supportsMrz: false
    },
    'Caste Certificate': {
      reference: 'State Revenue / Tehsildar Caste Certificate Format',
      requiredFields: ['fullName', 'documentNumber', 'issuingAuthority', 'issueDate'],
      optionalFields: ['fathersName', 'address'],
      headerKeywords: ['caste', 'community', 'certificate', 'tehsildar'],
      supportsQr: true,
      supportsMrz: false
    },
    'Domicile Certificate': {
      reference: 'State Domicile / Residence Certificate Format',
      requiredFields: ['fullName', 'documentNumber', 'issuingAuthority', 'issueDate'],
      optionalFields: ['fathersName', 'address'],
      headerKeywords: ['domicile', 'resident', 'certificate'],
      supportsQr: true,
      supportsMrz: false
    },
    'Income Certificate': {
      reference: 'Revenue Authority Income Certificate Format',
      requiredFields: ['fullName', 'documentNumber', 'issuingAuthority', 'issueDate'],
      optionalFields: ['fathersName', 'expiryDate', 'address'],
      headerKeywords: ['income certificate', 'annual income', 'tehsildar'],
      supportsQr: true,
      supportsMrz: false
    },
    'Residence Certificate': {
      reference: 'Official Residence Certificate Format',
      requiredFields: ['fullName', 'documentNumber', 'issuingAuthority', 'issueDate'],
      optionalFields: ['fathersName', 'address'],
      headerKeywords: ['residence certificate', 'residing', 'certificate'],
      supportsQr: true,
      supportsMrz: false
    },
    'Ration Card': {
      reference: 'State Food & Civil Supplies NFSA Ration Card Spec',
      requiredFields: ['fullName', 'documentNumber'],
      optionalFields: ['cardType', 'issuingAuthority', 'address'],
      headerKeywords: ['ration card', 'food', 'civil supplies', 'राशन कार्ड'],
      supportsQr: true,
      supportsMrz: false
    },
    'Vehicle RC': {
      reference: 'MoRTH Form 23 / 23A Vehicle Registration Certificate Spec',
      requiredFields: ['fullName', 'documentNumber', 'issueDate'],
      optionalFields: ['chassisNumber', 'engineNumber', 'issuingAuthority', 'expiryDate'],
      headerKeywords: ['registration', 'vehicle', 'chassis', 'engine', 'registering authority'],
      idRegex: /^[A-Z]{2}[- ]?\d{1,2}[- ]?[A-Z]{1,3}[- ]?\d{4}$/,
      idHint: 'Indian RTO registration mark (e.g. GJ01AB1234)',
      supportsQr: true,
      supportsMrz: false
    },
    'Motor Insurance Policy': {
      reference: 'Motor Insurance Policy Schedule Format',
      requiredFields: ['fullName', 'documentNumber', 'issueDate', 'expiryDate'],
      optionalFields: ['issuingAuthority'],
      headerKeywords: ['insurance', 'policy', 'motor', 'vehicle'],
      supportsQr: true,
      supportsMrz: false
    },
    'PUC Certificate': {
      reference: 'Vahan PUC (Pollution Under Control) Certificate Spec',
      requiredFields: ['documentNumber', 'issueDate', 'expiryDate'],
      optionalFields: ['fullName', 'issuingAuthority'],
      headerKeywords: ['pollution under control', 'puc', 'emission'],
      idRegex: /^[A-Z]{2}[- ]?\d{1,2}[- ]?[A-Z]{1,3}[- ]?\d{4}$/,
      supportsQr: true,
      supportsMrz: false
    },
    'Vehicle Fitness Certificate': {
      reference: 'MoRTH Form 38 Vehicle Fitness Certificate Spec',
      requiredFields: ['documentNumber', 'issueDate', 'expiryDate'],
      optionalFields: ['fullName', 'issuingAuthority'],
      headerKeywords: ['fitness', 'vehicle', 'rto'],
      supportsQr: true,
      supportsMrz: false
    },
    'Transport Permit': {
      reference: 'State Transport Authority Vehicle Permit Spec',
      requiredFields: ['documentNumber', 'issueDate', 'expiryDate'],
      optionalFields: ['fullName', 'issuingAuthority'],
      headerKeywords: ['permit', 'transport', 'vehicle', 'rto'],
      supportsQr: true,
      supportsMrz: false
    },
    'Other Vehicle Document': {
      reference: 'RTO / Motor Vehicle Supporting Document Spec',
      requiredFields: ['documentNumber'],
      optionalFields: ['fullName', 'issuingAuthority', 'issueDate', 'expiryDate'],
      headerKeywords: ['vehicle', 'rto', 'registration', 'chassis'],
      supportsQr: false,
      supportsMrz: false
    },
    'Vehicle Permit / Fitness Certificate': {
      reference: 'RTO Permit / Form 38 Fitness Certificate Reference',
      requiredFields: ['documentNumber', 'issueDate', 'expiryDate'],
      optionalFields: ['fullName', 'issuingAuthority'],
      headerKeywords: ['permit', 'fitness', 'rto', 'vehicle'],
      supportsQr: true,
      supportsMrz: false
    },
    'Resume / CV': {
      reference: 'Standard Professional Resume / CV Structure',
      requiredFields: ['fullName', 'email'],
      optionalFields: ['phoneNumber', 'skills', 'qualifications', 'experience', 'address'],
      headerKeywords: ['experience', 'education', 'skills', 'resume', 'curriculum vitae', 'summary'],
      supportsQr: false,
      supportsMrz: false
    },
    'Experience Letter': {
      reference: 'Employer Experience / Relieving Letter Structure',
      requiredFields: ['fullName', 'organizationName', 'designation'],
      optionalFields: ['joiningDate', 'issueDate', 'experience', 'documentNumber', 'issuingAuthority'],
      headerKeywords: ['experience', 'relieving', 'certify', 'designation', 'worked', 'employed'],
      supportsQr: false,
      supportsMrz: false
    },
    'Application Form': {
      reference: 'Standard Registration / Application Form Structure',
      requiredFields: ['fullName'],
      optionalFields: ['documentNumber', 'dateOfBirth', 'email', 'phoneNumber', 'address', 'appliedFor', 'issueDate'],
      headerKeywords: ['application', 'form', 'applicant', 'declaration'],
      supportsQr: false,
      supportsMrz: false
    }
  };

  if (specs[documentType]) return specs[documentType];

  if (category === 'Identity') {
    return {
      reference: 'General Identity Document Structure',
      requiredFields: ['fullName', 'documentNumber'],
      optionalFields: ['dateOfBirth', 'gender', 'address', 'issueDate', 'expiryDate'],
      headerKeywords: ['identity', 'card', 'authority', 'government'],
      supportsQr: true,
      supportsMrz: false
    };
  }

  return {
    reference: `${category || 'General'} Public Document Structure`,
    requiredFields: [],
    optionalFields: [],
    headerKeywords: [],
    supportsQr: false,
    supportsMrz: false
  };
}

function checkNumericCurrencySanity(fieldsMap, invalidFormatFields, layoutIssues) {
  const toNum = (val) => {
    if (!val) return null;
    const cleaned = String(val).replace(/[^\d.]/g, '');
    const n = Number(cleaned);
    return Number.isFinite(n) ? n : null;
  };

  const basic = toNum(fieldsMap.basicSalary?.value);
  const gross = toNum(fieldsMap.grossSalary?.value);
  const net = toNum(fieldsMap.netSalary?.value);
  if (gross !== null && net !== null && net > gross * 1.01) {
    layoutIssues.push(`Net Salary (${fieldsMap.netSalary.value}) exceeds Gross Salary (${fieldsMap.grossSalary.value}).`);
  }
  if (basic !== null && gross !== null && basic > gross * 1.01) {
    layoutIssues.push(`Basic Salary (${fieldsMap.basicSalary.value}) exceeds Gross Salary (${fieldsMap.grossSalary.value}).`);
  }

  const pct = toNum(fieldsMap.marksGrades?.value || fieldsMap.percentage?.value);
  const rawPctStr = String(fieldsMap.marksGrades?.value || fieldsMap.percentage?.value || '');
  if (pct !== null && rawPctStr.includes('%') && (pct < 0 || pct > 100)) {
    invalidFormatFields.push({
      field: 'marksGrades',
      label: 'Marks / Percentage',
      value: rawPctStr,
      reason: 'Percentage falls outside valid 0-100% range.'
    });
  }
}

/**
 * Validates extracted document structure, field order, formatting rules, QR/MRZ data,
 * and visual tampering cues against official public specifications.
 */
export function runOfficialFormatValidation({
  extractedText = '',
  metadataResult,
  ocrLines = [],
  ocrResult = {}
}) {
  const category = metadataResult?.category || 'General';
  const documentType = metadataResult?.documentType || 'General Document';
  const fields = Array.isArray(metadataResult?.fields) ? metadataResult.fields : [];
  const fieldsMap = metadataResult?.fieldsMap || {};
  const ocrConfidence = Number(metadataResult?.extractionConfidence ?? ocrResult?.ocrConfidence ?? 0);
  const forensics = ocrResult?.forensics || {};
  const textLower = String(extractedText || '').toLowerCase();

  if (category === 'Unknown' || documentType === 'Unknown Document' || !extractedText.trim()) {
    return {
      status: 'UNKNOWN DOCUMENT',
      formatRiskLevel: 'high',
      confidenceScore: Math.max(15, Math.min(45, ocrConfidence || 20)),
      documentCategory: category,
      documentType,
      specificationReference: 'Unrecognized / Insufficient Readable Content',
      missingFields: [],
      invalidFormatFields: [],
      layoutIssues: [
        'Unable to map extracted content to a recognized official document format due to unreadable or unsupported structure.'
      ],
      qrMrzValidation: {
        qr: forensics.qr || { detected: false, decoded: false, format: 'NONE' },
        mrz: { applicable: false, present: false, valid: null }
      },
      tamperingIndicators: forensics.tampering || { riskLevel: 'low', score: 95, signals: [] },
      summary: 'Document type could not be reliably identified for official format validation.',
      disclaimer: FORMAT_DISCLAIMER,
      validatedAt: new Date().toISOString()
    };
  }

  const spec = getSpecForDocument(category, documentType);
  const missingFields = [];
  const invalidFormatFields = [];
  const layoutIssues = [];
  const checkNotes = [];
  let score = 95;

  // 1. Check required fields presence (recognizing front-only Aadhaar nuance without false rejection unless key identity is missing)
  for (const reqKey of spec.requiredFields) {
    const f = fieldsMap[reqKey];
    if (!f || !f.value) {
      missingFields.push({
        key: reqKey,
        label: f?.label || reqKey.replace(/([A-Z])/g, ' $1').replace(/^./, (c) => c.toUpperCase())
      });
    }
  }
  if (missingFields.length > 0) {
    score -= Math.min(36, missingFields.length * 14);
  }

  // 2. Document number regex / official format checks
  const idField = fieldsMap.documentNumber || fieldsMap.registrationNumber || fieldsMap.invoiceNumber;
  if (idField?.value && spec.idRegex) {
    const cleanId = String(idField.value).trim();
    const isPanMaskedOk = false;
    if (!isPanMaskedOk && !spec.idRegex.test(cleanId)) {
      invalidFormatFields.push({
        field: idField.label || 'Document Number',
        value: documentType === 'Aadhaar Card' ? '[MASKED]' : cleanId,
        reason: `Does not match expected ${documentType} pattern: ${spec.idHint || 'official syntax'}.`
      });
      score -= 26;
    } else if (documentType === 'Aadhaar Card') {
      const digitsOnly = cleanId.replace(/\s+/g, '');
      const isMasked = /^[xX*]{4,8}\d{4}$/.test(digitsOnly);
      if (isMasked) {
        checkNotes.push('Masked DigiLocker Aadhaar format matched.');
      } else {
        const verhoeffOk = verifyVerhoeff(digitsOnly);
        checkNotes.push(
          verhoeffOk
            ? '12-digit Aadhaar format & Verhoeff check passed.'
            : '12-digit Aadhaar structure matched (UIDAI Verhoeff checksum advisory: synthetic/test ID pattern).'
        );
      }
    }
  }

  // 3. Date format & timeline consistency checks
  const today = new Date();
  const parsedDates = {};
  for (const dateKey of ['dateOfBirth', 'issueDate', 'expiryDate', 'documentDate', 'effectiveDate', 'invoiceDate', 'dueDate', 'joiningDate']) {
    const f = fieldsMap[dateKey];
    if (!f?.value) continue;
    const parsed = parseFlexibleDate(f.value);
    if (parsed?.invalid) {
      invalidFormatFields.push({
        field: f.label || dateKey,
        value: f.value,
        reason: 'Invalid calendar date value or non-standard date format.'
      });
      score -= 18;
    } else if (parsed) {
      parsedDates[dateKey] = parsed;
    }
  }

  if (parsedDates.dateOfBirth?.dateObj && parsedDates.dateOfBirth.dateObj > today) {
    invalidFormatFields.push({
      field: 'Date of Birth',
      value: fieldsMap.dateOfBirth.value,
      reason: 'Date of Birth is in the future.'
    });
    score -= 25;
  }
  if (parsedDates.dateOfBirth?.dateObj && parsedDates.issueDate?.dateObj && parsedDates.issueDate.dateObj < parsedDates.dateOfBirth.dateObj) {
    layoutIssues.push('Issue Date precedes the holder Date of Birth.');
    score -= 22;
  }
  if (parsedDates.joiningDate?.dateObj && parsedDates.issueDate?.dateObj && parsedDates.issueDate.dateObj < parsedDates.joiningDate.dateObj) {
    layoutIssues.push('Relieving / Issue Date is earlier than Joining Date.');
    score -= 22;
  }
  if (parsedDates.issueDate?.dateObj && parsedDates.expiryDate?.dateObj && parsedDates.expiryDate.dateObj < parsedDates.issueDate.dateObj) {
    layoutIssues.push('Expiry Date is earlier than Issue Date.');
    score -= 25;
  }
  if (parsedDates.effectiveDate?.dateObj && parsedDates.expiryDate?.dateObj && parsedDates.expiryDate.dateObj < parsedDates.effectiveDate.dateObj) {
    layoutIssues.push('Expiry/Termination Date is earlier than Effective Date.');
    score -= 22;
  }
  if (parsedDates.expiryDate?.dateObj && parsedDates.expiryDate.dateObj < today) {
    layoutIssues.push(`Document validity expired on ${fieldsMap.expiryDate.value}.`);
    score -= 18;
  }

  // 3B. Contact & PIN Code syntax validation
  if (fieldsMap.email?.value && !/^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/.test(String(fieldsMap.email.value).trim())) {
    invalidFormatFields.push({
      field: 'Email Address',
      value: fieldsMap.email.value,
      reason: 'Email address syntax appears malformed.'
    });
    score -= 12;
  }
  if (fieldsMap.phoneNumber?.value) {
    const digits = String(fieldsMap.phoneNumber.value).replace(/\D/g, '');
    if (digits.length < 10 || digits.length > 15) {
      invalidFormatFields.push({
        field: 'Phone Number',
        value: fieldsMap.phoneNumber.value,
        reason: 'Phone number should contain 10 to 15 digits.'
      });
      score -= 10;
    }
  }
  if (fieldsMap.pinCode?.value && !/^[1-9]\d{5}$/.test(String(fieldsMap.pinCode.value).trim())) {
    invalidFormatFields.push({
      field: 'PIN Code',
      value: fieldsMap.pinCode.value,
      reason: 'Indian postal PIN code must be 6 digits not starting with 0.'
    });
    score -= 10;
  }

  // 4. Financial / Educational numeric consistency
  checkNumericCurrencySanity(fieldsMap, invalidFormatFields, layoutIssues);

  // 5. Header / Authority keyword + Field Ordering Check (via OCR Y-coordinates)
  if (spec.headerKeywords.length > 0 && !spec.headerKeywords.some((kw) => textLower.includes(kw))) {
    layoutIssues.push(`Expected official header or authority keywords for ${documentType} were not detected.`);
    score -= 16;
  }

  const isDigiLockerFormat = /\b(?:digilocker|verified by digilocker|powered by digilocker|digitally signed|pan verification record|meripehchaan|national academic depository)\b/i.test(
    extractedText
  );
  if (!isDigiLockerFormat && Array.isArray(ocrLines) && ocrLines.length >= 3 && (documentType === 'Aadhaar Card' || documentType === 'PAN Card')) {
    const idDigitsRe = documentType === 'Aadhaar Card' ? /\b\d{4}\s?\d{4}\s?\d{4}\b/ : /\b[A-Z]{5}\d{4}[A-Z]\b/;
    const headerIdx = ocrLines.findIndex((l) => spec.headerKeywords.some((kw) => String(l.text || '').toLowerCase().includes(kw)));
    const idIdx = ocrLines.findIndex((l) => idDigitsRe.test(String(l.text || '')));
    if (headerIdx !== -1 && idIdx !== -1 && idIdx < headerIdx) {
      layoutIssues.push('Document identifier appears positioned above the issuing authority header.');
      score -= 15;
    }
  }

  // 6. Placeholder / Suspicious text markers
  if (/\b(forged|fake|tamper|lorem ipsum|sample template|dummy specimen)\b/i.test(extractedText)) {
    layoutIssues.push('Suspicious placeholder or tampering wording found inside document text.');
    score -= 35;
  }

  // 7. QR Code & Passport MRZ Verification
  const mrzCheck = documentType === 'Passport'
    ? inspectPassportMrz(extractedText, ocrLines)
    : { applicable: false, present: false, valid: null };

  if (mrzCheck.present && mrzCheck.valid === false) {
    invalidFormatFields.push({
      field: 'Passport MRZ',
      value: '2-Line TD3 MRZ',
      reason: mrzCheck.summary
    });
    score -= 30;
  }

  const qrData = forensics.qr || { detected: false, decoded: false, format: 'NONE', parsedFields: {} };
  if (qrData.decoded && qrData.format === 'AADHAAR_XML_QR' && qrData.parsedFields) {
    const qrName = String(qrData.parsedFields.name || '').trim().toLowerCase();
    const ocrName = String(fieldsMap.fullName?.value || '').trim().toLowerCase();
    if (qrName && ocrName && qrName !== ocrName && !ocrName.includes(qrName) && !qrName.includes(ocrName)) {
      layoutIssues.push('Decoded Aadhaar QR XML name differs from visually printed holder name.');
      score -= 32;
    } else if (qrName) {
      checkNotes.push('Aadhaar QR XML payload cross-checked consistently with printed details.');
    }
  }

  // 8. Visual Tampering Signals from OpenCV / PDF Metadata
  const tampering = forensics.tampering || { riskLevel: 'low', score: 95, signals: [] };
  if (tampering.riskLevel === 'high') {
    score -= 32;
  } else if (tampering.riskLevel === 'medium') {
    score -= 15;
  }

  // 9. Low-confidence OCR check
  const lowConfFields = fields.filter((f) => f.value && f.status === 'low_confidence');
  if (lowConfFields.length > 0) {
    score -= Math.min(18, lowConfFields.length * 6);
  }

  score = Math.max(10, Math.min(99, Math.round(score)));

  // Determine exact required Format Validation Status
  let status = 'FORMAT CONSISTENT';
  const hasTamperText = /\b(forged|fake|tamper)\b/i.test(extractedText);
  const hasQrMismatch = layoutIssues.some((msg) => msg.includes('QR XML'));

  if (tampering.riskLevel === 'high' || hasTamperText || hasQrMismatch) {
    status = 'SUSPICIOUS';
  } else if (invalidFormatFields.length > 0 || (mrzCheck.present && mrzCheck.valid === false)) {
    status = 'FORMAT MISMATCH';
  } else if (missingFields.length >= 2 || (missingFields.length === 1 && fields.filter((f) => f.value).length <= 1)) {
    status = 'INCOMPLETE';
  } else if (
    missingFields.length === 1 ||
    layoutIssues.length > 0 ||
    tampering.riskLevel === 'medium' ||
    lowConfFields.length > 0 ||
    ocrConfidence < 65 ||
    metadataResult?.classificationStatus === 'MANUAL REVIEW REQUIRED'
  ) {
    status = 'MANUAL REVIEW REQUIRED';
  } else {
    status = 'FORMAT CONSISTENT';
  }

  // Overall compliance & format risk level: low score -> high risk, high score -> low risk
  const formatRiskLevel =
    status === 'SUSPICIOUS' || status === 'FORMAT MISMATCH' || missingFields.length >= 2 || score < 60
      ? 'high'
      : status === 'INCOMPLETE' || status === 'MANUAL REVIEW REQUIRED' || tampering.riskLevel === 'medium' || missingFields.length >= 1 || score < 80
      ? 'medium'
      : 'low';

  const summaryParts = [];
  if (status === 'FORMAT CONSISTENT') {
    summaryParts.push(`Document matches the expected ${documentType} structural format (${score}% format consistency).`);
  } else if (status === 'FORMAT MISMATCH') {
    summaryParts.push(`${invalidFormatFields.length} format mismatch issue(s) found against ${documentType} specifications.`);
  } else if (status === 'SUSPICIOUS') {
    summaryParts.push('Visual tampering cues or inconsistent embedded QR/text data detected — officer inspection required.');
  } else if (status === 'INCOMPLETE') {
    summaryParts.push(`${missingFields.length} required ${documentType} field(s) could not be detected.`);
  } else {
    summaryParts.push(`Manual review recommended for ${documentType} layout, validity dates, or OCR clarity.`);
  }
  if (checkNotes.length > 0) summaryParts.push(checkNotes.join(' '));

  // Build per-field validation & calibrated confidence map
  const invalidLabels = new Set(invalidFormatFields.map((x) => String(x.field || '').toLowerCase()));
  const fieldValidations = {};
  const qualityScore = Number(ocrResult?.quality?.qualityScore ?? 85);
  const qualityPenalty = qualityScore < 60 ? 0.08 : qualityScore < 75 ? 0.04 : 0;

  for (const f of fields) {
    const lblLower = String(f.label || f.key || '').toLowerCase();
    const keyLower = String(f.key || '').toLowerCase();
    let vStatus = 'valid';
    let vReason = 'Format and OCR confidence passed.';
    let calConf = f.confidence ?? null;

    if (!f.value) {
      vStatus = 'missing';
      vReason = 'Field not detected in document.';
    } else if (invalidLabels.has(lblLower) || invalidLabels.has(keyLower)) {
      vStatus = 'invalid_format';
      const invObj = invalidFormatFields.find(
        (x) => String(x.field || '').toLowerCase() === lblLower || String(x.field || '').toLowerCase() === keyLower
      );
      vReason = invObj?.reason || 'Failed format validation.';
      if (calConf !== null) calConf = Number(Math.max(0.15, calConf - 0.25).toFixed(2));
    } else if (f.uncertain || f.status === 'low_confidence') {
      vStatus = 'uncertain';
      vReason = 'Low OCR confidence — manual verification recommended.';
      if (calConf !== null) calConf = Number(Math.max(0.1, calConf - qualityPenalty).toFixed(2));
    } else if (calConf !== null) {
      calConf = Number(Math.max(0.1, Math.min(0.99, calConf - qualityPenalty)).toFixed(2));
    }

    fieldValidations[f.key] = {
      status: vStatus,
      reason: vReason,
      calibratedConfidence: calConf
    };
  }

  // Calibrated overall document confidence combining OCR clarity, format compliance, and image quality
  const calibratedConfidence = Math.max(
    10,
    Math.min(
      99,
      Math.round(score * 0.55 + (ocrConfidence || 70) * 0.30 + qualityScore * 0.15)
    )
  );

  return {
    status,
    formatRiskLevel,
    confidenceScore: score,
    calibratedConfidence,
    documentCategory: category,
    documentType,
    specificationReference: spec.reference,
    missingFields,
    invalidFormatFields,
    layoutIssues,
    fieldValidations,
    qrMrzValidation: {
      qr: qrData,
      mrz: mrzCheck
    },
    tamperingIndicators: tampering,
    summary: summaryParts.join(' '),
    disclaimer: FORMAT_DISCLAIMER,
    validatedAt: new Date().toISOString()
  };
}
