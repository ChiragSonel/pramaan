/**
 * Universal Multi-Signal Document Classification Service.
 * Combines OCR text/keywords, identifier patterns, visual layout features (OpenCV),
 * QR/MRZ signals, and optional two-sided (front + back) evidence.
 */

export const SUPPORTED_DOCUMENT_TYPES = [
  // Government Identity
  { category: 'Identity', documentType: 'Aadhaar Card', label: 'Aadhaar Card' },
  { category: 'Identity', documentType: 'PAN Card', label: 'PAN Card' },
  { category: 'Identity', documentType: 'Passport', label: 'Passport' },
  { category: 'Identity', documentType: 'Voter ID', label: 'Voter ID' },
  { category: 'Identity', documentType: 'Driving Licence', label: 'Driving Licence (Identity & Transport)', alsoCategories: ['Transport'] },

  // Educational
  { category: 'Educational', documentType: '10th Marksheet', label: '10th Marksheet' },
  { category: 'Educational', documentType: '12th Marksheet', label: '12th Marksheet' },
  { category: 'Educational', documentType: 'University Marksheet', label: 'University Marksheet' },
  { category: 'Educational', documentType: 'Degree Certificate', label: 'Degree Certificate' },
  { category: 'Educational', documentType: 'Diploma', label: 'Diploma' },
  { category: 'Educational', documentType: 'College ID', label: 'College ID' },
  { category: 'Educational', documentType: 'Other Certificate', label: 'Other Educational Certificate' },

  // Financial
  { category: 'Financial', documentType: 'Bank Statement', label: 'Bank Statement' },
  { category: 'Financial', documentType: 'Salary Slip', label: 'Salary Slip' },
  { category: 'Financial', documentType: 'Tax Document', label: 'Tax Document (ITR / Form 16 / Challan)' },
  { category: 'Financial', documentType: 'Invoice / Receipt', label: 'Invoice / Receipt' },

  // Business
  { category: 'Business', documentType: 'GST Registration Certificate', label: 'GST Registration' },
  { category: 'Business', documentType: 'Udyam Registration Certificate', label: 'Udyam Registration' },
  { category: 'Business', documentType: 'Company Registration Certificate', label: 'Company Registration' },
  { category: 'Business', documentType: 'Business Licence', label: 'Business Licence' },

  // Legal
  { category: 'Legal', documentType: 'Agreement', label: 'Agreement' },
  { category: 'Legal', documentType: 'Contract', label: 'Contract' },
  { category: 'Legal', documentType: 'Affidavit', label: 'Affidavit' },
  { category: 'Legal', documentType: 'Legal Notice', label: 'Legal Notice' },
  { category: 'Legal', documentType: 'Legal Certificate', label: 'Legal Certificate' },

  // Other Government Documents
  { category: 'Government Certificate', documentType: 'Birth Certificate', label: 'Birth Certificate' },
  { category: 'Government Certificate', documentType: 'Caste Certificate', label: 'Caste Certificate' },
  { category: 'Government Certificate', documentType: 'Domicile Certificate', label: 'Domicile Certificate' },
  { category: 'Government Certificate', documentType: 'Income Certificate', label: 'Income Certificate', alsoCategories: ['Financial'] },
  { category: 'Government Certificate', documentType: 'Residence Certificate', label: 'Residence Certificate' },
  { category: 'Government Certificate', documentType: 'Ration Card', label: 'Ration Card' },

  // Transport (Driving Licence shares the single Identity+Transport definition above)
  { category: 'Transport', documentType: 'Vehicle RC', label: 'Vehicle RC' },
  { category: 'Transport', documentType: 'Motor Insurance Policy', label: 'Vehicle Insurance' },
  { category: 'Transport', documentType: 'PUC Certificate', label: 'PUC Certificate' },
  { category: 'Transport', documentType: 'Vehicle Fitness Certificate', label: 'Vehicle Fitness Certificate' },
  { category: 'Transport', documentType: 'Transport Permit', label: 'Transport Permit' },
  { category: 'Transport', documentType: 'Other Vehicle Document', label: 'Other Vehicle Document' },

  // Employment & Career
  { category: 'Employment', documentType: 'Resume / CV', label: 'Resume / CV' },
  { category: 'Employment', documentType: 'Experience Letter', label: 'Experience Letter' },

  // Application Forms
  { category: 'Forms', documentType: 'Application Form', label: 'Application Form' }
];

