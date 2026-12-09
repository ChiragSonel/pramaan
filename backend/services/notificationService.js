import crypto from 'node:crypto';
import db from '../../database/database.js';

export function createNotification({ userId, documentId = null, title, message, type = 'info' }) {
  try {
    const id = `ntf-${crypto.randomUUID()}`;
    db.prepare(`
      INSERT INTO notifications (id, user_id, document_id, title, message, type, is_read, created_at)
      VALUES (?, ?, ?, ?, ?, ?, 0, ?)
    `).run(id, userId, documentId, title, message, type, new Date().toISOString());
    return id;
  } catch (err) {
    console.error('[Notification Error]:', err?.message || err);
    return null;
  }
}

export function notifyPrivilegedReviewers({ documentId, title, message, type = 'warning', excludeUserId = null }) {
  try {
    const admins = db.prepare(`SELECT id FROM users WHERE role IN ('admin', 'reviewer')`).all();
    for (const admin of admins) {
      if (excludeUserId && admin.id === excludeUserId) continue;
      createNotification({
        userId: admin.id,
        documentId,
        title,
        message,
        type
      });
    }
  } catch (err) {
    console.error('[NotifyReviewers Error]:', err?.message || err);
  }
}
