import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { runDualSideOcr, runEnhancedOcr } from '../services/ocrService.js';
import { extractDocumentMetadata } from '../services/metadataExtractionService.js';
import { runOfficialFormatValidation } from '../services/formatValidationService.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const BACKEND_ROOT = path.resolve(__dirname, '..');
const PY_EXE = path.join(BACKEND_ROOT, '.venv', 'Scripts', 'python.exe');

/**
 * Renders synthetic Indian document test images (clear, tilted, low-light, blurry, low-res)
 * using Pillow/OpenCV in a temp directory with exact ground-truth expectations.
 */
function renderSyntheticImages(outDir, specs) {
  const pyHelper = path.join(outDir, 'render_fixtures.py');
  const specJsonPath = path.join(outDir, 'specs.json');

  const pyCode = `
import json, math, os, sys
import cv2
import numpy as np
from PIL import Image, ImageDraw, ImageFont

with open(sys.argv[1], "r", encoding="utf-8") as f:
    specs = json.load(f)

out_dir = sys.argv[2]

def get_font(size):
    for cand in [
        r"C:\\Windows\\Fonts\\arial.ttf",
        r"C:\\Windows\\Fonts\\calibri.ttf",
        r"C:\\Windows\\Fonts\\DejaVuSans.ttf",
    ]:
        if os.path.exists(cand):
            return ImageFont.truetype(cand, size)
    return ImageFont.load_default()

def render_base(width, height, lines, header_color, draw_table=False, draw_photo=False):
    img = Image.new("RGB", (width, height), (252, 252, 250))
    draw = ImageDraw.Draw(img)
    # Header bar
    draw.rectangle([0, 0, width, int(height * 0.13)], fill=header_color)
    if draw_photo:
        px1, py1 = int(width * 0.05), int(height * 0.22)
        px2, py2 = int(width * 0.24), int(height * 0.65)
        draw.rectangle([px1, py1, px2, py2], fill=(210, 215, 225), outline=(120, 125, 140), width=2)
    if draw_table:
        tx1, ty1 = int(width * 0.06), int(height * 0.38)
        tx2, ty2 = int(width * 0.94), int(height * 0.78)
        draw.rectangle([tx1, ty1, tx2, ty2], outline=(90, 90, 100), width=2)
        for row in range(1, 5):
            yy = ty1 + int((ty2 - ty1) * row / 5)
            draw.line([tx1, yy, tx2, yy], fill=(130, 130, 140), width=1)
        for col in range(1, 4):
            xx = tx1 + int((tx2 - tx1) * col / 4)
            draw.line([xx, ty1, xx, ty2], fill=(130, 130, 140), width=1)

    y = int(height * 0.04)
    x_start = int(width * 0.28) if draw_photo else int(width * 0.06)
    for idx, line in enumerate(lines):
        is_header = idx == 0
        f = get_font(max(20, int(width * 0.028)) if is_header else max(16, int(width * 0.021)))
        color = (255, 255, 255) if is_header else (20, 22, 28)
        x = int(width * 0.06) if is_header else x_start
        draw.text((x, y), line, fill=color, font=f)
        y += int(height * (0.11 if is_header else 0.085))
    return cv2.cvtColor(np.array(img), cv2.COLOR_RGB2BGR)

def apply_condition(bgr, cond):
    if cond == "clear":
        return bgr
    if cond == "tilted":
        h, w = bgr.shape[:2]
        m = cv2.getRotationMatrix2D((w / 2.0, h / 2.0), 6.5, 0.92)
        return cv2.warpAffine(bgr, m, (w, h), borderValue=(225, 220, 210))
    if cond == "low_light":
        h, w = bgr.shape[:2]
        grad = np.linspace(0.45, 0.72, w, dtype=np.float32)[None, :, None]
        dark = np.clip(bgr.astype(np.float32) * grad - 15.0, 15, 255).astype(np.uint8)
        return dark
    if cond == "blurry":
        return cv2.GaussianBlur(bgr, (5, 5), 1.35)
    if cond == "low_res":
        h, w = bgr.shape[:2]
        small = cv2.resize(bgr, (640, max(360, int(640 * h / w))), interpolation=cv2.INTER_AREA)
        return small
    if cond == "high_res":
        h, w = bgr.shape[:2]
        return cv2.resize(bgr, (1700, max(900, int(1700 * h / w))), interpolation=cv2.INTER_CUBIC)
    return bgr

manifest = []
for item in specs:
    w, h = item.get("width", 1100), item.get("height", 700)
    cond = item.get("condition", "clear")
    front_bgr = render_base(w, h, item["frontLines"], tuple(item.get("color", [25, 55, 115])), item.get("table", False), item.get("photo", False))
    front_bgr = apply_condition(front_bgr, cond)
    front_path = os.path.join(out_dir, f"{item['id']}_front.png")
    cv2.imwrite(front_path, front_bgr)

    back_path = None
    if item.get("backLines"):
        back_bgr = render_base(w, h, item["backLines"], tuple(item.get("color", [25, 55, 115])), False, False)
        back_bgr = apply_condition(back_bgr, cond)
        back_path = os.path.join(out_dir, f"{item['id']}_back.png")
        cv2.imwrite(back_path, back_bgr)

    manifest.append({**item, "frontPath": front_path, "backPath": back_path})

print(json.dumps(manifest))
`;

  return { pyHelper, specJsonPath, pyCode };
}