const TYPE_ALIAS_MAP = {
  aadhaar: 'Aadhaar Card',
  aadhar: 'Aadhaar Card',
  'aadhaar card': 'Aadhaar Card',
  pan: 'PAN Card',
  'pan card': 'PAN Card',
  passport: 'Passport',
  'voter id': 'Voter ID',
  epic: 'Voter ID',
  'driving licence': 'Driving Licence',
  'driving license': 'Driving Licence',
  dl: 'Driving Licence',
  '10th marksheet': '10th Marksheet',
  '12th marksheet': '12th Marksheet',
  'university marksheet': 'University Marksheet',
  marksheet: 'University Marksheet',
  'mark sheet': 'University Marksheet',
  'degree certificate': 'Degree Certificate',
  diploma: 'Diploma',
  'college id': 'College ID',
  'other certificate': 'Other Certificate',
  'bank statement': 'Bank Statement',
  'salary slip': 'Salary Slip',
  payslip: 'Salary Slip',
  'tax document': 'Tax Document',
  'invoice / receipt': 'Invoice / Receipt',
  'gst registration': 'GST Registration Certificate',
  'gst registration certificate': 'GST Registration Certificate',
  'udyam registration': 'Udyam Registration Certificate',
  'udyam registration certificate': 'Udyam Registration Certificate',
  'company registration': 'Company Registration Certificate',
  'company registration certificate': 'Company Registration Certificate',
  'business licence': 'Business Licence',
  'business license': 'Business Licence',
  agreement: 'Agreement',
  contract: 'Contract',
  'legal contract / agreement': 'Agreement',
  affidavit: 'Affidavit',
  'legal notice': 'Legal Notice',
  'legal certificate': 'Legal Certificate',
  'birth certificate': 'Birth Certificate',
  'caste certificate': 'Caste Certificate',
  'domicile certificate': 'Domicile Certificate',
  'income certificate': 'Income Certificate',
  'residence certificate': 'Residence Certificate',
  'ration card': 'Ration Card',
  'vehicle rc': 'Vehicle RC',
  'vehicle insurance': 'Motor Insurance Policy',
  'motor insurance policy': 'Motor Insurance Policy',
  'puc certificate': 'PUC Certificate',
  'vehicle fitness certificate': 'Vehicle Fitness Certificate',
  'transport permit': 'Transport Permit',
  'other vehicle document': 'Other Vehicle Document',
  resume: 'Resume / CV',
  cv: 'Resume / CV',
  'curriculum vitae': 'Resume / CV',
  'resume / cv': 'Resume / CV',
  'experience letter': 'Experience Letter',
  'experience certificate': 'Experience Letter',
  'relieving letter': 'Experience Letter',
  'service certificate': 'Experience Letter',
  'application form': 'Application Form',
  'registration form': 'Application Form',
  'admission form': 'Application Form'
};

export function normalizeCanonicalDocType(raw = '') {
  const cleaned = String(raw || '').trim();
  if (!cleaned) return '';
  return TYPE_ALIAS_MAP[cleaned.toLowerCase()] || cleaned;
}

export function hasUsableTextDensity(text) {
  const cleaned = String(text || '').trim();
  if (!cleaned) return false;
  const words = cleaned.match(/[A-Za-z0-9\u0900-\u097F]{2,}/g) || [];
  const alnum = cleaned.replace(/[^A-Za-z0-9\u0900-\u097F]/g, '');
  return words.length >= 3 && alnum.length >= 12;
}

function hasAny(textLower, phrases) {
  return phrases.some((p) => textLower.includes(p));
}

function countHits(textLower, phrases) {
  let c = 0;
  for (const p of phrases) {
    if (textLower.includes(p)) c += 1;
  }
  return c;
}

function extractStandalonePanMatches(text) {
  // Match 10-char PAN while ignoring substrings embedded inside 15-char GSTINs
  const matches = [];
  const re = /\b([A-Z]{3}[PCHABGJLFT][A-Z]\d{4}[A-Z])\b/g;
  let m;
  while ((m = re.exec(text)) !== null) {
    matches.push(m[1]);
  }
  return matches;
}

function mergeVisualSideFeatures(visualFeatures = {}) {
  const front = visualFeatures?.front || (visualFeatures?.aspectRatio ? visualFeatures : null);
  const back = visualFeatures?.back || null;
  const sideList = [front, back].filter(Boolean);
  return {
    isCardShaped: sideList.some((v) => v.isCardShaped),
    isPortraitPage: sideList.some((v) => v.isPortraitPage),
    hasTableGrid: sideList.some((v) => v.hasTableGrid),
    hasColoredHeader: sideList.some((v) => v.hasColoredHeader),
    hasPhotoRegion: sideList.some((v) => v.hasPhotoRegion),
    hasQrCode: sideList.some((v) => v.hasQrCode),
    qrFormats: sideList.map((v) => v.qrFormat).filter((f) => f && f !== 'NONE')
  };
}

/**
 * Classifies a document across all 7 PRAMAAN categories using combined OCR text,
 * front/back evidence, identifier syntax, and visual/layout features.
 */
