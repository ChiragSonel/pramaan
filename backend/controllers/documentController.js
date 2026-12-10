import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import db from '../../database/database.js';
import { AppError } from '../utils/errors.js';
import { detectFileSignature, inferDocType } from '../utils/fileSignature.js';
import { serializeDocument } from '../utils/formatters.js';
import { isPrivileged } from '../middleware/auth.js';
import { UPLOADS_ROOT } from '../middleware/upload.js';
import { writeAuditLog } from '../services/auditService.js';
import { createNotification } from '../services/notificationService.js';
import { enqueueScreening } from '../services/screeningService.js';
import { renderPdfPagePreview } from '../services/ocrService.js';

function getDocumentWithDetails(docId) {
  const docRow = db
    .prepare(`
      SELECT d.*, u.name AS owner_name, u.email AS owner_email
      FROM documents d
      LEFT JOIN users u ON u.id = d.owner_id
      WHERE d.id = ?
    `)
    .get(docId);
  if (!docRow) return null;

  const screeningRow = db.prepare('SELECT * FROM screening_results WHERE document_id = ?').get(docId);
  const reviewRows = db
    .prepare(`
      SELECT r.*, u.name AS reviewer_name
      FROM reviews r
      LEFT JOIN users u ON u.id = r.reviewer_id
      WHERE r.document_id = ?
      ORDER BY r.reviewed_at DESC
    `)
    .all(docId);

  return serializeDocument(docRow, screeningRow, reviewRows);
}

export async function uploadDocuments(req, res, next) {
  const uploadedFiles = req.files && req.files.length > 0 ? req.files : req.file ? [req.file] : [];
  if (uploadedFiles.length === 0) {
    return next(new AppError('Please attach at least one PDF, JPG, or PNG file', 400, 'NO_FILES'));
  }

  try {
    const createdDocs = [];
    const docTypeOverride = typeof req.body?.docType === 'string' ? req.body.docType.trim() : '';

    for (const file of uploadedFiles) {
      const signature = await detectFileSignature(file.path);
      if (!signature) {
        // Delete unverified file from disk immediately
        await fs.unlink(file.path).catch(() => {});
        throw new AppError(
          `File "${file.originalname}" failed magic-byte signature verification. Only genuine PDF, JPG, and PNG files are accepted.`,
          400,
          'INVALID_FILE_SIGNATURE'
        );
      }

      const docId = `doc-${crypto.randomUUID()}`;
      const docType = docTypeOverride || inferDocType(file.originalname);
      const uploadedAt = new Date().toISOString();

      db.prepare(`
        INSERT INTO documents (id, owner_id, original_name, stored_name, mime_type, size, doc_type, status, uploaded_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, 'processing', ?)
      `).run(
        docId,
        req.user.id,
        file.originalname,
        file.filename,
        signature.mimeType,
        file.size,
        docType,
        uploadedAt
      );

      writeAuditLog({
        userId: req.user.id,
        action: 'UPLOAD',
        targetType: 'document',
        targetId: docId,
        metadata: {
          originalName: file.originalname,
          mimeType: signature.mimeType,
          size: file.size,
          docType
        }
      });

      enqueueScreening(docId, req.user.id);
      createdDocs.push(getDocumentWithDetails(docId));
    }

    return res.status(201).json({
      document: createdDocs[0],
      documents: createdDocs
    });
  } catch (err) {
    // Cleanup any leftover files on error
    for (const file of uploadedFiles) {
      await fs.unlink(file.path).catch(() => {});
    }
    return next(err);
  }
}

