import db from '../../database/database.js';
import { isPrivileged } from '../middleware/auth.js';
import { safeJsonParse, serializeDocument } from '../utils/formatters.js';
import { generateCsvReport, streamPdfReport } from '../services/reportService.js';
import { writeAuditLog } from '../services/auditService.js';

function queryReportDocuments(user, from, to) {
  const conditions = [];
  const params = [];

  if (!isPrivileged(user)) {
    conditions.push('d.owner_id = ?');
    params.push(user.id);
  }
  if (from) {
    conditions.push('d.uploaded_at >= ?');
    params.push(from.includes('T') ? from : `${from}T00:00:00.000Z`);
  }
  if (to) {
    conditions.push('d.uploaded_at <= ?');
    params.push(to.includes('T') ? to : `${to}T23:59:59.999Z`);
  }

  const whereSql = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

  return db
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
      ${whereSql}
      ORDER BY d.uploaded_at DESC
    `)
    .all(...params);
}

export function getReportsSummary(req, res, next) {
  try {
    const { from = '', to = '' } = req.query;
    const rows = queryReportDocuments(req.user, from, to);

    const total = rows.length;
    const passed = rows.filter((r) => r.status === 'passed').length;
    const review = rows.filter((r) => r.status === 'review').length;
    const rejected = rows.filter((r) => r.status === 'rejected').length;
    const pending = rows.filter((r) => r.status === 'pending' || r.status === 'processing').length;

    const evaluatedTotal = Math.max(1, passed + review + rejected);
    const donutBreakdown = {
      passed: Math.round((passed / evaluatedTotal) * 100),
      needsReview: Math.round((review / evaluatedTotal) * 100),
      rejected: Math.round((rejected / evaluatedTotal) * 100)
    };

    // Aggregate common issues from findings JSON
    const issueMap = new Map();
    for (const r of rows) {
      const findings = safeJsonParse(r.findings, []);
      for (const f of findings) {
        const key = f.issue || 'Unspecified finding';
        issueMap.set(key, (issueMap.get(key) || 0) + 1);
      }
    }

    const palette = ['#6366f1', '#3b82f6', '#0ea5e9', '#a855f7'];
    const commonIssues = Array.from(issueMap.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 4)
      .map(([label, count], idx) => ({
        label,
        count,
        color: palette[idx % palette.length]
      }));

    // Daily trend over last 7 days (or filtered dates)
    const trendBuckets = [];
    const trendMap = new Map();
    for (let i = 6; i >= 0; i--) {
      const d = new Date();
      d.setUTCDate(d.getUTCDate() - i);
      const isoDay = d.toISOString().slice(0, 10);
      const label = d.toLocaleDateString('en-US', { month: 'short', day: '2-digit', timeZone: 'UTC' });
      const b = { date: label, count: 0 };
      trendBuckets.push(b);
      trendMap.set(isoDay, b);
    }
    for (const r of rows) {
      const dayKey = String(r.uploaded_at || '').slice(0, 10);
      if (trendMap.has(dayKey)) {
        trendMap.get(dayKey).count += 1;
      }
    }

    const documents = rows.map((row) => {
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

    res.json({
      summary: {
        total,
        passed,
        review,
        rejected,
        pending,
        donutBreakdown,
        commonIssues,
        trend: trendBuckets
      },
      documents
    });
  } catch (err) {
    next(err);
  }
}

export function exportReports(req, res, next) {
  try {
    const { format = 'csv', from = '', to = '' } = req.query;
    const rows = queryReportDocuments(req.user, from, to);

    writeAuditLog({
      userId: req.user.id,
      action: 'REPORT_EXPORT',
      targetType: 'report',
      metadata: { format, from, to, recordCount: rows.length }
    });

    if (format === 'pdf') {
      return streamPdfReport(res, rows, { from, to, actorName: req.user.name });
    }

    const csv = generateCsvReport(rows);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="PRAMAAN_Screening_Report.csv"');
    return res.send(csv);
  } catch (err) {
    return next(err);
  }
}