export function classifyDocumentUniversal({
  text = '',
  frontText = '',
  backText = '',
  originalName = '',
  visualFeatures = {},
  forensics = {},
  documentTypeHint = ''
}) {
  const combinedText = [text, frontText, backText].filter(Boolean).join('\n').trim();
  const normalizedHint = normalizeCanonicalDocType(documentTypeHint);

  if (!hasUsableTextDensity(combinedText)) {
    return {
      category: 'Unknown',
      documentType: 'Unknown Document',
      classificationConfidence: 0.25,
      classificationConfidencePct: 25,
      classificationStatus: 'UNKNOWN DOCUMENT',
      reason: 'Unreadable or insufficient OCR text extracted from uploaded document.',
      topCandidates: []
    };
  }

  const lower = combinedText.toLowerCase();
  const frontLower = String(frontText || '').toLowerCase();
  const backLower = String(backText || '').toLowerCase();
  const fileLower = String(originalName || '').toLowerCase();
  const vis = mergeVisualSideFeatures(visualFeatures);
  const qrFormat = forensics?.qr?.format || vis.qrFormats[0] || 'NONE';

  const hasGstin = /\b[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]\b/.test(combinedText);
  const hasPanToken = !hasGstin && extractStandalonePanMatches(combinedText).length > 0;
  const hasAadhaarDigits = /\b[2-9]\d{3}\s?\d{4}\s?\d{4}\b/.test(combinedText);
  const hasMaskedAadhaar = /\b[xX*]{4,8}\s?\d{4}\b/.test(combinedText);
  const hasVid = /\bvid\s*[:\-]?\s*\d{4}\s?\d{4}\s?\d{4}\s?\d{4}\b/i.test(combinedText);
  const hasEpic = /\b[A-Z]{3}\d{7}\b/.test(combinedText);
  const hasDlNo = /\b[A-Z]{2}[- ]?\d{2}[- ]?(?:19|20)\d{2}[- ]?\d{7}\b/.test(combinedText);
  const hasRcMark = /\b[A-Z]{2}[- ]?\d{1,2}[- ]?[A-Z]{1,3}[- ]?\d{4}\b/.test(combinedText);
  const hasUdyam = /\bUDYAM-[A-Z]{2}-\d{2}-\d{7}\b/i.test(combinedText);
  const hasCin = /\b[LU]\d{5}[A-Z]{2}\d{4}[A-Z]{3}\d{6}\b/.test(combinedText);
  const hasMrz = /P<[A-Z]{3}[A-Z<]{10,}/.test(combinedText.replace(/\s+/g, ''));

  const rules = [
    // --- GOVERNMENT IDENTITY ---
    {
      category: 'Identity',
      documentType: 'Aadhaar Card',
      score: () => {
        let s = 0;
        if (hasAny(lower, ['uidai', 'unique identification authority', 'aadhaar', 'aadhar', 'आधार', 'मेरा आधार'])) s += 6.5;
        if (hasAny(lower, ['government of india', 'भारत सरकार'])) s += 2.0;
        if (hasAadhaarDigits || hasMaskedAadhaar) s += 4.5;
        if (hasVid) s += 2.5;
        if (hasAny(lower, ['enrolment', 'enrollment', 'जन्म तिथि', 'dob', '008', 'yob', 'male', 'female', 'पता', 'address'])) s += 1.5;
        if (qrFormat === 'AADHAAR_XML_QR' || qrFormat === 'UIDAI_SECURE_QR') s += 5.0;
        if (vis.isCardShaped) s += 1.0;
        if (vis.hasPhotoRegion) s += 0.8;
        if (frontLower && backLower && (hasAadhaarDigits || hasMaskedAadhaar) && hasAny(backLower, ['address', 'पता', 'unique identification', 'uidai'])) s += 2.0;
        // Guard against PAN/Passport/Ration misclassifying as Aadhaar
        if (hasAny(lower, ['income tax department', 'permanent account number', 'election commission', 'ration card'])) s -= 5.0;
        return s;
      }
    },
    {
      category: 'Identity',
      documentType: 'PAN Card',
      score: () => {
        let s = 0;
        if (hasAny(lower, ['income tax department', 'permanent account number', 'आयकर विभाग', 'स्थायी लेखा संख्या'])) s += 7.0;
        if (hasAny(lower, ['pan card', 'pan no', 'p.a.n'])) s += 3.5;
        if (hasPanToken) s += 4.5;
        if (hasAny(lower, ["father's name", 'father name', 'पिता का नाम', 'signature', 'govt. of india'])) s += 1.5;
        if (vis.isCardShaped && vis.hasPhotoRegion) s += 1.0;
        if (hasAny(lower, ['form 16', 'assessment year', 'itr', 'income tax return', 'challan', 'taxable income'])) s -= 5.5;
        if (hasGstin) s -= 4.0;
        return s;
      }
    },
    {
      category: 'Identity',
      documentType: 'Passport',
      score: () => {
        let s = 0;
        if (hasAny(lower, ['passport', 'republic of india', 'पासपोर्ट', 'भारत गणराज्य'])) s += 6.5;
        if (hasAny(lower, ['passport no', 'nationality', 'place of birth', 'place of issue', 'country code', 'given name', 'surname'])) s += 3.5;
        if (hasMrz) s += 6.0;
        if (/\b[A-Z]\d{7}\b/.test(combinedText) && lower.includes('passport')) s += 3.0;
        return s;
      }
    },
    {
      category: 'Identity',
      documentType: 'Voter ID',
      score: () => {
        let s = 0;
        if (hasAny(lower, ['election commission of india', 'elector photo identity', 'voter id', 'भारत निर्वाचन आयोग', 'मतदाता पहचान'])) s += 7.5;
        if (hasEpic) s += 4.5;
        if (hasAny(lower, ['elector', 'assembly constituency', 'parliamentary constituency', 'part no', 'polling station'])) s += 3.0;
        if (vis.isCardShaped) s += 0.8;
        return s;
      }
    },
    {
      category: 'Identity',
      alsoCategories: ['Transport'],
      documentType: 'Driving Licence',
      score: () => {
        let s = 0;
        if (hasAny(lower, ['driving licence', 'driving license', 'driver license', 'union of india', 'indian union driving'])) s += 7.5;
        if (hasAny(lower, ['dl no', 'dl number', 'class of vehicle', 'cov', 'lmv', 'mcwg', 'valid till', 'non-transport', 'transport', 'licensing authority', 'sarathi', 'ministry of road transport', 'morth', 'parivahan'])) s += 3.5;
        if (hasDlNo) s += 4.5;
        if (vis.isCardShaped) s += 1.0;
        if (frontLower && backLower && hasAny(backLower, ['class of vehicle', 'cov', 'lmv', 'valid'])) s += 1.5;
        return s;
      }
    },

    // --- EDUCATIONAL ---
    {
      category: 'Educational',
      documentType: '10th Marksheet',
      score: () => {
        let s = 0;
        if (hasAny(lower, ['10th', 'class x', 'class-x', 'ssc', 'secondary school', 'matriculation', 'high school', 'aissc', 'cbse', 'icse'])) s += 5.5;
        if (hasAny(lower, ['mark sheet', 'marksheet', 'marks statement', 'statement of marks', 'grade sheet', 'अंकसूची', 'अंक तालिका'])) s += 4.5;
        if (countHits(lower, ['roll no', 'roll number', 'subject', 'marks obtained', 'total marks', 'percentage', 'cgpa', 'result', 'pass']) >= 2) s += 2.5;
        if (vis.hasTableGrid) s += 1.2;
        if (hasAny(lower, ['12th', 'class xii', 'higher secondary', 'intermediate', 'senior secondary', 'senior school', 'hsc'])) s -= 5.0;
        if (hasAny(lower, ['semester', 'b.tech', 'b.sc', 'b.com', 'b.a.', 'sgpa', 'university'])) s -= 3.5;
        return s;
      }
    },
    {
      category: 'Educational',
      documentType: '12th Marksheet',
      score: () => {
        let s = 0;
        if (hasAny(lower, ['12th', 'class xii', 'class-xii', 'hsc', 'higher secondary', 'senior secondary', 'senior school', 'intermediate', 'aissce', 'puc ii', 'plus two'])) s += 5.5;
        if (hasAny(lower, ['mark sheet', 'marksheet', 'marks statement', 'statement of marks', 'grade sheet'])) s += 4.5;
        if (countHits(lower, ['roll no', 'roll number', 'subject', 'marks obtained', 'total marks', 'percentage', 'result', 'pass']) >= 2) s += 2.5;
        if (vis.hasTableGrid) s += 1.2;
        if (hasAny(lower, ['semester', 'sgpa', 'cgpa', 'b.tech', 'b.sc', 'b.e.'])) s -= 3.0;
        return s;
      }
    },
    {
      category: 'Educational',
      documentType: 'University Marksheet',
      score: () => {
        let s = 0;
        if (hasAny(lower, ['mark sheet', 'marksheet', 'marks statement', 'statement of marks', 'grade card', 'grade sheet', 'academic transcript', 'transcript'])) s += 5.0;
        if (hasAny(lower, ['university', 'semester', 'sgpa', 'cgpa', 'credit', 'subject code', 'b.tech', 'b.e.', 'b.sc', 'b.com', 'm.tech', 'mba', 'mca'])) s += 4.5;
        if (countHits(lower, ['roll no', 'enrollment', 'enrolment', 'registration', 'marks obtained', 'max marks', 'result']) >= 2) s += 2.0;
        if (vis.hasTableGrid) s += 1.2;
        if (hasAny(lower, ['10th', 'class x', '12th', 'class xii', 'secondary school', 'higher secondary'])) s -= 3.0;
        return s;
      }
    },
    {
      category: 'Educational',
      documentType: 'Degree Certificate',
      score: () => {
        let s = 0;
        if (hasAny(lower, ['degree certificate', 'provisional degree', 'provisional certificate', 'convocation', 'conferred upon', 'admitted to the degree'])) s += 7.0;
        if (hasAny(lower, ['bachelor of', 'master of', 'doctor of philosophy']) && !hasAny(lower, ['subject code', 'sgpa', 'marks obtained'])) s += 4.5;
        if (hasAny(lower, ['university', 'chancellor', 'registrar', 'vice-chancellor', 'passing year'])) s += 2.5;
        if (vis.isPortraitPage && !vis.hasTableGrid) s += 1.0;
        return s;
      }
    },
    {
      category: 'Educational',
      documentType: 'Diploma',
      score: () => {
        let s = 0;
        if (hasAny(lower, ['diploma in', 'diploma certificate', 'polytechnic', 'board of technical education', 'post graduate diploma'])) s += 7.5;
        if (hasAny(lower, ['institute', 'technical', 'examination', 'awarded', 'passing year'])) s += 2.5;
        return s;
      }
    },
    {
      category: 'Educational',
      documentType: 'College ID',
      score: () => {
        let s = 0;
        if (hasAny(lower, ['student id', 'college id', 'identity card', 'id card', 'campus id']) && hasAny(lower, ['college', 'university', 'institute', 'department', 'student', 'roll no', 'branch', 'semester', 'valid upto'])) s += 7.5;
        if (vis.isCardShaped && vis.hasPhotoRegion && hasAny(lower, ['college', 'university', 'student', 'institute'])) s += 2.0;
        return s;
      }
    },
    {
      category: 'Educational',
      documentType: 'Other Certificate',
      score: () => {
        let s = 0;
        if (hasAny(lower, ['transfer certificate', 'bonafide certificate', 'character certificate', 'migration certificate', 'school leaving', 'merit certificate', 'participation certificate', 'completion certificate'])) s += 7.0;
        if (hasAny(lower, ['school', 'college', 'principal', 'institution', 'student', 'certify that'])) s += 2.5;
        return s;
      }
    },

    // --- FINANCIAL ---
    {
      category: 'Financial',
      documentType: 'Bank Statement',
      score: () => {
        let s = 0;
        if (hasAny(lower, ['bank statement', 'statement of account', 'account statement', 'passbook'])) s += 6.5;
        if (countHits(lower, ['opening balance', 'closing balance', 'available balance', 'statement period', 'ifsc', 'micr', 'debit', 'credit', 'transaction']) >= 2) s += 4.5;
        if (vis.hasTableGrid) s += 1.2;
        return s;
      }
    },
    {
      category: 'Financial',
      documentType: 'Salary Slip',
      score: () => {
        let s = 0;
        if (hasAny(lower, ['salary slip', 'payslip', 'pay slip', 'wage slip'])) s += 7.5;
        if (countHits(lower, ['basic salary', 'basic pay', 'gross salary', 'gross earnings', 'net salary', 'net pay', 'hra', 'pf', 'epf', 'deductions', 'pay period', 'employee id']) >= 2) s += 4.5;
        if (vis.hasTableGrid) s += 1.0;
        return s;
      }
    },
    {
      category: 'Financial',
      documentType: 'Tax Document',
      score: () => {
        let s = 0;
        if (hasAny(lower, ['income tax return', 'itr-', 'acknowledgement', 'form 16', 'form 26as', 'tax assessment', 'challan 280', 'tds certificate', 'assessment year', 'tan of deductor'])) s += 7.5;
        if (countHits(lower, ['gross total income', 'taxable income', 'tax payable', 'financial year', 'deductor', 'pan', 'refund']) >= 2) s += 3.5;
        if (hasAny(lower, ['income certificate', 'annual family income', 'tehsildar'])) s -= 4.0;
        return s;
      }
    },
    {
      category: 'Financial',
      documentType: 'Invoice / Receipt',
      score: () => {
        let s = 0;
        if (hasAny(lower, ['tax invoice', 'invoice no', 'invoice number', 'payment receipt', 'receipt no', 'bill of supply'])) s += 6.5;
        if (countHits(lower, ['bill to', 'seller', 'buyer', 'subtotal', 'grand total', 'total amount', 'cgst', 'sgst', 'igst', 'hsn']) >= 2) s += 4.0;
        if (hasAny(lower, ['form gst reg', 'gst registration', 'certificate of registration'])) s -= 5.0;
        return s;
      }
    },

    // --- BUSINESS ---
    {
      category: 'Business',
      documentType: 'GST Registration Certificate',
      score: () => {
        let s = 0;
        if (hasAny(lower, ['gst registration', 'goods and services tax', 'form gst reg', 'gst reg-06', 'registration certificate']) && hasAny(lower, ['gstin', 'goods and services tax', 'legal name', 'trade name'])) s += 7.5;
        if (hasGstin) s += 4.5;
        if (hasAny(lower, ['tax invoice', 'grand total', 'bill to'])) s -= 4.0;
        return s;
      }
    },
    {
      category: 'Business',
      documentType: 'Udyam Registration Certificate',
      score: () => {
        let s = 0;
        if (hasAny(lower, ['udyam registration', 'ministry of micro, small and medium', 'msme']) && hasAny(lower, ['udyam', 'enterprise', 'nic code'])) s += 7.5;
        if (hasUdyam) s += 5.0;
        return s;
      }
    },
    {
      category: 'Business',
      documentType: 'Company Registration Certificate',
      score: () => {
        let s = 0;
        if (hasAny(lower, ['certificate of incorporation', 'company registration', 'registrar of companies', 'ministry of corporate affairs'])) s += 7.5;
        if (hasAny(lower, ['corporate identity number', 'cin', 'llpin', 'private limited']) || hasCin) s += 4.5;
        return s;
      }
    },
    {
      category: 'Business',
      documentType: 'Business Licence',
      score: () => {
        let s = 0;
        if (hasAny(lower, ['business licence', 'business license', 'trade licence', 'trade license', 'shop and establishment', 'fssai', 'gumasta'])) s += 7.5;
        if (hasAny(lower, ['licensing authority', 'municipal', 'licence no', 'license no', 'valid upto'])) s += 3.0;
        if (hasAny(lower, ['driving licence', 'driving license'])) s -= 6.0;
        return s;
      }
    },

    // --- LEGAL ---
    {
      category: 'Legal',
      documentType: 'Agreement',
      score: () => {
        let s = 0;
        if (hasAny(lower, ['agreement', 'memorandum of understanding', 'mou', 'lease deed', 'rent agreement', 'service agreement', 'non-disclosure'])) s += 6.5;
        if (countHits(lower, ['between', 'hereinafter', 'witnesseth', 'parties', 'effective date', 'governing law', 'terms and conditions']) >= 2) s += 3.5;
        if (lower.includes('contract') && !lower.includes('agreement')) s -= 2.0;
        return s;
      }
    },
    {
      category: 'Legal',
      documentType: 'Contract',
      score: () => {
        let s = 0;
        if (hasAny(lower, ['contract', 'employment contract', 'work contract', 'service contract'])) s += 6.5;
        if (countHits(lower, ['contractor', 'client', 'between', 'hereinafter', 'parties', 'effective date', 'termination', 'governing law']) >= 2) s += 3.5;
        return s;
      }
    },
    {
      category: 'Legal',
      documentType: 'Affidavit',
      score: () => {
        let s = 0;
        if (hasAny(lower, ['affidavit', 'solemnly affirm', 'deponent', 'sworn before', 'oath commissioner'])) s += 7.5;
        if (hasAny(lower, ['notary', 'verification', 'true to the best of my knowledge'])) s += 3.5;
        return s;
      }
    },
    {
      category: 'Legal',
      documentType: 'Legal Notice',
      score: () => {
        let s = 0;
        if (hasAny(lower, ['legal notice', 'cease and desist', 'under instructions from my client', 'advocate notice'])) s += 8.0;
        if (hasAny(lower, ['advocate', 'section', 'noticee', 'within 15 days', 'legal action'])) s += 3.0;
        return s;
      }
    },
    {
      category: 'Legal',
      documentType: 'Legal Certificate',
      score: () => {
        let s = 0;
        if (hasAny(lower, ['legal heir certificate', 'succession certificate', 'court certificate', 'non-encumbrance certificate', 'encumbrance certificate', 'probate'])) s += 7.5;
        if (hasAny(lower, ['court', 'magistrate', 'sub-registrar', 'advocate', 'judiciary'])) s += 2.5;
        return s;
      }
    },

    // --- OTHER GOVERNMENT DOCUMENTS ---
    {
      category: 'Government Certificate',
      documentType: 'Birth Certificate',
      score: () => {
        let s = 0;
        if (hasAny(lower, ['birth certificate', 'certificate of birth', 'registration of birth', 'जन्म प्रमाण पत्र'])) s += 8.0;
        if (hasAny(lower, ['place of birth', 'mother', 'father', 'municipal', 'registrar of births'])) s += 3.5;
        return s;
      }
    },
    {
      category: 'Government Certificate',
      documentType: 'Caste Certificate',
      score: () => {
        let s = 0;
        if (hasAny(lower, ['caste certificate', 'community certificate', 'जाति प्रमाण पत्र'])) s += 8.0;
        if (hasAny(lower, ['scheduled caste', 'scheduled tribe', 'obc', 'backward class', 'tehsildar', 'sub-divisional'])) s += 3.5;
        return s;
      }
    },
    {
      category: 'Government Certificate',
      documentType: 'Domicile Certificate',
      score: () => {
        let s = 0;
        if (hasAny(lower, ['domicile certificate', 'certificate of domicile', 'निवास प्रमाण पत्र'])) s += 8.0;
        if (hasAny(lower, ['permanent resident', 'domicile', 'tehsildar', 'district magistrate'])) s += 3.5;
        return s;
      }
    },
    {
      category: 'Government Certificate',
      alsoCategories: ['Financial'],
      documentType: 'Income Certificate',
      score: () => {
        let s = 0;
        if (hasAny(lower, ['income certificate', 'आय प्रमाण पत्र'])) s += 8.0;
        if (hasAny(lower, ['annual income', 'family income', 'total annual income', 'tehsildar', 'revenue'])) s += 3.5;
        return s;
      }
    },
    {
      category: 'Government Certificate',
      documentType: 'Residence Certificate',
      score: () => {
        let s = 0;
        if (hasAny(lower, ['residence certificate', 'residential certificate', 'certificate of residence'])) s += 8.0;
        if (hasAny(lower, ['residing at', 'resident of', 'tehsildar', 'authority'])) s += 3.0;
        return s;
      }
    },
    {
      category: 'Government Certificate',
      documentType: 'Ration Card',
      score: () => {
        let s = 0;
        if (hasAny(lower, ['ration card', 'राशन कार्ड', 'food & civil supplies', 'food and civil supplies', 'national food security', 'nfsa', 'fair price shop'])) s += 8.0;
        if (hasAny(lower, ['head of family', 'aay', 'phh', 'bpl', 'apl', 'family members', 'fps'])) s += 3.5;
        return s;
      }
    },

    // --- TRANSPORT (Driving Licence shares the single rule above) ---
    {
      category: 'Transport',
      documentType: 'Vehicle RC',
      score: () => {
        let s = 0;
        if (hasAny(lower, ['certificate of registration', 'vehicle rc', 'registration certificate', 'form 23', 'form 23a', 'registration of vehicles']) && hasAny(lower, ['chassis', 'engine', 'vehicle', 'registering authority', 'regn', 'fuel', 'parivahan', 'vahan'])) s += 8.0;
        if (hasAny(lower, ['chassis no', 'engine no', 'registering authority', 'cubic capacity', 'unladen weight', 'seating capacity', 'regn. no', 'regn no', 'parivahan', 'vahan'])) s += 4.5;
        if (hasRcMark && hasAny(lower, ['chassis', 'engine', 'owner', 'fuel', 'rto', 'regn'])) s += 3.5;
        return s;
      }
    },
    {
      category: 'Transport',
      documentType: 'Motor Insurance Policy',
      score: () => {
        let s = 0;
        if (hasAny(lower, ['motor', 'vehicle', 'two wheeler', 'private car', 'commercial vehicle']) && hasAny(lower, ['insurance', 'policy'])) s += 7.5;
        if (hasAny(lower, ['policy no', 'idv', 'insured declared value', 'third party', 'own damage', 'ncb', 'irdai'])) s += 4.0;
        return s;
      }
    },
    {
      category: 'Transport',
      documentType: 'PUC Certificate',
      score: () => {
        let s = 0;
        if (hasAny(lower, ['pollution under control', 'puc certificate', 'puc no', 'pucc'])) s += 8.5;
        if (hasAny(lower, ['emission', 'hydrocarbon', 'carbon monoxide', 'idling', 'testing centre'])) s += 3.5;
        return s;
      }
    },
    {
      category: 'Transport',
      documentType: 'Vehicle Fitness Certificate',
      score: () => {
        let s = 0;
        if (hasAny(lower, ['fitness certificate', 'certificate of fitness', 'form 38'])) s += 8.0;
        if (hasAny(lower, ['vehicle', 'chassis', 'rto', 'motor vehicle', 'inspector']) && !lower.includes('medical')) s += 3.0;
        return s;
      }
    },
    {
      category: 'Transport',
      documentType: 'Transport Permit',
      score: () => {
        let s = 0;
        if (hasAny(lower, ['goods carriage permit', 'national permit', 'stage carriage permit', 'contract carriage permit', 'transport permit', 'vehicle permit', 'state transport authority'])) s += 8.0;
        if (hasAny(lower, ['permit no', 'route', 'validity', 'rto'])) s += 3.0;
        return s;
      }
    },
    {
      category: 'Transport',
      documentType: 'Other Vehicle Document',
      score: () => {
        let s = 0;
        if (hasAny(lower, ['road tax', 'tax token', 'hypothecation', 'noc for vehicle', 'form 29', 'form 30', 'toll pass', 'fastag']) && hasAny(lower, ['vehicle', 'rto', 'chassis', 'registration'])) s += 7.0;
        return s;
      }
    },

    // --- EMPLOYMENT & CAREER ---
    {
      category: 'Employment',
      documentType: 'Resume / CV',
      score: () => {
        let s = 0;
        if (hasAny(lower, ['curriculum vitae', 'resume', 'professional summary', 'career objective', 'work experience', 'technical skills', 'key skills'])) s += 6.5;
        if (countHits(lower, ['experience', 'education', 'skills', 'projects', 'certifications', 'achievements', 'languages', 'github', 'linkedin', 'intern', 'developer', 'engineer']) >= 3) s += 5.5;
        if (/@/.test(combinedText) && /(?:\+?\d[\d\s\-]{8,14}\d)/.test(combinedText)) s += 2.0;
        if (hasAny(lower, ['marksheet', 'statement of marks', 'roll no', 'tax invoice', 'relieving letter', 'to whomsoever it may concern'])) s -= 4.0;
        return s;
      }
    },
    {
      category: 'Employment',
      documentType: 'Experience Letter',
      score: () => {
        let s = 0;
        if (hasAny(lower, ['experience letter', 'experience certificate', 'relieving letter', 'service certificate', 'to whomsoever it may concern', 'to whom it may concern'])) s += 7.5;
        if (countHits(lower, ['this is to certify', 'worked with', 'employed with', 'designation', 'last working day', 'relieved from', 'date of joining', 'tenure', 'hr manager', 'human resources', 'conduct and performance']) >= 2) s += 4.5;
        if (hasAny(lower, ['bonafide', 'school', 'college', 'degree certificate'])) s -= 3.0;
        return s;
      }
    },

    // --- APPLICATION FORMS ---
    {
      category: 'Forms',
      documentType: 'Application Form',
      score: () => {
        let s = 0;
        if (hasAny(lower, ['application form', 'registration form', 'admission form', 'enrollment form', 'enrolment form', 'job application', 'application no', 'application number'])) s += 7.5;
        if (countHits(lower, ['applicant name', 'declaration', 'applied for', 'signature of applicant', 'date of birth', 'correspondence address', 'category', 'passport size photo']) >= 2) s += 3.5;
        return s;
      }
    }
  ];

  const scored = rules.map((r) => {
    let val = r.score();
    // Small filename hint (never decisive on its own)
    if (fileLower.includes(r.documentType.split(' ')[0].toLowerCase())) {
      val += 0.6;
    }
    // Optional user hint acts as a gentle prior, never inventing missing text evidence
    if (normalizedHint && normalizedHint === r.documentType) {
      val += 3.5;
    }
    return {
      category: r.category,
      alsoCategories: r.alsoCategories || [],
      documentType: r.documentType,
      score: Number(val.toFixed(2))
    };
  });

  scored.sort((a, b) => b.score - a.score);
  const best = scored[0];
  const second = scored[1];
  const margin = best && second ? best.score - second.score : best?.score || 0;
  const topCandidates = scored.slice(0, 3).filter((c) => c.score > 1);

  if (!best || best.score < 5.0) {
    return {
      category: 'Unknown',
      documentType: 'Unknown Document',
      classificationConfidence: 0.35,
      classificationConfidencePct: 35,
      classificationStatus: 'UNKNOWN DOCUMENT',
      reason: 'Insufficient matching document cues; select a document type manually or upload clearer images.',
      topCandidates
    };
  }

  // If close ambiguity between two unrelated document types without user hint, mark MANUAL REVIEW REQUIRED
  const isAmbiguous = best.score < 9.0 && margin < 1.3 && !normalizedHint;
  const confFloat = Math.max(0.45, Math.min(0.99, Number((0.52 + best.score * 0.036).toFixed(2))));

  return {
    category: best.category,
    alsoCategories: best.alsoCategories,
    documentType: best.documentType,
    classificationConfidence: confFloat,
    classificationConfidencePct: Math.round(confFloat * 100),
    classificationStatus: isAmbiguous ? 'MANUAL REVIEW REQUIRED' : 'IDENTIFIED',
    reason: isAmbiguous
      ? `Close match between ${best.documentType} and ${second.documentType}; officer review or hint recommended.`
      : `Matched ${best.documentType} via text keywords, identifiers, and layout signals.`,
    topCandidates
  };
}