function normCompare(str = '') {
  return String(str || '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

const TEST_CASES = [
  {
    id: 'aadhaar_front_clear',
    expectedCategory: 'Identity',
    expectedType: 'Aadhaar Card',
    condition: 'clear',
    photo: true,
    color: [28, 60, 120],
    frontLines: [
      'Government of India',
      'Unique Identification Authority of India',
      'Rohan Verma',
      'DOB: 14/05/1998',
      'Gender: Male',
      '4521 8832 9014'
    ],
    expectedFields: {
      fullName: 'Rohan Verma',
      dateOfBirth: '14/05/1998',
      gender: 'Male',
      documentNumber: '4521 8832 9014'
    }
  },
  {
    id: 'aadhaar_front_back_clear',
    expectedCategory: 'Identity',
    expectedType: 'Aadhaar Card',
    condition: 'clear',
    photo: true,
    color: [28, 60, 120],
    frontLines: [
      'Government of India',
      'Meera Nair',
      'DOB: 22/08/1995',
      'Gender: Female',
      '7812 3490 5621'
    ],
    backLines: [
      'Unique Identification Authority of India',
      'Address: D/O Rajesh Nair, 42 MG Road,',
      'Indiranagar, Bengaluru, Karnataka - 560038',
      '7812 3490 5621',
      'VID: 9123 4567 8901 2345'
    ],
    expectedFields: {
      fullName: 'Meera Nair',
      dateOfBirth: '22/08/1995',
      gender: 'Female',
      documentNumber: '7812 3490 5621',
      address: '560038'
    }
  },
  {
    id: 'aadhaar_masked_tilted',
    expectedCategory: 'Identity',
    expectedType: 'Aadhaar Card',
    condition: 'tilted',
    photo: true,
    frontLines: [
      'Government of India',
      'Unique Identification Authority of India',
      'Vikram Mehta',
      'DOB: 09/11/1992',
      'Gender: Male',
      'XXXX XXXX 4321'
    ],
    expectedFields: {
      fullName: 'Vikram Mehta',
      dateOfBirth: '09/11/1992',
      documentNumber: 'XXXX XXXX 4321'
    }
  },
  {
    id: 'aadhaar_back_only',
    expectedCategory: 'Identity',
    expectedType: 'Aadhaar Card',
    condition: 'clear',
    frontLines: [
      'Unique Identification Authority of India',
      'Aadhaar Card Back Side',
      'Address: S/O Suresh Kulkarni, 18 Shivaji Nagar,',
      'Pune, Maharashtra - 411005',
      '6543 2109 8765'
    ],
    expectedFields: {
      documentNumber: '6543 2109 8765',
      address: '411005'
    }
  },
  {
    id: 'pan_low_light',
    expectedCategory: 'Identity',
    expectedType: 'PAN Card',
    condition: 'low_light',
    photo: true,
    color: [45, 95, 165],
    frontLines: [
      'INCOME TAX DEPARTMENT GOVT. OF INDIA',
      'Permanent Account Number Card',
      'ABCDE1234F',
      'Name: KAVITA DESHMUKH',
      "Father's Name: PRAKASH DESHMUKH",
      'Date of Birth: 18/03/1991'
    ],
    expectedFields: {
      fullName: 'KAVITA DESHMUKH',
      documentNumber: 'ABCDE1234F',
      dateOfBirth: '18/03/1991'
    }
  },
  {
    id: 'passport_blurry',
    expectedCategory: 'Identity',
    expectedType: 'Passport',
    condition: 'blurry',
    width: 1100,
    height: 800,
    photo: true,
    color: [22, 42, 82],
    frontLines: [
      'REPUBLIC OF INDIA PASSPORT',
      'Passport No: Z4829103',
      'Name: ARJUN KAPOOR',
      'Nationality: INDIAN',
      'Date of Birth: 05/07/1994',
      'Date of Issue: 12/01/2020',
      'Date of Expiry: 11/01/2030'
    ],
    expectedFields: {
      fullName: 'ARJUN KAPOOR',
      documentNumber: 'Z4829103',
      dateOfBirth: '05/07/1994',
      expiryDate: '11/01/2030'
    }
  },
  {
    id: 'voter_id_low_res',
    expectedCategory: 'Identity',
    expectedType: 'Voter ID',
    condition: 'low_res',
    photo: true,
    frontLines: [
      'ELECTION COMMISSION OF INDIA',
      'Elector Photo Identity Card',
      'EPIC No: XYZ1234567',
      'Name: PRIYA SHARMA',
      "Father's Name: RAJESH SHARMA",
      'Gender: Female',
      'Date of Birth: 19/09/1996'
    ],
    expectedFields: {
      fullName: 'PRIYA SHARMA',
      documentNumber: 'XYZ1234567',
      gender: 'Female'
    }
  },
  {
    id: 'driving_licence_front_back',
    expectedCategory: 'Identity',
    expectedType: 'Driving Licence',
    condition: 'clear',
    photo: true,
    frontLines: [
      'UNION OF INDIA DRIVING LICENCE',
      'DL No: MH12 20190012345',
      'Name: RAHUL PATIL',
      'DOB: 04/06/1993',
      'Issue Date: 15/02/2019',
      'Valid Till: 14/02/2039'
    ],
    backLines: [
      'Class of Vehicle: MCWG, LMV',
      'Address: 102 Kothrud, Pune, Maharashtra - 411038',
      'Licensing Authority: RTO Pune'
    ],
    expectedFields: {
      fullName: 'RAHUL PATIL',
      documentNumber: 'MH12 20190012345',
      dateOfBirth: '04/06/1993',
      expiryDate: '14/02/2039',
      address: '411038'
    }
  },
  {
    id: 'tenth_marksheet_high_res',
    expectedCategory: 'Educational',
    expectedType: '10th Marksheet',
    condition: 'high_res',
    width: 1100,
    height: 1350,
    table: true,
    frontLines: [
      'CENTRAL BOARD OF SECONDARY EDUCATION',
      '10th Secondary School Examination Marks Statement',
      'Student Name: SNEHA GUPTA',
      'Roll Number: 6214098',
      'School: Delhi Public School',
      'Passing Year: 2021',
      'Percentage: 94.2%'
    ],
    expectedFields: {
      studentName: 'SNEHA GUPTA',
      rollNumber: '6214098',
      passingYear: '2021'
    }
  },
  {
    id: 'university_marksheet_tilted',
    expectedCategory: 'Educational',
    expectedType: 'University Marksheet',
    condition: 'tilted',
    width: 1100,
    height: 1350,
    table: true,
    frontLines: [
      'SAVITRIBAI PHULE PUNE UNIVERSITY',
      'Statement of Marks - Semester VI',
      'Student Name: ADITYA JOSHI',
      'Course: B.Tech Computer Engineering',
      'Roll Number: UNI2024991',
      'SGPA: 8.95',
      'Result: PASS',
      'Passing Year: 2024'
    ],
    expectedFields: {
      studentName: 'ADITYA JOSHI',
      rollNumber: 'UNI2024991',
      marksGrades: '8.95'
    }
  },
  {
    id: 'vehicle_rc_clear',
    expectedCategory: 'Transport',
    expectedType: 'Vehicle RC',
    condition: 'clear',
    table: true,
    frontLines: [
      'FORM 23A CERTIFICATE OF REGISTRATION (VEHICLE RC)',
      'Registration No: GJ01AB4567',
      'Owner Name: NIKHIL PATEL',
      'Chassis No: MA3EJKD1S00812345',
      'Engine No: K12MN7654321',
      'Registering Authority: RTO Ahmedabad',
      'Registration Date: 10/08/2022',
      'Valid Upto: 09/08/2037'
    ],
    expectedFields: {
      fullName: 'NIKHIL PATEL',
      documentNumber: 'GJ01AB4567',
      chassisNumber: 'MA3EJKD1S00812345',
      engineNumber: 'K12MN7654321'
    }
  },
  {
    id: 'bank_statement_low_light',
    expectedCategory: 'Financial',
    expectedType: 'Bank Statement',
    condition: 'low_light',
    width: 1100,
    height: 1200,
    table: true,
    frontLines: [
      'STATE BANK OF INDIA - BANK STATEMENT',
      'Account Holder Name: DEEPAK SHARMA',
      'Bank Name: State Bank of India',
      'Account Number: 309812345678',
      'Statement Period: 01/10/2025 to 31/10/2025',
      'Opening Balance: Rs. 45000.00',
      'Closing Balance: Rs. 62500.00'
    ],
    expectedFields: {
      accountHolderName: 'DEEPAK SHARMA',
      accountNumber: '5678',
      closingBalance: '62500'
    }
  },
  {
    id: 'gst_cert_clear',
    expectedCategory: 'Business',
    expectedType: 'GST Registration Certificate',
    condition: 'clear',
    width: 1100,
    height: 1300,
    frontLines: [
      'FORM GST REG-06 GST REGISTRATION CERTIFICATE',
      'Goods and Services Tax Registration',
      'Registration Number: 27AABCU9603R1ZM',
      'Legal Name: TECHVISTA SOLUTIONS PRIVATE LIMITED',
      'Business Type: Private Limited Company',
      'Issue Date: 05/04/2023',
      'Address: 301 Business Park, Mumbai - 400001'
    ],
    expectedFields: {
      entityName: 'TECHVISTA SOLUTIONS PRIVATE LIMITED',
      registrationNumber: '27AABCU9603R1ZM',
      issueDate: '05/04/2023'
    }
  }
];

async function main() {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'pramaan-suite-'));
  try {
    const { pyHelper, specJsonPath, pyCode } = renderSyntheticImages(tmpDir, TEST_CASES);
    await fs.writeFile(pyHelper, pyCode, 'utf8');
    await fs.writeFile(specJsonPath, JSON.stringify(TEST_CASES), 'utf8');

    const manifestRaw = execFileSync(PY_EXE, [pyHelper, specJsonPath, tmpDir], {
      encoding: 'utf8',
      env: { ...process.env, OPENBLAS_NUM_THREADS: '1', OMP_NUM_THREADS: '1', MKL_NUM_THREADS: '1' }
    });
    const manifest = JSON.parse(manifestRaw);

    const results = [];
    let clsPassed = 0;
    let totalExpectedFields = 0;
    let totalMatchedFields = 0;
    let processingErrors = 0;

    for (const tc of manifest) {
      try {
        const ocrRes = tc.backPath
          ? await runDualSideOcr({
              frontPath: tc.frontPath,
              frontMimeType: 'image/png',
              backPath: tc.backPath,
              backMimeType: 'image/png'
            })
          : await runEnhancedOcr(tc.frontPath, 'image/png');

        const meta = await extractDocumentMetadata({
          extractedText: ocrRes.text,
          frontText: ocrRes.frontOcrText || ocrRes.text,
          backText: ocrRes.backOcrText || '',
          ocrLines: ocrRes.lines,
          originalName: `${tc.id}.png`,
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

        const clsMatch = meta.documentType === tc.expectedType;
        if (clsMatch) clsPassed += 1;

        const fieldChecks = [];
        const missing = [];
        const incorrect = [];
        for (const [k, expectedVal] of Object.entries(tc.expectedFields || {})) {
          totalExpectedFields += 1;
          const actual = meta.fieldsMap?.[k]?.value || '';
          const ok = normCompare(actual).includes(normCompare(expectedVal)) || normCompare(expectedVal).includes(normCompare(actual));
          if (actual && ok) {
            totalMatchedFields += 1;
            fieldChecks.push({ key: k, ok: true, actual });
          } else if (!actual) {
            missing.push(k);
            fieldChecks.push({ key: k, ok: false, actual: null, expected: expectedVal });
          } else {
            incorrect.push({ key: k, expected: expectedVal, actual });
            fieldChecks.push({ key: k, ok: false, actual, expected: expectedVal });
          }
        }

        results.push({
          id: tc.id,
          condition: tc.condition,
          twoSided: Boolean(tc.backPath),
          expectedType: tc.expectedType,
          detectedType: meta.documentType,
          classificationStatus: meta.classificationStatus,
          classificationConfidence: meta.classificationConfidence,
          classificationMatch: clsMatch,
          ocrConfidence: ocrRes.ocrConfidence,
          formatStatus: fmtVal.status,
          formatRisk: fmtVal.formatRiskLevel,
          missingFields: missing,
          incorrectFields: incorrect,
          fieldChecks
        });
      } catch (err) {
        processingErrors += 1;
        results.push({
          id: tc.id,
          error: err?.message || String(err)
        });
      }
    }

    const summary = {
      totalCases: manifest.length,
      classificationCorrect: clsPassed,
      classificationAccuracyPct: Math.round((clsPassed / Math.max(1, manifest.length)) * 100),
      totalExpectedFields,
      totalMatchedFields,
      fieldExtractionAccuracyPct: Math.round((totalMatchedFields / Math.max(1, totalExpectedFields)) * 100),
      avgOcrConfidence: Math.round(
        results.reduce((a, r) => a + (Number(r.ocrConfidence) || 0), 0) / Math.max(1, results.filter((r) => r.ocrConfidence).length)
      ),
      processingErrors,
      results
    };

    console.log(JSON.stringify(summary, null, 2));
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
