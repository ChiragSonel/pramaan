import crypto from 'node:crypto';
import db from './database.js';
import { initSchema } from './schema.js';
import {
  canonicalizeDocType,
  normalizeIdentifier,
  hashDocumentNumber,
  maskIdentifier
} from '../backend/services/mockRecordService.js';

/**
 * Fictional team test records strictly marked MOCK_TEAM_DB for Dual Verification testing.
 * Safe to run repeatedly: upserts mock records without deleting any existing users or uploaded documents.
 */
export const SAMPLE_TEAM_MOCK_RECORDS = [
  {
    documentCategory: 'Identity',
    documentType: 'PAN Card',
    documentNumber: 'PRMPN1001A',
    holderName: 'Chirag Sonel',
    dateOfBirth: '28/09/2007',
    issueDate: '12/01/2022',
    memberGroup: 'Team Member A',
    notes: 'Fictional project team member test PAN record'
  },
  {
    documentCategory: 'Identity',
    documentType: 'Aadhaar Card',
    documentNumber: '910022003301',
    holderName: 'Riya Deshmukh',
    dateOfBirth: '22/09/2002',
    issueDate: '18/05/2018',
    memberGroup: 'Team Member B',
    notes: 'Fictional project team member test Aadhaar record'
  },
  {
    documentCategory: 'Identity',
    documentType: 'Passport',
    documentNumber: 'P9012345',
    holderName: 'Karan Solanki',
    dateOfBirth: '11/03/2001',
    issueDate: '10/08/2023',
    expiryDate: '09/08/2033',
    memberGroup: 'Team Member C',
    notes: 'Fictional project team member test Passport record'
  },
  {
    documentCategory: 'Educational',
    documentType: 'Mark Sheet',
    documentNumber: 'PRME2025004',
    holderName: 'Sneha Kulkarni',
    extraFields: {
      institutionName: 'Gujarat Technological University',
      course: 'B.E. Computer Engineering',
      passingYear: '2025'
    },
    memberGroup: 'Team Member D',
    notes: 'Fictional project team member test Mark Sheet record'
  },
  {
    documentCategory: 'Identity',
    documentType: 'Aadhaar Card',
    documentNumber: '2572 3814 3868',
    holderName: 'Ankit Patel',
    dateOfBirth: '22/09/2002',
    issueDate: '18/05/2018',
    memberGroup: 'Team Member B',
    notes: 'Fictional project team member test Aadhaar record'
  },
  {
    documentCategory: 'Identity',
    documentType: 'Aadhaar Card',
    documentNumber: '2572 3814 3868',
    holderName: 'Chirag Sonel',
    dateOfBirth: '29/09/2007',
    issueDate: '18/05/2018',
    memberGroup: 'Team Member B',
    notes: 'Fictional project team member test Aadhaar record'
  },
    {
    documentCategory: 'Identity',
    documentType: 'Aadhaar Card',
    documentNumber: '3326 1103 5863',
    holderName: 'Anish Joshi',
    dateOfBirth: '10/04/2006',
    issueDate: '26/08/2011',
    memberGroup: 'Team Member B',
    notes: 'Fictional project team member test Aadhaar record'
  },
  {
    documentCategory: 'Identity',
    documentType: 'PAN Card',
    documentNumber: 'CZUPJ5448N',
    holderName: 'ramadhir singh',
    dateOfBirth: '10/04/2006',
    issueDate: '12/01/2022',
    memberGroup: 'Team Member A',
    notes: 'Fictional project team member test PAN record'
  },
  { documentCategory: 'Identity',
    documentType: 'PAN Card',
    documentNumber: 'IMNPP4023F',
    holderName: 'Pranjal Patidar',
    dateOfBirth: '29/09/2006',
    issueDate: '12/01/2022',
    memberGroup: 'Team Member A',
    notes: 'Fictional project team member test PAN record'
  },
  {documentCategory: 'Identity',
    documentType: 'Aadhaar Card',
    documentNumber: '6877 8997 6121 ',
    holderName: 'Pranjal Patidar',
    dateOfBirth: '29/09/2006',
    issueDate: '26/08/2011',
    memberGroup: 'Team Member B',
    notes: 'Fictional project team member test Aadhaar record'
  }
];

export function seedMockTeamRecords({ createdBy = null } = {}) {
  initSchema();
  const now = new Date().toISOString();
  let inserted = 0;
  let skipped = 0;

  for (const item of SAMPLE_TEAM_MOCK_RECORDS) {
    const docType = canonicalizeDocType(item.documentType);
    const norm = normalizeIdentifier(item.documentNumber);
    const hash = hashDocumentNumber(docType, norm);
    const existing = db
      .prepare('SELECT id FROM mock_records WHERE document_type = ? AND document_number_hash = ?')
      .get(docType, hash);

    if (existing) {
      skipped++;
      continue;
    }

    db.prepare(`
      INSERT INTO mock_records (
        id, record_source, is_mock, document_category, document_type,
        document_number_hash, document_number_masked, document_number_last4,
        holder_name, date_of_birth, issue_date, expiry_date, extra_fields,
        member_group, notes, created_by, is_active, created_at, updated_at
      )
      VALUES (?, 'MOCK_TEAM_DB', 1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
    `).run(
      `mock-${crypto.randomUUID()}`,
      item.documentCategory,
      docType,
      hash,
      maskIdentifier(item.documentNumber),
      norm.slice(-4),
      item.holderName,
      item.dateOfBirth || null,
      item.issueDate || null,
      item.expiryDate || null,
      JSON.stringify(item.extraFields || {}),
      item.memberGroup || 'Team Member',
      item.notes || '',
      createdBy,
      now,
      now
    );
    inserted++;
  }

  return { inserted, skipped };
}

// Run standalone via `npm run seed:mock`
if (process.argv[1] && process.argv[1].endsWith('seedMockRecords.js')) {
  const result = seedMockTeamRecords();
  console.log(`Mock team database seeded cleanly (inserted: ${result.inserted}, already present: ${result.skipped}).`);
  process.exit(0);
}
