import db from '../../database/database.js';
import { isPrivileged } from '../middleware/auth.js';
import { serializeDocument } from '../utils/formatters.js';

export function globalSearch(req, res, next) {
  try {
    const q = (req.query.q || '').trim().toLowerCase();
    if (!q) {
      return res.json({ query: '', results: [] });
    }

    const term = `%${q}%`;
    const conditions = [
      `(LOWER(d.original_name) LIKE ? OR LOWER(d.doc_type) LIKE ? OR LOWER(COALESCE(sr.extracted_text, '')) LIKE ? OR LOWER(COALESCE(sr.summary, '')) LIKE ?)`
    ];
    const params = [term, term, term, term];

    if (!isPrivileged(req.user)) {
      conditions.push('d.owner_id = ?');
      params.push(req.user.id);
    }

    const rows = db
      .prepare(`
        SELECT
          d.*,
          u.name AS owner_name,
          u.email AS owner_email,
          sr.id AS sr_id,
          sr.status AS sr_status,
          sr.confidence_score,
          sr.extracted_text,
          sr.findings,
          sr.summary,
          sr.screened_at
        FROM documents d
        LEFT JOIN users u ON u.id = d.owner_id
        LEFT JOIN screening_results sr ON sr.document_id = d.id
        WHERE ${conditions.join(' AND ')}
        ORDER BY d.uploaded_at DESC
        LIMIT 20
      `)
      .all(...params);

    const results = rows.map((row) => {
      const screeningRow = row.sr_id
        ? {
            id: row.sr_id,
            document_id: row.id,
            status: row.sr_status,
            confidence_score: row.confidence_score,
            extracted_text: row.extracted_text,
            findings: row.findings,
            summary: row.summary,
            screened_at: row.screened_at
          }
        : null;
      return serializeDocument(row, screeningRow, []);
    });

    return res.json({ query: q, results });
  } catch (err) {
    return next(err);
  }
}
