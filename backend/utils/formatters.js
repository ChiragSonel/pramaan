export function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB';
  if (bytes < 1024 * 1024) {
    return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function sanitizeUser(row) {
  if (!row) return null;
  let prefs = {};
  try {
    prefs = typeof row.notification_prefs === 'string'
      ? JSON.parse(row.notification_prefs)
      : row.notification_prefs || {};
  } catch {
    prefs = {};
  }

  return {
    id: row.id,
    name: row.name,
    email: row.email,
    role: row.role,
    roleName: row.role === 'admin' || row.role === 'reviewer' ? 'Administrative Officer' : 'User',
    authProvider: row.auth_provider || 'credentials',
    providerUserId: row.provider_user_id || null,
    avatarUrl: row.avatar_url || null,
    avatar: row.name ? row.name[0].toUpperCase() : 'U',
    themeMode: row.theme_mode || 'light',
    notificationPrefs: prefs,
    createdAt: row.created_at
  };
}

export function safeJsonParse(raw, fallback) {
  try {
    return typeof raw === 'string' ? JSON.parse(raw) : raw ?? fallback;
  } catch {
    return fallback;
  }
}

export function serializeDocument(docRow, screeningRow = null, reviewRows = [], ownerRow = null) {
  if (!docRow) return null;
  const findings = screeningRow ? safeJsonParse(screeningRow.findings, []) : [];
  const fileKind =
    docRow.mime_type === 'application/pdf'
      ? 'PDF'
      : docRow.mime_type === 'image/png'
      ? 'PNG'
      : 'JPG';

  return {
    id: docRow.id,
    ownerId: docRow.owner_id,
    ownerName: ownerRow?.name || docRow.owner_name || 'User',
    ownerEmail: ownerRow?.email || docRow.owner_email || '',
    originalName: docRow.original_name,
    mimeType: docRow.mime_type,
    size: docRow.size,
    sizeFormatted: formatBytes(docRow.size),
    fileKind,
    docType: docRow.doc_type,
    status: docRow.status,
    uploadedAt: docRow.uploaded_at,
    screening: screeningRow
      ? {
          id: screeningRow.id,
          documentId: screeningRow.document_id,
          status: screeningRow.status,
          confidenceScore: screeningRow.confidence_score,
          extractedText: screeningRow.extracted_text,
          findings,
          summary: screeningRow.summary,
          screenedAt: screeningRow.screened_at
        }
      : null,
    reviews: (reviewRows || []).map((r) => ({
      id: r.id,
      documentId: r.document_id,
      reviewerId: r.reviewer_id,
      reviewerName: r.reviewer_name || 'Officer',
      decision: r.decision,
      comment: r.comment,
      reviewedAt: r.reviewed_at
    }))
  };
}
