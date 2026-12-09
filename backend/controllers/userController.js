import bcrypt from 'bcrypt';
import db from '../../database/database.js';
import { AppError } from '../utils/errors.js';
import { sanitizeUser } from '../utils/formatters.js';
import { writeAuditLog } from '../services/auditService.js';

export function getMe(req, res) {
  res.json({ user: req.user });
}

export async function updateMe(req, res, next) {
  try {
    const { name, email, currentPassword, newPassword, themeMode, notificationPrefs } = req.body;
    const currentRow = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
    if (!currentRow) {
      throw new AppError('User not found', 404, 'NOT_FOUND');
    }

    const nextName = name ? name.trim() : currentRow.name;
    let nextEmail = currentRow.email;

    if (email && email.trim().toLowerCase() !== currentRow.email.toLowerCase()) {
      const normalized = email.trim().toLowerCase();
      const conflict = db
        .prepare('SELECT id FROM users WHERE LOWER(email) = ? AND id != ?')
        .get(normalized, req.user.id);
      if (conflict) {
        throw new AppError('Email address is already in use', 409, 'EMAIL_EXISTS');
      }
      nextEmail = normalized;
    }

    let nextPasswordHash = currentRow.password_hash;
    if (newPassword) {
      if (!currentPassword) {
        throw new AppError('Current password is required to set a new password', 400, 'CURRENT_PASSWORD_REQUIRED');
      }
      const matches = await bcrypt.compare(currentPassword, currentRow.password_hash);
      if (!matches) {
        throw new AppError('Current password is incorrect', 401, 'INVALID_PASSWORD');
      }
      nextPasswordHash = await bcrypt.hash(newPassword, 10);
    }

    const nextThemeMode = themeMode || currentRow.theme_mode;
    let mergedPrefs = {};
    try {
      mergedPrefs = JSON.parse(currentRow.notification_prefs || '{}');
    } catch {
      mergedPrefs = {};
    }
    if (notificationPrefs && typeof notificationPrefs === 'object') {
      mergedPrefs = { ...mergedPrefs, ...notificationPrefs };
    }

    db.prepare(`
      UPDATE users
      SET name = ?, email = ?, password_hash = ?, theme_mode = ?, notification_prefs = ?
      WHERE id = ?
    `).run(nextName, nextEmail, nextPasswordHash, nextThemeMode, JSON.stringify(mergedPrefs), req.user.id);

    const updatedRow = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);

    writeAuditLog({
      userId: req.user.id,
      action: 'PROFILE_UPDATE',
      targetType: 'user',
      targetId: req.user.id,
      metadata: {
        updatedFields: Object.keys(req.body).filter((k) => k !== 'currentPassword' && k !== 'newPassword'),
        passwordChanged: Boolean(newPassword)
      }
    });

    res.json({ user: sanitizeUser(updatedRow) });
  } catch (err) {
    next(err);
  }
}
