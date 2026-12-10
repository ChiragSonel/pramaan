import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import db from './database.js';
import { initSchema } from './schema.js';
import { seedMockTeamRecords } from './seedMockRecords.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const requireFromBackend = createRequire(new URL('../backend/package.json', import.meta.url));
const dotenv = requireFromBackend('dotenv');
const bcrypt = requireFromBackend('bcrypt');
const PDFDocument = requireFromBackend('pdfkit');

dotenv.config({ path: path.join(__dirname, '..', 'backend', '.env') });
const uploadsDir = path.resolve(
  path.join(__dirname, '..', 'backend'),
  process.env.UPLOAD_DIR || './uploads'
);

fs.mkdirSync(uploadsDir, { recursive: true });

function daysAgoIso(days, hour = 10, minute = 30) {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() - days);
  d.setUTCHours(hour, minute, 0, 0);
  return d.toISOString();
}

function createSamplePdf(filePath, title, bodyLines) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ margin: 50 });
    const stream = fs.createWriteStream(filePath);
    doc.pipe(stream);
    doc.fontSize(18).text(title, { underline: true });
    doc.moveDown();
    doc.fontSize(11);
    for (const line of bodyLines) {
      doc.text(line);
      doc.moveDown(0.4);
    }
    doc.end();
    stream.on('finish', resolve);
    stream.on('error', reject);
  });
}

