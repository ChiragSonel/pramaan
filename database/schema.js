import db from './database.js';

/**
 * Initializes database tables using standard SQL types so the schema
 * can be migrated cleanly to PostgreSQL later.
 */
export function initSchema() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      email TEXT UNIQUE NOT NULL,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('user', 'reviewer', 'admin')),
      email_verified INTEGER NOT NULL DEFAULT 1,
      auth_provider TEXT NOT NULL DEFAULT 'credentials',
      provider_user_id TEXT,
      avatar_url TEXT,
      theme_mode TEXT NOT NULL DEFAULT 'light',
      notification_prefs TEXT NOT NULL DEFAULT '{"emailNotifs":true,"screeningAlerts":true,"reportReady":false,"twoFactor":true,"retentionDays":"30","dataEncryption":true,"accessLogs":true,"allowAnalytics":true}',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS oauth_accounts (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      provider TEXT NOT NULL CHECK (provider IN ('google', 'microsoft', 'github')),
      provider_user_id TEXT NOT NULL,
      email TEXT NOT NULL,
      avatar_url TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE (provider, provider_user_id),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS email_verifications (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL,
      purpose TEXT NOT NULL CHECK (purpose IN ('register', 'social')),
      provider TEXT NOT NULL DEFAULT 'credentials',
      code_hash TEXT NOT NULL,
      attempts INTEGER NOT NULL DEFAULT 0,
      expires_at TEXT NOT NULL,
      used INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS documents (
      id TEXT PRIMARY KEY,
      owner_id TEXT NOT NULL,
      original_name TEXT NOT NULL,
      stored_name TEXT NOT NULL,
      mime_type TEXT NOT NULL,
      size INTEGER NOT NULL,
      doc_type TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'processing', 'passed', 'review', 'rejected')),
      uploaded_at TEXT NOT NULL,
      FOREIGN KEY (owner_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS screening_results (
      id TEXT PRIMARY KEY,
      document_id TEXT UNIQUE NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('passed', 'review')),
      confidence_score INTEGER NOT NULL CHECK (confidence_score >= 0 AND confidence_score <= 100),
      extracted_text TEXT NOT NULL DEFAULT '',
      findings TEXT NOT NULL DEFAULT '[]',
      summary TEXT NOT NULL DEFAULT '',
      detected_category TEXT NOT NULL DEFAULT 'General',
      detected_doc_type TEXT NOT NULL DEFAULT 'General Document',
      extraction_confidence INTEGER,
      extracted_metadata TEXT NOT NULL DEFAULT '{}',
      format_validation_status TEXT,
      format_validation_json TEXT NOT NULL DEFAULT '{}',
      mock_match_status TEXT,
      mock_match_json TEXT NOT NULL DEFAULT '{}',
      screened_at TEXT NOT NULL,
      FOREIGN KEY (document_id) REFERENCES documents(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS mock_records (
      id TEXT PRIMARY KEY,
      record_source TEXT NOT NULL DEFAULT 'MOCK_TEAM_DB' CHECK (record_source = 'MOCK_TEAM_DB'),
      is_mock INTEGER NOT NULL DEFAULT 1 CHECK (is_mock = 1),
      document_category TEXT NOT NULL,
      document_type TEXT NOT NULL,
      document_number_hash TEXT NOT NULL,
      document_number_masked TEXT NOT NULL,
      document_number_last4 TEXT NOT NULL DEFAULT '',
      holder_name TEXT NOT NULL,
      date_of_birth TEXT,
      issue_date TEXT,
      expiry_date TEXT,
      extra_fields TEXT NOT NULL DEFAULT '{}',
      member_group TEXT NOT NULL DEFAULT 'Team Member',
      notes TEXT NOT NULL DEFAULT '',
      created_by TEXT,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE (document_type, document_number_hash),
      FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS format_validation_results (
      id TEXT PRIMARY KEY,
      document_id TEXT NOT NULL,
      screening_result_id TEXT,
      status TEXT NOT NULL CHECK (status IN (
        'FORMAT CONSISTENT',
        'FORMAT MISMATCH',
        'SUSPICIOUS',
        'INCOMPLETE',
        'UNKNOWN DOCUMENT',
        'MANUAL REVIEW REQUIRED'
      )),
      document_category TEXT NOT NULL,
      document_type TEXT NOT NULL,
      confidence_score INTEGER NOT NULL CHECK (confidence_score >= 0 AND confidence_score <= 100),
      checks_json TEXT NOT NULL DEFAULT '{}',
      summary TEXT NOT NULL DEFAULT '',
      validated_at TEXT NOT NULL,
      FOREIGN KEY (document_id) REFERENCES documents(id) ON DELETE CASCADE,
      FOREIGN KEY (screening_result_id) REFERENCES screening_results(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS mock_match_results (
      id TEXT PRIMARY KEY,
      document_id TEXT NOT NULL,
      screening_result_id TEXT,
      mock_record_id TEXT,
      existence_status TEXT NOT NULL CHECK (existence_status IN (
        'RECORD FOUND',
        'RECORD NOT FOUND',
        'INSUFFICIENT DATA',
        'DATABASE CHECK UNAVAILABLE'
      )),
      detail_status TEXT NOT NULL CHECK (detail_status IN (
        'DETAILS MATCH',
        'DETAILS MISMATCH',
        'RECORD NOT FOUND',
        'INSUFFICIENT DATA',
        'DATABASE CHECK UNAVAILABLE'
      )),
      matched_fields TEXT NOT NULL DEFAULT '[]',
      explanation TEXT NOT NULL DEFAULT '',
      disclaimer TEXT NOT NULL DEFAULT 'Compared strictly against PRAMAAN internal mock/test database — not an official government database.',
      matched_at TEXT NOT NULL,
      FOREIGN KEY (document_id) REFERENCES documents(id) ON DELETE CASCADE,
      FOREIGN KEY (screening_result_id) REFERENCES screening_results(id) ON DELETE CASCADE,
      FOREIGN KEY (mock_record_id) REFERENCES mock_records(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS reviews (
      id TEXT PRIMARY KEY,
      document_id TEXT NOT NULL,
      reviewer_id TEXT NOT NULL,
      decision TEXT NOT NULL CHECK (decision IN ('passed', 'rejected')),
      comment TEXT NOT NULL DEFAULT '',
      reviewed_at TEXT NOT NULL,
      FOREIGN KEY (document_id) REFERENCES documents(id) ON DELETE CASCADE,
      FOREIGN KEY (reviewer_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS audit_logs (
      id TEXT PRIMARY KEY,
      user_id TEXT,
      action TEXT NOT NULL,
      target_type TEXT NOT NULL,
      target_id TEXT,
      metadata TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS notifications (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      document_id TEXT,
      title TEXT NOT NULL,
      message TEXT NOT NULL,
      type TEXT NOT NULL DEFAULT 'info',
      is_read INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (document_id) REFERENCES documents(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_documents_owner ON documents(owner_id);
    CREATE INDEX IF NOT EXISTS idx_documents_status ON documents(status);
    CREATE INDEX IF NOT EXISTS idx_documents_uploaded_at ON documents(uploaded_at);
    CREATE INDEX IF NOT EXISTS idx_audit_logs_user ON audit_logs(user_id);
    CREATE INDEX IF NOT EXISTS idx_audit_logs_created_at ON audit_logs(created_at);
    CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications(user_id);
    CREATE INDEX IF NOT EXISTS idx_email_verifications_lookup ON email_verifications(email, purpose, used);
    CREATE INDEX IF NOT EXISTS idx_oauth_accounts_user ON oauth_accounts(user_id);
    CREATE INDEX IF NOT EXISTS idx_mock_records_lookup ON mock_records(document_type, document_number_hash, is_active);
    CREATE INDEX IF NOT EXISTS idx_mock_records_category ON mock_records(document_category, is_active);
    CREATE INDEX IF NOT EXISTS idx_format_validation_doc ON format_validation_results(document_id, validated_at DESC);
    CREATE INDEX IF NOT EXISTS idx_mock_match_doc ON mock_match_results(document_id, matched_at DESC);
  `);

  // Safe migrations for existing SQLite DBs missing newer user columns
  const cols = db.prepare(`PRAGMA table_info(users)`).all();
  const colNames = new Set(cols.map((c) => c.name));
  if (!colNames.has('email_verified')) {
    db.exec(`ALTER TABLE users ADD COLUMN email_verified INTEGER NOT NULL DEFAULT 1;`);
  }
  if (!colNames.has('auth_provider')) {
    db.exec(`ALTER TABLE users ADD COLUMN auth_provider TEXT NOT NULL DEFAULT 'credentials';`);
  }
  if (!colNames.has('provider_user_id')) {
    db.exec(`ALTER TABLE users ADD COLUMN provider_user_id TEXT;`);
  }
  if (!colNames.has('avatar_url')) {
    db.exec(`ALTER TABLE users ADD COLUMN avatar_url TEXT;`);
  }

  // Safe migrations for screening_results universal metadata & dual verification columns
  const scrCols = db.prepare(`PRAGMA table_info(screening_results)`).all();
  const scrColNames = new Set(scrCols.map((c) => c.name));
  if (!scrColNames.has('detected_category')) {
    db.exec(`ALTER TABLE screening_results ADD COLUMN detected_category TEXT NOT NULL DEFAULT 'General';`);
  }
  if (!scrColNames.has('detected_doc_type')) {
    db.exec(`ALTER TABLE screening_results ADD COLUMN detected_doc_type TEXT NOT NULL DEFAULT 'General Document';`);
  }
  if (!scrColNames.has('extraction_confidence')) {
    db.exec(`ALTER TABLE screening_results ADD COLUMN extraction_confidence INTEGER;`);
  }
  if (!scrColNames.has('extracted_metadata')) {
    db.exec(`ALTER TABLE screening_results ADD COLUMN extracted_metadata TEXT NOT NULL DEFAULT '{}';`);
  }
  if (!scrColNames.has('format_validation_status')) {
    db.exec(`ALTER TABLE screening_results ADD COLUMN format_validation_status TEXT;`);
  }
  if (!scrColNames.has('format_validation_json')) {
    db.exec(`ALTER TABLE screening_results ADD COLUMN format_validation_json TEXT NOT NULL DEFAULT '{}';`);
  }
  if (!scrColNames.has('mock_match_status')) {
    db.exec(`ALTER TABLE screening_results ADD COLUMN mock_match_status TEXT;`);
  }
  if (!scrColNames.has('mock_match_json')) {
    db.exec(`ALTER TABLE screening_results ADD COLUMN mock_match_json TEXT NOT NULL DEFAULT '{}';`);
  }

  // Safe migrations for two-sided (front + back) documents and optional user type hint
  const docCols = db.prepare(`PRAGMA table_info(documents)`).all();
  const docColNames = new Set(docCols.map((c) => c.name));
  if (!docColNames.has('back_stored_name')) {
    db.exec(`ALTER TABLE documents ADD COLUMN back_stored_name TEXT;`);
  }
  if (!docColNames.has('back_original_name')) {
    db.exec(`ALTER TABLE documents ADD COLUMN back_original_name TEXT;`);
  }
  if (!docColNames.has('back_mime_type')) {
    db.exec(`ALTER TABLE documents ADD COLUMN back_mime_type TEXT;`);
  }
  if (!docColNames.has('back_size')) {
    db.exec(`ALTER TABLE documents ADD COLUMN back_size INTEGER;`);
  }
  if (!docColNames.has('doc_type_hint')) {
    db.exec(`ALTER TABLE documents ADD COLUMN doc_type_hint TEXT;`);
  }
}
