import db from '../../database/database.js';
import { AppError } from '../utils/errors.js';
import { isPrivileged } from '../middleware/auth.js';
import { serializeDocument } from '../utils/formatters.js';
import { enqueueScreening } from '../services/screeningService.js';
import { writeAuditLog } from '../services/auditService.js';

export function getScreeningByDocument(req, res, next) {
  try {
    const { documentId } = req.params;
    const docRow = db
      .prepare(`
        SELECT d.*, u.name AS owner_name, u.email AS owner_email
        FROM documents d
        LEFT JOIN users u ON u.id = d.owner_id
        WHERE d.id = ?
      `)
      .get(documentId);

    if (!docRow) {
      throw new AppError('Document not found', 404, 'DOCUMENT_NOT_FOUND');
    }

    if (!isPrivileged(req.user) && docRow.owner_id !== req.user.id) {
      throw new AppError('You do not have permission to view this screening result', 403, 'FORBIDDEN');
    }

    const screeningRow = db.prepare('SELECT * FROM screening_results WHERE document_id = ?').get(documentId);
    const reviewRows = db
      .prepare(`
        SELECT r.*, u.name AS reviewer_name
        FROM reviews r
        LEFT JOIN users u ON u.id = r.reviewer_id
        WHERE r.document_id = ?
        ORDER BY r.reviewed_at DESC
      `)
      .all(documentId);

    const document = serializeDocument(docRow, screeningRow, reviewRows);

    res.json({
      status: document.status,
      document,
      screening: document.screening
    });
  } catch (err) {
    next(err);
  }
}

export function rescreenDocument(req, res, next) {
  try {
    const { documentId } = req.params;
    const docRow = db.prepare('SELECT * FROM documents WHERE id = ?').get(documentId);

    if (!docRow) {
      throw new AppError('Document not found', 404, 'DOCUMENT_NOT_FOUND');
    }

    if (!isPrivileged(req.user) && docRow.owner_id !== req.user.id) {
      throw new AppError('You do not have permission to rescreen this document', 403, 'FORBIDDEN');
    }

    const documentTypeHint = typeof req.body?.documentTypeHint === 'string' ? req.body.documentTypeHint.trim() : '';
    if (documentTypeHint) {
      db.prepare(`UPDATE documents SET status = 'processing', doc_type_hint = ? WHERE id = ?`).run(
        documentTypeHint,
        documentId
      );
    } else {
      db.prepare(`UPDATE documents SET status = 'processing' WHERE id = ?`).run(documentId);
    }

    writeAuditLog({
      userId: req.user.id,
      action: 'RESCREEN_REQUEST',
      targetType: 'document',
      targetId: documentId,
      metadata: { originalName: docRow.original_name, documentTypeHint: documentTypeHint || null }
    });

    enqueueScreening(documentId, req.user.id);

    res.status(202).json({
      ok: true,
      documentId,
      status: 'processing'
    });
  } catch (err) {
    next(err);
  }
}