async function seed() {
  initSchema();

  const existingUsers = db.prepare('SELECT COUNT(*) AS cnt FROM users').get();
  if (existingUsers.cnt > 0) {
    // Clear and re-seed deterministically when `npm run seed` is executed
    db.exec(`
      DELETE FROM notifications;
      DELETE FROM audit_logs;
      DELETE FROM reviews;
      DELETE FROM screening_results;
      DELETE FROM documents;
      DELETE FROM users;
    `);
  }

  const adminId = 'usr-admin-ankit';
  const userId = 'usr-demo-ankit';

  const adminHash = await bcrypt.hash('Admin@123', 10);
  const userHash = await bcrypt.hash('User@123', 10);

  const insertUser = db.prepare(`
    INSERT INTO users (id, name, email, password_hash, role, theme_mode, created_at)
    VALUES (?, ?, ?, ?, ?, 'light', ?)
  `);

  insertUser.run(adminId, 'Ankit Patel', 'officer.ankit@pramaan.gov.in', adminHash, 'admin', daysAgoIso(30));
  insertUser.run(userId, 'Ankit Sharma', 'ankit.sharma@gmail.com', userHash, 'user', daysAgoIso(25));

  const sampleDocs = [
    {
      id: 'doc-seed-1',
      ownerId: userId,
      originalName: 'Resume_AnkitSharma.pdf',
      storedName: 'seed-resume-ankit.pdf',
      mimeType: 'application/pdf',
      docType: 'Resume',
      status: 'review',
      daysAgo: 0,
      confidenceScore: 82,
      extractedText:
        'Ankit Sharma\nSoftware Engineer\nEmail: ankit.sharma@gmail.com\nPhone: +91 98765 43210\nEducation: B.Tech - Computer Science, NIT (2020-2024)\nExperience: 2 years at TechCorp (Jan 2024 - Nov 2026)',
      findings: [
        { issue: 'Missing permanent residential address in header section', severity: 'medium' },
        { issue: 'Experience duration (2 years) slightly differs from stated start/end dates', severity: 'high' }
      ],
      summary: 'Resume parsed successfully, but address is missing and employment timeline has a minor discrepancy requiring officer review.'
    },
    {
      id: 'doc-seed-2',
      ownerId: userId,
      originalName: 'BTech_Degree_Certificate.pdf',
      storedName: 'seed-degree-cert.pdf',
      mimeType: 'application/pdf',
      docType: 'Certificate',
      status: 'passed',
      daysAgo: 1,
      confidenceScore: 97,
      extractedText:
        'National Institute of Technology\nBachelor of Technology in Computer Science\nAwarded to: Ankit Sharma\nGraduation Date: May 2024\nCertificate ID: NIT-2024-CS-8891\nVerified Registrar Signature',
      findings: [],
      summary: 'All required academic fields, seal references, and dates are valid and consistent.'
    },
    {
      id: 'doc-seed-3',
      ownerId: userId,
      originalName: 'Identity_Verification_Card.pdf',
      storedName: 'seed-id-card.pdf',
      mimeType: 'application/pdf',
      docType: 'Identity Proof',
      status: 'passed',
      daysAgo: 2,
      confidenceScore: 95,
      extractedText:
        'Government Identity Card\nName: Ankit Sharma\nDOB: 14-08-2002\nAddress: Sector 21, Gandhinagar, Gujarat\nID Number: PRM-9981-2204\nValid Through: 2034',
      findings: [],
      summary: 'Identity document is readable, non-expired, and contains all mandatory verification fields.'
    },
    {
      id: 'doc-seed-4',
      ownerId: userId,
      originalName: 'Experience_Letter_2025.pdf',
      storedName: 'seed-exp-letter.pdf',
      mimeType: 'application/pdf',
      docType: 'Employment Letter',
      status: 'pending',
      daysAgo: 0,
      confidenceScore: null,
      extractedText: '',
      findings: [],
      summary: ''
    },
    {
      id: 'doc-seed-5',
      ownerId: adminId,
      originalName: 'Vendor_Compliance_Certificate.pdf',
      storedName: 'seed-vendor-cert.pdf',
      mimeType: 'application/pdf',
      docType: 'Compliance',
      status: 'passed',
      daysAgo: 3,
      confidenceScore: 96,
      extractedText:
        'Compliance Certificate 2026\nEntity: Apex Solutions Pvt Ltd\nRegistration: U72900GJ2020PTC112233\nValid Until: 31 Dec 2027\nAuthorized Signatory Confirmed',
      findings: [],
      summary: 'Compliance document verified with high confidence and valid expiration date.'
    },
    {
      id: 'doc-seed-6',
      ownerId: adminId,
      originalName: 'Tax_Declaration_Expired.pdf',
      storedName: 'seed-tax-expired.pdf',
      mimeType: 'application/pdf',
      docType: 'Tax Form',
      status: 'rejected',
      daysAgo: 4,
      confidenceScore: 41,
      extractedText:
        'Tax Declaration Form\nApplicant: Unknown\nYear: 2021\nSignature: Missing',
      findings: [
        { issue: 'Document expired (tax year 2021 outside valid window)', severity: 'high' },
        { issue: 'Mandatory signature and official stamp missing', severity: 'critical' }
      ],
      summary: 'Rejected due to expired form template and missing mandatory signature.'
    },
    {
      id: 'doc-seed-7',
      ownerId: userId,
      originalName: 'Bank_Statement_Oct2026.pdf',
      storedName: 'seed-bank-oct.pdf',
      mimeType: 'application/pdf',
      docType: 'Financial',
      status: 'review',
      daysAgo: 5,
      confidenceScore: 71,
      extractedText:
        'Monthly Account Statement\nAccount Holder: Ankit Sharma\nPeriod: Oct 2026\nNote: Page 2 appears partially truncated.',
      findings: [
        { issue: 'Partial page truncation detected on summary totals', severity: 'high' }
      ],
      summary: 'Flagged for manual verification due to incomplete summary section.'
    },
    {
      id: 'doc-seed-8',
      ownerId: userId,
      originalName: 'Previous_Period_Transcript.pdf',
      storedName: 'seed-prev-transcript.pdf',
      mimeType: 'application/pdf',
      docType: 'Transcript',
      status: 'passed',
      daysAgo: 9,
      confidenceScore: 94,
      extractedText:
        'Academic Transcript\nStudent: Ankit Sharma\nCGPA: 8.9/10\nVerified by Controller of Examinations',
      findings: [],
      summary: 'Transcript verified without anomalies.'
    },
    {
      id: 'doc-seed-9',
      ownerId: adminId,
      originalName: 'Previous_Audit_Form.pdf',
      storedName: 'seed-prev-audit.pdf',
      mimeType: 'application/pdf',
      docType: 'Compliance',
      status: 'passed',
      daysAgo: 10,
      confidenceScore: 92,
      extractedText: 'Internal Audit Form Q3 2026\nStatus: Compliant\nOfficer: Ankit Patel',
      findings: [],
      summary: 'All internal compliance fields verified.'
    },
    {
      id: 'doc-seed-10',
      ownerId: adminId,
      originalName: 'Previous_Flagged_Claim.pdf',
      storedName: 'seed-prev-claim.pdf',
      mimeType: 'application/pdf',
      docType: 'Claim',
      status: 'review',
      daysAgo: 11,
      confidenceScore: 68,
      extractedText: 'Reimbursement Claim\nAmount: 14500\nReceipt date unclear',
      findings: [
        { issue: 'Receipt date unreadable due to low scan contrast', severity: 'medium' }
      ],
      summary: 'Requires manual confirmation of receipt date.'
    }
  ];

  const insertDoc = db.prepare(`
    INSERT INTO documents (id, owner_id, original_name, stored_name, mime_type, size, doc_type, status, uploaded_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const insertResult = db.prepare(`
    INSERT INTO screening_results (id, document_id, status, confidence_score, extracted_text, findings, summary, screened_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const insertReview = db.prepare(`
    INSERT INTO reviews (id, document_id, reviewer_id, decision, comment, reviewed_at)
    VALUES (?, ?, ?, ?, ?, ?)
  `);

  const insertAudit = db.prepare(`
    INSERT INTO audit_logs (id, user_id, action, target_type, target_id, metadata, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `);

  const insertNotif = db.prepare(`
    INSERT INTO notifications (id, user_id, document_id, title, message, type, is_read, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);

  for (const item of sampleDocs) {
    const filePath = path.join(uploadsDir, item.storedName);
    await createSamplePdf(
      filePath,
      `PRAMAAN Document: ${item.originalName}`,
      (item.extractedText || 'Pending document verification sample content.').split('\n')
    );
    const stat = fs.statSync(filePath);
    const uploadedAt = daysAgoIso(item.daysAgo, 10, 15);

    insertDoc.run(
      item.id,
      item.ownerId,
      item.originalName,
      item.storedName,
      item.mimeType,
      stat.size,
      item.docType,
      item.status,
      uploadedAt
    );

    insertAudit.run(
      `aud-up-${item.id}`,
      item.ownerId,
      'UPLOAD',
      'document',
      item.id,
      JSON.stringify({ originalName: item.originalName, docType: item.docType }),
      uploadedAt
    );

    if (item.confidenceScore !== null) {
      const resultStatus = item.status === 'passed' ? 'passed' : 'review';
      const screenedAt = daysAgoIso(item.daysAgo, 10, 20);
      insertResult.run(
        `scr-${item.id}`,
        item.id,
        resultStatus,
        item.confidenceScore,
        item.extractedText,
        JSON.stringify(item.findings),
        item.summary,
        screenedAt
      );

      insertAudit.run(
        `aud-scr-${item.id}`,
        item.ownerId,
        'SCREENING',
        'document',
        item.id,
        JSON.stringify({ status: resultStatus, confidenceScore: item.confidenceScore }),
        screenedAt
      );
    }

    if (item.status === 'rejected') {
      const reviewedAt = daysAgoIso(item.daysAgo, 11, 0);
      insertReview.run(
        `rev-${item.id}`,
        item.id,
        adminId,
        'rejected',
        'Rejected due to expired form and missing signature.',
        reviewedAt
      );
      insertAudit.run(
        `aud-rev-${item.id}`,
        adminId,
        'REVIEW',
        'document',
        item.id,
        JSON.stringify({ decision: 'rejected', comment: 'Expired form & missing signature' }),
        reviewedAt
      );
    }
  }

  // Notifications for demo user and admin
  insertNotif.run(
    `notif-${crypto.randomUUID()}`,
    userId,
    'doc-seed-1',
    'Document Flagged for Review',
    'Resume_AnkitSharma.pdf completed screening with 2 findings (Confidence: 82%).',
    'warning',
    0,
    daysAgoIso(0, 10, 25)
  );
  insertNotif.run(
    `notif-${crypto.randomUUID()}`,
    userId,
    'doc-seed-2',
    'Verification Passed',
    'BTech_Degree_Certificate.pdf passed all screening checks (Confidence: 97%).',
    'success',
    0,
    daysAgoIso(1, 10, 25)
  );
  insertNotif.run(
    `notif-${crypto.randomUUID()}`,
    adminId,
    'doc-seed-1',
    'Review Queue Updated',
    'Resume_AnkitSharma.pdf requires Administrative Officer review.',
    'warning',
    0,
    daysAgoIso(0, 10, 26)
  );
  insertNotif.run(
    `notif-${crypto.randomUUID()}`,
    adminId,
    'doc-seed-7',
    'Financial Document Flagged',
    'Bank_Statement_Oct2026.pdf was flagged for partial page truncation.',
    'warning',
    1,
    daysAgoIso(5, 11, 0)
  );

  seedMockTeamRecords({ createdBy: adminId });

  console.log('PRAMAAN database seeded successfully.');
  console.log('  Admin: officer.ankit@pramaan.gov.in / Admin@123');
  console.log('  User:  ankit.sharma@gmail.com / User@123');
}

seed().catch((err) => {
  console.error('Seed failed:', err);
  process.exit(1);
});