export function listDocuments(req, res, next) {
  try {
    const {
      page = 1,
      limit = 10,
      search = '',
      status = '',
      type = '',
      from = '',
      to = '',
      sort = 'uploaded_at_desc'
    } = req.query;

    const conditions = [];
    const params = [];

    if (!isPrivileged(req.user)) {
      conditions.push('d.owner_id = ?');
      params.push(req.user.id);
    }

    if (search) {
      conditions.push('(LOWER(d.original_name) LIKE ? OR LOWER(d.doc_type) LIKE ? OR LOWER(COALESCE(u.name, \'\')) LIKE ?)');
      const term = `%${search.toLowerCase()}%`;
      params.push(term, term, term);
    }

    if (status && status !== 'all') {
      conditions.push('d.status = ?');
      params.push(status);
    }

    if (type && type !== 'all') {
      conditions.push('LOWER(d.doc_type) = ?');
      params.push(type.toLowerCase());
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

    const sortMap = {
      uploaded_at_desc: 'd.uploaded_at DESC',
      uploaded_at_asc: 'd.uploaded_at ASC',
      name_asc: 'd.original_name ASC',
      name_desc: 'd.original_name DESC',
      status_asc: 'd.status ASC'
    };
    const orderBy = sortMap[sort] || 'd.uploaded_at DESC';

    const countRow = db
      .prepare(`SELECT COUNT(*) AS total FROM documents d LEFT JOIN users u ON u.id = d.owner_id ${whereSql}`)
      .get(...params);

    const total = countRow?.total || 0;
    const offset = (page - 1) * limit;

    const rows = db
      .prepare(`
        SELECT d.*, u.name AS owner_name, u.email AS owner_email
        FROM documents d
        LEFT JOIN users u ON u.id = d.owner_id
        ${whereSql}
        ORDER BY ${orderBy}
        LIMIT ? OFFSET ?
      `)
      .all(...params, limit, offset);

    const documents = rows.map((row) => {
      const screeningRow = db.prepare('SELECT * FROM screening_results WHERE document_id = ?').get(row.id);
      const reviewRows = db
        .prepare(`
          SELECT r.*, u.name AS reviewer_name
          FROM reviews r
          LEFT JOIN users u ON u.id = r.reviewer_id
          WHERE r.document_id = ?
          ORDER BY r.reviewed_at DESC
        `)
        .all(row.id);
      return serializeDocument(row, screeningRow, reviewRows);
    });

    res.json({
      documents,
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

export function getDocument(req, res, next) {
  try {
    const doc = getDocumentWithDetails(req.params.id);
    if (!doc) {
      throw new AppError('Document not found', 404, 'DOCUMENT_NOT_FOUND');
    }
    if (!isPrivileged(req.user) && doc.ownerId !== req.user.id) {
      throw new AppError('You do not have permission to view this document', 403, 'FORBIDDEN');
    }
    res.json({ document: doc });
  } catch (err) {
    next(err);
  }
}

export async function downloadDocument(req, res, next) {
  try {
    const docRow = db.prepare('SELECT * FROM documents WHERE id = ?').get(req.params.id);
    if (!docRow) {
      throw new AppError('Document not found', 404, 'DOCUMENT_NOT_FOUND');
    }
    if (!isPrivileged(req.user) && docRow.owner_id !== req.user.id) {
      throw new AppError('You do not have permission to download this document', 403, 'FORBIDDEN');
    }

    const filePath = path.join(UPLOADS_ROOT, docRow.stored_name);
    await fs.access(filePath).catch(() => {
      throw new AppError('Stored file not found on disk', 404, 'FILE_MISSING');
    });

    writeAuditLog({
      userId: req.user.id,
      action: 'DOWNLOAD',
      targetType: 'document',
      targetId: docRow.id,
      metadata: { originalName: docRow.original_name }
    });

    res.download(filePath, docRow.original_name);
  } catch (err) {
    next(err);
  }
}

export async function viewDocumentFile(req, res, next) {
  try {
    const docRow = db.prepare('SELECT * FROM documents WHERE id = ?').get(req.params.id);
    if (!docRow) {
      throw new AppError('Document not found', 404, 'DOCUMENT_NOT_FOUND');
    }
    if (!isPrivileged(req.user) && docRow.owner_id !== req.user.id) {
      throw new AppError('You do not have permission to view this document', 403, 'FORBIDDEN');
    }

    const filePath = path.join(UPLOADS_ROOT, docRow.stored_name);
    await fs.access(filePath).catch(() => {
      throw new AppError('Stored file not found on disk', 404, 'FILE_MISSING');
    });

    res.setHeader('Content-Type', docRow.mime_type || 'application/octet-stream');
    res.setHeader('Content-Disposition', `inline; filename="${encodeURIComponent(docRow.original_name)}"`);
    res.sendFile(filePath);
  } catch (err) {
    next(err);
  }
}

export async function previewDocumentPage(req, res, next) {
  try {
    const docRow = db.prepare('SELECT * FROM documents WHERE id = ?').get(req.params.id);
    if (!docRow) {
      throw new AppError('Document not found', 404, 'DOCUMENT_NOT_FOUND');
    }
    if (!isPrivileged(req.user) && docRow.owner_id !== req.user.id) {
      throw new AppError('You do not have permission to view this document', 403, 'FORBIDDEN');
    }

    const filePath = path.join(UPLOADS_ROOT, docRow.stored_name);
    await fs.access(filePath).catch(() => {
      throw new AppError('Stored file not found on disk', 404, 'FILE_MISSING');
    });

    if (docRow.mime_type === 'image/jpeg' || docRow.mime_type === 'image/png') {
      res.setHeader('Content-Type', docRow.mime_type);
      res.setHeader('Content-Disposition', 'inline');
      res.setHeader('X-Page-Number', '1');
      res.setHeader('X-Total-Pages', '1');
      return res.sendFile(filePath);
    }

    if (docRow.mime_type === 'application/pdf') {
      const requestedPage = Math.max(1, Number(req.query.page || 1) || 1);
      const rendered = await renderPdfPagePreview(filePath, requestedPage);
      res.setHeader('Content-Type', 'image/png');
      res.setHeader('Content-Disposition', 'inline');
      res.setHeader('X-Page-Number', String(rendered.page));
      res.setHeader('X-Total-Pages', String(rendered.pageCount));
      return res.send(rendered.buffer);
    }

    throw new AppError('Preview unavailable for this file format', 400, 'UNSUPPORTED_PREVIEW');
  } catch (err) {
    next(err);
  }
}

export async function deleteDocument(req, res, next) {
  try {
    const docRow = db.prepare('SELECT * FROM documents WHERE id = ?').get(req.params.id);
    if (!docRow) {
      throw new AppError('Document not found', 404, 'DOCUMENT_NOT_FOUND');
    }
    if (!isPrivileged(req.user) && docRow.owner_id !== req.user.id) {
      throw new AppError('You do not have permission to delete this document', 403, 'FORBIDDEN');
    }

    const filePath = path.join(UPLOADS_ROOT, docRow.stored_name);
    await fs.unlink(filePath).catch(() => {});

    db.prepare('DELETE FROM documents WHERE id = ?').run(docRow.id);

    writeAuditLog({
      userId: req.user.id,
      action: 'DELETE',
      targetType: 'document',
      targetId: docRow.id,
      metadata: { originalName: docRow.original_name }
    });

    res.json({ ok: true, id: docRow.id });
  } catch (err) {
    next(err);
  }
}

export function reviewDocument(req, res, next) {
  try {
    const { decision, comment = '' } = req.body;
    const docRow = db.prepare('SELECT * FROM documents WHERE id = ?').get(req.params.id);
    if (!docRow) {
      throw new AppError('Document not found', 404, 'DOCUMENT_NOT_FOUND');
    }

    const reviewId = `rev-${crypto.randomUUID()}`;
    const reviewedAt = new Date().toISOString();

    db.prepare(`
      INSERT INTO reviews (id, document_id, reviewer_id, decision, comment, reviewed_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(reviewId, docRow.id, req.user.id, decision, comment.trim(), reviewedAt);

    db.prepare('UPDATE documents SET status = ? WHERE id = ?').run(decision, docRow.id);

    writeAuditLog({
      userId: req.user.id,
      action: 'REVIEW',
      targetType: 'document',
      targetId: docRow.id,
      metadata: {
        originalName: docRow.original_name,
        decision,
        comment: comment.trim()
      }
    });

    createNotification({
      userId: docRow.owner_id,
      documentId: docRow.id,
      title: decision === 'passed' ? 'Officer Approved Document' : 'Officer Rejected Document',
      message: `${docRow.original_name} was marked as ${decision.toUpperCase()} by ${req.user.name}${comment ? `: "${comment.trim()}"` : '.'}`,
      type: decision === 'passed' ? 'success' : 'error'
    });

    const updated = getDocumentWithDetails(docRow.id);
    res.json({ document: updated });
  } catch (err) {
    next(err);
  }
}
