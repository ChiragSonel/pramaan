import db from '../../database/database.js';
import { isPrivileged } from '../middleware/auth.js';
import { safeJsonParse } from '../utils/formatters.js';

export function listAuditLogs(req, res, next) {
  try {
    const { page = 1, limit = 20, action = '', userId = '', from = '', to = '' } = req.query;
    const conditions = [];
    const params = [];

    if (!isPrivileged(req.user)) {
      conditions.push('a.user_id = ?');
      params.push(req.user.id);
    } else if (userId) {
      conditions.push('a.user_id = ?');
      params.push(userId);
    }

    if (action) {
      conditions.push('UPPER(a.action) = ?');
      params.push(action.toUpperCase());
    }

    if (from) {
      conditions.push('a.created_at >= ?');
      params.push(from.includes('T') ? from : `${from}T00:00:00.000Z`);
    }

    if (to) {
      conditions.push('a.created_at <= ?');
      params.push(to.includes('T') ? to : `${to}T23:59:59.999Z`);
    }

    const whereSql = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

    const countRow = db
      .prepare(`SELECT COUNT(*) AS total FROM audit_logs a ${whereSql}`)
      .get(...params);

    const total = countRow?.total || 0;
    const offset = (page - 1) * limit;

    const rows = db
      .prepare(`
        SELECT a.*, u.name AS actor_name, u.role AS actor_role, u.email AS actor_email
        FROM audit_logs a
        LEFT JOIN users u ON u.id = a.user_id
        ${whereSql}
        ORDER BY a.created_at DESC
        LIMIT ? OFFSET ?
      `)
      .all(...params, limit, offset);

    const logs = rows.map((r) => ({
      id: r.id,
      userId: r.user_id,
      actorName: r.actor_name || 'System',
      actorRole: r.actor_role || 'system',
      actorEmail: r.actor_email || '',
      action: r.action,
      targetType: r.target_type,
      targetId: r.target_id,
      metadata: safeJsonParse(r.metadata, {}),
      createdAt: r.created_at
    }));

    res.json({
      logs,
      pagination: {
        total,
        page,
        limit,
        totalPages: Math.max(1, Math.ceil(total / limit))
      }
    });
  } catch (err) {
    next(err);
  }
}
