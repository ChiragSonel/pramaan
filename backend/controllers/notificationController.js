import db from '../../database/database.js';
import { AppError } from '../utils/errors.js';

export function listNotifications(req, res, next) {
  try {
    const rows = db
      .prepare(`
        SELECT * FROM notifications
        WHERE user_id = ?
        ORDER BY created_at DESC
        LIMIT 30
      `)
      .all(req.user.id);

    const notifications = rows.map((n) => ({
      id: n.id,
      userId: n.user_id,
      documentId: n.document_id,
      title: n.title,
      message: n.message,
      type: n.type,
      isRead: Boolean(n.is_read),
      createdAt: n.created_at
    }));

    const unreadCount = notifications.filter((n) => !n.isRead).length;
    res.json({ notifications, unreadCount });
  } catch (err) {
    next(err);
  }
}

export function markNotificationRead(req, res, next) {
  try {
    const { id } = req.params;
    const existing = db
      .prepare('SELECT id FROM notifications WHERE id = ? AND user_id = ?')
      .get(id, req.user.id);

    if (!existing) {
      throw new AppError('Notification not found', 404, 'NOTIFICATION_NOT_FOUND');
    }

    db.prepare('UPDATE notifications SET is_read = 1 WHERE id = ? AND user_id = ?').run(id, req.user.id);
    res.json({ ok: true, id });
  } catch (err) {
    next(err);
  }
}

export function markAllNotificationsRead(req, res, next) {
  try {
    db.prepare('UPDATE notifications SET is_read = 1 WHERE user_id = ?').run(req.user.id);
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
}
