import crypto from 'node:crypto';
import db from '../../database/database.js';

export function writeAuditLog({ userId = null, action, targetType, targetId = null, metadata = {} }) {
  try {
    db.prepare(`
      INSERT INTO audit_logs (id, user_id, action, target_type, target_id, metadata, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(
      `aud-${crypto.randomUUID()}`,
      userId,
      action,
      targetType,
      targetId,
      JSON.stringify(metadata || {}),
      new Date().toISOString()
    );
  } catch (err) {
    console.error('[AuditLog Error]:', err?.message || err);
  }
}
