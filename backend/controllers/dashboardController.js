import db from '../../database/database.js';
import { isPrivileged } from '../middleware/auth.js';
import { serializeDocument } from '../utils/formatters.js';

function computePctChange(current, previous) {
  if (previous === 0 && current === 0) return 0;
  if (previous === 0) return 100;
  return Math.round(((current - previous) / previous) * 100);
}

export function getDashboardStats(req, res, next) {
  try {
    const scopeSql = isPrivileged(req.user) ? '' : 'WHERE owner_id = ?';
    const scopeParams = isPrivileged(req.user) ? [] : [req.user.id];

    const allCounts = db
      .prepare(`
        SELECT
          COUNT(*) AS total,
          SUM(CASE WHEN status IN ('passed', 'rejected') THEN 1 ELSE 0 END) AS screened,
          SUM(CASE WHEN status IN ('pending', 'processing') THEN 1 ELSE 0 END) AS pending,
          SUM(CASE WHEN status = 'review' THEN 1 ELSE 0 END) AS flagged
        FROM documents
        ${scopeSql}
      `)
      .get(...scopeParams);

    const now = Date.now();
    const currentStart = new Date(now - 7 * 24 * 60 * 60 * 1000).toISOString();
    const prevStart = new Date(now - 14 * 24 * 60 * 60 * 1000).toISOString();

    const ownerAnd = isPrivileged(req.user) ? '' : 'AND owner_id = ?';

    const currentWindow = db
      .prepare(`
        SELECT
          COUNT(*) AS total,
          SUM(CASE WHEN status IN ('passed', 'rejected') THEN 1 ELSE 0 END) AS screened,
          SUM(CASE WHEN status IN ('pending', 'processing') THEN 1 ELSE 0 END) AS pending,
          SUM(CASE WHEN status = 'review' THEN 1 ELSE 0 END) AS flagged
        FROM documents
        WHERE uploaded_at >= ? ${ownerAnd}
      `)
      .get(currentStart, ...scopeParams);

    const prevWindow = db
      .prepare(`
        SELECT
          COUNT(*) AS total,
          SUM(CASE WHEN status IN ('passed', 'rejected') THEN 1 ELSE 0 END) AS screened,
          SUM(CASE WHEN status IN ('pending', 'processing') THEN 1 ELSE 0 END) AS pending,
          SUM(CASE WHEN status = 'review' THEN 1 ELSE 0 END) AS flagged
        FROM documents
        WHERE uploaded_at >= ? AND uploaded_at < ? ${ownerAnd}
      `)
      .get(prevStart, currentStart, ...scopeParams);

    res.json({
      total: allCounts?.total || 0,
      screened: allCounts?.screened || 0,
      pending: allCounts?.pending || 0,
      flagged: allCounts?.flagged || 0,
      changes: {
        total: computePctChange(currentWindow?.total || 0, prevWindow?.total || 0),
        screened: computePctChange(currentWindow?.screened || 0, prevWindow?.screened || 0),
        pending: computePctChange(currentWindow?.pending || 0, prevWindow?.pending || 0),
        flagged: computePctChange(currentWindow?.flagged || 0, prevWindow?.flagged || 0)
      }
    });
  } catch (err) {
    next(err);
  }
}

export function getDashboardActivity(req, res, next) {
  try {
    const scopeSql = isPrivileged(req.user) ? '' : 'WHERE owner_id = ?';
    const scopeParams = isPrivileged(req.user) ? [] : [req.user.id];

    const rows = db
      .prepare(`SELECT status, uploaded_at FROM documents ${scopeSql}`)
      .all(...scopeParams);

    // Build last 7 days buckets in UTC YYYY-MM-DD
    const buckets = [];
    const bucketMap = new Map();

    for (let i = 6; i >= 0; i--) {
      const d = new Date();
      d.setUTCDate(d.getUTCDate() - i);
      const isoDay = d.toISOString().slice(0, 10);
      const label = d.toLocaleDateString('en-US', { month: 'short', day: '2-digit', timeZone: 'UTC' });
      const entry = { date: label, isoDate: isoDay, passed: 0, review: 0, pending: 0 };
      buckets.push(entry);
      bucketMap.set(isoDay, entry);
    }

    for (const row of rows) {
      const dayKey = String(row.uploaded_at || '').slice(0, 10);
      const bucket = bucketMap.get(dayKey);
      if (!bucket) continue;

      if (row.status === 'passed') bucket.passed += 1;
      else if (row.status === 'review' || row.status === 'rejected') bucket.review += 1;
      else bucket.pending += 1;
    }

    res.json({ activity: buckets });
  } catch (err) {
    next(err);
  }
}

export function getDashboardRecent(req, res, next) {
  try {
    const scopeSql = isPrivileged(req.user) ? '' : 'WHERE d.owner_id = ?';
    const scopeParams = isPrivileged(req.user) ? [] : [req.user.id];

    const rows = db
      .prepare(`
        SELECT d.*, u.name AS owner_name, u.email AS owner_email
        FROM documents d
        LEFT JOIN users u ON u.id = d.owner_id
        ${scopeSql}
        ORDER BY d.uploaded_at DESC
        LIMIT 5
      `)
      .all(...scopeParams);

    const documents = rows.map((row) => {
      const screeningRow = db.prepare('SELECT * FROM screening_results WHERE document_id = ?').get(row.id);
      return serializeDocument(row, screeningRow, []);
    });

    res.json({ documents });
  } catch (err) {
    next(err);
  }
}
