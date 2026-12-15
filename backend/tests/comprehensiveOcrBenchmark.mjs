import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { runEnhancedOcr, shutdownOcrWorkers } from '../services/ocrService.js';
import { extractDocumentMetadata } from '../services/metadataExtractionService.js';
import { runOfficialFormatValidation } from '../services/formatValidationService.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const BACKEND_ROOT = path.resolve(__dirname, '..');
const PY_EXE = path.join(BACKEND_ROOT, '.venv', 'Scripts', 'python.exe');

function levenshtein(a, b) {
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;
  let prev = new Array(n + 1);
  let curr = new Array(n + 1);
  for (let j = 0; j <= n; j++) prev[j] = j;
  for (let i = 1; i <= m; i++) {
    curr[0] = i;
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
    }
    [prev, curr] = [curr, prev];
  }
  return prev[n];
}

function normTokens(str = '') {
  return String(str || '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .filter(Boolean);
}

function computeCerAndWer(expectedText = '', actualText = '') {
  const expNorm = normTokens(expectedText).join(' ');
  const actNorm = normTokens(actualText).join(' ');
  if (!expNorm) return { cer: 0, wer: 0 };

  const charDist = levenshtein(expNorm, actNorm);
  const cer = Number(Math.min(1, charDist / Math.max(1, expNorm.length)).toFixed(4));

  const expW = expNorm.split(' ');
  const actW = actNorm.split(' ');
  const wordDist = levenshtein(expW, actW);
  const wer = Number(Math.min(1, wordDist / Math.max(1, expW.length)).toFixed(4));

  return { cer, wer };
}

function normVal(s = '') {
  return String(s || '')
    .toLowerCase()
    .replace(/[^a-z0-9\u0900-\u097F]/g, '');
}

function generateBenchmarkFixtures(outDir) {
  const pyHelper = path.join(outDir, 'build_benchmark_fixtures.py');
  const pyCode = `
import json, os, sys
import cv2
import fitz
import numpy as np
from PIL import Image, ImageDraw, ImageFont

out_dir = sys.argv[1]

def get_font(size, hindi=False):
    cands = (
        [r"C:\\Windows\\Fonts\\Nirmala.ttc", r"C:\\Windows\\Fonts\\mangal.ttf"]
        if hindi
        else [r"C:\\Windows\\Fonts\\arial.ttf", r"C:\\Windows\\Fonts\\calibri.ttf"]
    )
    for c in cands:
        if os.path.exists(c):
            return ImageFont.truetype(c, size)
    return ImageFont.load_default()

def draw_doc(w, h, lines, hindi=False, table=False, checkboxes=False, header_rgb=(28, 58, 115)):
    img = Image.new("RGB", (w, h), (252, 252, 250))
    d = ImageDraw.Draw(img)
    d.rectangle([0, 0, w, int(h * 0.12)], fill=header_rgb)
    y = int(h * 0.035)
    for idx, line in enumerate(lines):
        is_hdr = idx == 0
        f = get_font(28 if is_hdr else 21, hindi=hindi)
        col = (255, 255, 255) if is_hdr else (22, 24, 30)
        x = int(w * 0.06)
        if checkboxes and line.startswith("["):
            checked = line.startswith("[x]")
            d.rectangle([x, y + 4, x + 20, y + 24], outline=(20, 20, 20), width=2)
            if checked:
                d.line([x + 3, y + 14, x + 9, y + 21], fill=(10, 10, 10), width=3)
                d.line([x + 9, y + 21, x + 18, y + 6], fill=(10, 10, 10), width=3)
            d.text((x + 30, y), line[3:].strip(), fill=col, font=f)
        else:
            d.text((x, y), line, fill=col, font=f)
        y += int(h * (0.11 if is_hdr else 0.075))
    if table:
        ty1 = int(h * 0.44)
        ty2 = int(h * 0.84)
        d.rectangle([int(w*0.05), ty1, int(w*0.95), ty2], outline=(90,90,100), width=2)
    return cv2.cvtColor(np.array(img), cv2.COLOR_RGB2BGR)

cases = []

# 1. Clear Aadhaar
c1_lines = ["GOVERNMENT OF INDIA - UIDAI", "Aadhaar Card", "Name: ANANYA SHARMA", "DOB: 12/04/1997", "Gender: Female", "3412 8876 5409"]
img1 = draw_doc(1050, 680, c1_lines)
p1 = os.path.join(out_dir, "clear_aadhaar.png")
cv2.imwrite(p1, img1)
cases.append({"id": "clear_aadhaar", "category": "clear", "path": p1, "mime": "image/png", "expectedType": "Aadhaar Card", "expectedText": " ".join(c1_lines), "expectedFields": {"fullName": "ANANYA SHARMA", "documentNumber": "3412 8876 5409", "dateOfBirth": "12/04/1997"}})

# 2. Blurred Passport
c2_lines = ["REPUBLIC OF INDIA PASSPORT", "Passport No: K9182734", "Name: VIVEK NAIR", "Date of Birth: 08/09/1991", "Date of Expiry: 07/09/2031"]
img2 = cv2.GaussianBlur(draw_doc(1100, 760, c2_lines), (5, 5), 1.4)
p2 = os.path.join(out_dir, "blurred_passport.png")
cv2.imwrite(p2, img2)
cases.append({"id": "blurred_passport", "category": "blurry", "path": p2, "mime": "image/png", "expectedType": "Passport", "expectedText": " ".join(c2_lines), "expectedFields": {"fullName": "VIVEK NAIR", "documentNumber": "K9182734", "expiryDate": "07/09/2031"}})

# 3. Low-resolution Voter ID
c3_lines = ["ELECTION COMMISSION OF INDIA", "Elector Photo Identity Card", "EPIC No: ABC7654321", "Name: NEHA KULKARNI", "Gender: Female", "Date of Birth: 15/06/1995"]
img3 = draw_doc(1100, 700, c3_lines)
img3 = cv2.resize(img3, (640, 407), interpolation=cv2.INTER_AREA)
p3 = os.path.join(out_dir, "lowres_voter.png")
cv2.imwrite(p3, img3)
cases.append({"id": "lowres_voter", "category": "low_res", "path": p3, "mime": "image/png", "expectedType": "Voter ID", "expectedText": " ".join(c3_lines), "expectedFields": {"fullName": "NEHA KULKARNI", "documentNumber": "ABC7654321"}})

# 4. Rotated 90 + Skewed
c4_lines = ["UNION OF INDIA DRIVING LICENCE", "DL No: GJ01 20200054321", "Name: KARAN MEHTA", "DOB: 03/03/1994", "Valid Till: 02/03/2040"]
img4 = cv2.rotate(draw_doc(1100, 700, c4_lines), cv2.ROTATE_90_CLOCKWISE)
p4 = os.path.join(out_dir, "rotated_dl.png")
cv2.imwrite(p4, img4)
cases.append({"id": "rotated_dl", "category": "rotated", "path": p4, "mime": "image/png", "expectedType": "Driving Licence", "expectedText": " ".join(c4_lines), "expectedFields": {"fullName": "KARAN MEHTA", "documentNumber": "GJ01 20200054321"}})

# 5. Shadow-affected PAN
c5_lines = ["INCOME TAX DEPARTMENT GOVT. OF INDIA", "Permanent Account Number Card", "ABCPK5432M", "Name: ROHIT PATEL", "Father's Name: SURESH PATEL", "Date of Birth: 10/10/1990"]
img5 = draw_doc(1080, 680, c5_lines)
h5, w5 = img5.shape[:2]
yy, xx = np.mgrid[0:h5, 0:w5].astype(np.float32)
mask5 = np.clip(1.0 - 0.55 * np.clip(((xx / w5) + (yy / h5)) - 0.5, 0.0, 1.0), 0.4, 1.0)[:, :, None]
img5 = np.clip(img5.astype(np.float32) * mask5, 10, 255).astype(np.uint8)
p5 = os.path.join(out_dir, "shadow_pan.png")
cv2.imwrite(p5, img5)
cases.append({"id": "shadow_pan", "category": "shadow", "path": p5, "mime": "image/png", "expectedType": "PAN Card", "expectedText": " ".join(c5_lines), "expectedFields": {"fullName": "ROHIT PATEL", "documentNumber": "ABCPK5432M"}})

# 6. Low-light Bank Statement
c6_lines = ["HDFC BANK - BANK STATEMENT", "Account Holder Name: POOJA VERMA", "Bank Name: HDFC Bank", "Account Number: 501002348765", "Closing Balance: Rs. 84500.00"]
img6 = np.clip(draw_doc(1100, 800, c6_lines).astype(np.float32) * 0.45 - 10, 15, 255).astype(np.uint8)
p6 = os.path.join(out_dir, "lowlight_bank.png")
cv2.imwrite(p6, img6)
cases.append({"id": "lowlight_bank", "category": "low_light", "path": p6, "mime": "image/png", "expectedType": "Bank Statement", "expectedText": " ".join(c6_lines), "expectedFields": {"accountHolderName": "POOJA VERMA", "accountNumber": "8765"}})

# 7. Multi-page Digital PDF (Resume / CV)
pdf_doc = fitz.open()
pg1 = pdf_doc.new_page()
pg1.insert_text((50, 60), "CURRICULUM VITAE - RESUME", fontsize=16)
pg1.insert_text((50, 95), "Full Name: AARAV DESAI", fontsize=12)
pg1.insert_text((50, 120), "Email: aarav.desai@example.com", fontsize=12)
pg1.insert_text((50, 145), "Phone: +91 9876543210", fontsize=12)
pg1.insert_text((50, 175), "Technical Skills: Python, OpenCV, React, Node.js, SQL", fontsize=11)
pg2 = pdf_doc.new_page()
pg2.insert_text((50, 60), "Qualifications: B.Tech Computer Engineering", fontsize=12)
pg2.insert_text((50, 90), "Experience: 4 years at Infosys Technologies Pvt Ltd", fontsize=12)
p7 = os.path.join(out_dir, "multipage_resume.pdf")
pdf_doc.save(p7)
pdf_doc.close()
cases.append({"id": "multipage_resume_pdf", "category": "multipage_pdf", "path": p7, "mime": "application/pdf", "expectedType": "Resume / CV", "expectedText": "CURRICULUM VITAE RESUME Full Name AARAV DESAI Email aarav.desai@example.com Phone +91 9876543210 Technical Skills Python OpenCV React Node.js SQL Qualifications B.Tech Computer Engineering Experience 4 years at Infosys Technologies Pvt Ltd", "expectedFields": {"fullName": "AARAV DESAI", "email": "aarav.desai@example.com", "phoneNumber": "9876543210"}})

# 8. Multi-page Scanned Image PDF (Experience Letter)
img8a = draw_doc(1100, 750, ["TECHVISTA SOLUTIONS PRIVATE LIMITED", "EXPERIENCE LETTER", "Employee Name: PRIYA NAIR", "Designation: Senior Software Engineer", "Date of Joining: 01/02/2021"])
img8b = draw_doc(1100, 750, ["TO WHOMSOEVER IT MAY CONCERN", "Relieving Date: 30/11/2025", "Total Experience: 4 years 9 months", "Authorized Signatory: HR Manager"])
p8a, p8b = os.path.join(out_dir, "exp1.png"), os.path.join(out_dir, "exp2.png")
cv2.imwrite(p8a, img8a)
cv2.imwrite(p8b, img8b)
scan_pdf = fitz.open()
for ip in (p8a, p8b):
    pg = scan_pdf.new_page(width=792, height=540)
    pg.insert_image(pg.rect, filename=ip)
p8 = os.path.join(out_dir, "scanned_multipage_exp.pdf")
scan_pdf.save(p8)
scan_pdf.close()
cases.append({"id": "scanned_multipage_exp_pdf", "category": "multipage_scanned_pdf", "path": p8, "mime": "application/pdf", "expectedType": "Experience Letter", "expectedText": "TECHVISTA SOLUTIONS PRIVATE LIMITED EXPERIENCE LETTER Employee Name PRIYA NAIR Designation Senior Software Engineer Date of Joining 01/02/2021 TO WHOMSOEVER IT MAY CONCERN Relieving Date 30/11/2025 Total Experience 4 years 9 months Authorized Signatory HR Manager", "expectedFields": {"fullName": "PRIYA NAIR", "designation": "Senior Software Engineer", "joiningDate": "01/02/2021"}})

# 9. Table-based Invoice
c9_lines = [
    "TAX INVOICE - ACME SUPPLIES",
    "Invoice No: INV-2026-8812",
    "Seller: Acme Supplies Pvt Ltd",
    "Buyer: Nova Retail",
    "Invoice Date: 12/08/2026",
    "Item          Qty     Rate      Amount",
    "Laptop        2       45000     90000",
    "Monitor       4       12000     48000",
    "Total Amount: Rs. 138000.00"
]
img9 = draw_doc(1150, 900, c9_lines, table=True)
p9 = os.path.join(out_dir, "table_invoice.png")
cv2.imwrite(p9, img9)
cases.append({"id": "table_invoice", "category": "table", "path": p9, "mime": "image/png", "expectedType": "Invoice / Receipt", "expectedText": " ".join(c9_lines), "expectedFields": {"invoiceNumber": "INV-2026-8812", "totalAmount": "138000"}, "expectTable": True})

# 10. Hindi & Bilingual Document
c10_lines = [
    "भारत सरकार - आधार कार्ड",
    "नाम: राजेश कुमार",
    "जन्म तिथि: 05/08/1992",
    "पता: गांधी नगर, जयपुर",
    "9123 4567 8910"
]
img10 = draw_doc(1100, 720, c10_lines, hindi=True)
p10 = os.path.join(out_dir, "hindi_aadhaar.png")
cv2.imwrite(p10, img10)
cases.append({"id": "hindi_aadhaar", "category": "hindi_bilingual", "path": p10, "mime": "image/png", "expectedType": "Aadhaar Card", "expectedText": " ".join(c10_lines), "expectedFields": {"documentNumber": "9123 4567 8910", "dateOfBirth": "05/08/1992"}})

# 11. Application Form with Checkboxes
c11_lines = [
    "UNIVERSITY ADMISSION APPLICATION FORM",
    "Application No: APP-2026-3091",
    "Applicant Name: SNEHA RAO",
    "Date of Birth: 14/03/2003",
    "Email: sneha.rao@example.com",
    "Applied For: B.Tech Computer Science",
    "[x] Hostel Required",
    "[ ] Transport Required"
]
img11 = draw_doc(1100, 880, c11_lines, checkboxes=True)
p11 = os.path.join(out_dir, "application_form.png")
cv2.imwrite(p11, img11)
cases.append({"id": "application_form", "category": "form_checkboxes", "path": p11, "mime": "image/png", "expectedType": "Application Form", "expectedText": "UNIVERSITY ADMISSION APPLICATION FORM Application No APP-2026-3091 Applicant Name SNEHA RAO Date of Birth 14/03/2003 Email sneha.rao@example.com Applied For B.Tech Computer Science Hostel Required Transport Required", "expectedFields": {"fullName": "SNEHA RAO", "documentNumber": "APP-2026-3091"}, "expectCheckboxes": True})

# 12. Tampered Document (blurry scan base + razor-sharp copy-pasted text + inline whiteout block)
base12 = draw_doc(1100, 760, [
    "GOVERNMENT OF INDIA - UIDAI",
    "Aadhaar Card",
    "Name: AMIT VERMA",
    "DOB: 01/01/1990",
    "Gender: Male",
    "6543 2198 7654",
    "Issue Date: 10/10/2018",
    "Address: Sector 14, Gurgaon, Haryana - 122001"
])
blur12 = cv2.GaussianBlur(base12, (7, 7), 2.2)
# Add scan grain so background is naturally textured
rng = np.random.default_rng(42)
noise12 = rng.normal(0, 6.0, blur12.shape).astype(np.float32)
tampered12 = np.clip(blur12.astype(np.float32) + noise12, 0, 255).astype(np.uint8)
# Paste razor-sharp altered ID over blurry document
pil12 = Image.fromarray(cv2.cvtColor(tampered12, cv2.COLOR_BGR2RGB))
d12 = ImageDraw.Draw(pil12)
d12.rectangle([50, 390, 380, 445], fill=(252, 252, 250))
d12.text((66, 402), "9999 8888 7777", fill=(10, 10, 10), font=get_font(22))
# Also add an inline whiteout block on line 3
d12.rectangle([380, 200, 560, 240], fill=(245, 245, 243))
tampered12 = cv2.cvtColor(np.array(pil12), cv2.COLOR_RGB2BGR)
p12 = os.path.join(out_dir, "tampered_aadhaar.png")
cv2.imwrite(p12, tampered12)
cases.append({"id": "tampered_aadhaar", "category": "tampered", "path": p12, "mime": "image/png", "expectedType": "Aadhaar Card", "expectTampered": True, "expectedFields": {}})

# 13. Blank Non-Document Image (Level 1 Document Detection check)
blank = np.full((600, 800, 3), 245, dtype=np.uint8)
p13 = os.path.join(out_dir, "blank_non_doc.png")
cv2.imwrite(p13, blank)
cases.append({"id": "blank_non_doc", "category": "non_document", "path": p13, "mime": "image/png", "expectNonDoc": True, "expectedFields": {}})

print(json.dumps(cases))
`;
  return { pyHelper, pyCode };
}

async function main() {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'pramaan-bench-'));
  try {
    const { pyHelper, pyCode } = generateBenchmarkFixtures(tmpDir);
    await fs.writeFile(pyHelper, pyCode, 'utf8');
    const raw = execFileSync(PY_EXE, [pyHelper, tmpDir], { encoding: 'utf8' });
    const cases = JSON.parse(raw);

    const results = [];
    let cerSum = 0;
    let werSum = 0;
    let ocrCaseCount = 0;
    let clsTotal = 0;
    let clsCorrect = 0;
    let fieldTotal = 0;
    let fieldCorrect = 0;
    let tamperTotal = 0;
    let tamperDetected = 0;
    let nonDocTotal = 0;
    let nonDocCaught = 0;
    const calibrationPairs = [];
    let totalMs = 0;

    for (const tc of cases) {
      const t0 = Date.now();
      const ocrRes = await runEnhancedOcr(tc.path, tc.mime);
      const elapsedMs = Date.now() - t0;
      totalMs += elapsedMs;

      if (tc.expectNonDoc) {
        nonDocTotal += 1;
        const caught = ocrRes.documentDetection?.isReadableDocument === false || !(ocrRes.text || '').trim();
        if (caught) nonDocCaught += 1;
        results.push({
          id: tc.id,
          category: tc.category,
          elapsedMs,
          isReadableDocument: ocrRes.documentDetection?.isReadableDocument,
          caught
        });
        continue;
      }

      const meta = await extractDocumentMetadata({
        extractedText: ocrRes.text,
        frontText: ocrRes.frontOcrText || ocrRes.text,
        backText: ocrRes.backOcrText || '',
        ocrLines: ocrRes.lines,
        originalName: path.basename(tc.path),
        rawOcrConfidence: ocrRes.ocrConfidence,
        visualFeatures: ocrRes.visualFeatures || {},
        forensics: ocrRes.forensics || {}
      });

      const fmtVal = runOfficialFormatValidation({
        extractedText: ocrRes.text,
        metadataResult: meta,
        ocrLines: ocrRes.lines,
        ocrResult: ocrRes
      });

      let cer = null;
      let wer = null;
      if (tc.expectedText) {
        const metrics = computeCerAndWer(tc.expectedText, ocrRes.text);
        cer = metrics.cer;
        wer = metrics.wer;
        cerSum += cer;
        werSum += wer;
        ocrCaseCount += 1;
      }

      if (tc.expectedType && !tc.expectTampered) {
        clsTotal += 1;
        if (meta.documentType === tc.expectedType) clsCorrect += 1;
      }

      for (const [k, expVal] of Object.entries(tc.expectedFields || {})) {
        fieldTotal += 1;
        const actual = meta.fieldsMap?.[k]?.value || '';
        const ok =
          Boolean(actual) &&
          (normVal(actual).includes(normVal(expVal)) || normVal(expVal).includes(normVal(actual)));
        if (ok) fieldCorrect += 1;
        const conf = Number(meta.fieldsMap?.[k]?.confidence ?? (ocrRes.ocrConfidence / 100));
        if (actual) {
          calibrationPairs.push({ conf: Math.max(0, Math.min(1, conf)), correct: ok ? 1 : 0 });
        }
      }

      if (tc.expectTampered) {
        tamperTotal += 1;
        const tInfo = ocrRes.forensics?.tampering;
        const detected = Boolean(
          tInfo && (tInfo.riskLevel !== 'low' || (tInfo.suspiciousRegions || []).length > 0)
        );
        if (detected) tamperDetected += 1;
      }

      results.push({
        id: tc.id,
        category: tc.category,
        elapsedMs,
        engineUsed: ocrRes.engineUsed,
        qualityScore: ocrRes.quality?.qualityScore ?? null,
        expectedType: tc.expectedType,
        detectedType: meta.documentType,
        ocrConfidence: ocrRes.ocrConfidence,
        calibratedConfidence: fmtVal.calibratedConfidence,
        cer,
        wer,
        tableCount: ocrRes.layout?.tables?.length || 0,
        checkboxCount: ocrRes.layout?.checkboxes?.length || 0,
        tamperRisk: ocrRes.forensics?.tampering?.riskLevel || 'low',
        suspiciousRegionsCount: ocrRes.forensics?.tampering?.suspiciousRegions?.length || 0
      });
    }

    const avgCer = ocrCaseCount ? Number((cerSum / ocrCaseCount).toFixed(4)) : 0;
    const avgWer = ocrCaseCount ? Number((werSum / ocrCaseCount).toFixed(4)) : 0;
    const ece =
      calibrationPairs.length > 0
        ? Number(
            (
              calibrationPairs.reduce((acc, p) => acc + Math.abs(p.conf - p.correct), 0) /
              calibrationPairs.length
            ).toFixed(4)
          )
        : 0;

    console.log(
      JSON.stringify(
        {
          totalCases: cases.length,
          totalProcessingMs: totalMs,
          avgProcessingMsPerDoc: Math.round(totalMs / Math.max(1, cases.length)),
          avgCer,
          avgWer,
          charAccuracyPct: Math.round((1 - avgCer) * 100),
          classificationAccuracyPct: Math.round((clsCorrect / Math.max(1, clsTotal)) * 100),
          fieldExtractionAccuracyPct: Math.round((fieldCorrect / Math.max(1, fieldTotal)) * 100),
          tamperDetectionRatePct: Math.round((tamperDetected / Math.max(1, tamperTotal)) * 100),
          nonDocDetectionRatePct: Math.round((nonDocCaught / Math.max(1, nonDocTotal)) * 100),
          confidenceCalibrationMae: ece,
          results
        },
        null,
        2
      )
    );
  } finally {
    await shutdownOcrWorkers().catch(() => {});
    await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
