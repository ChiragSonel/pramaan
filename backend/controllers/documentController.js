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
import { renderPdfPagePreview, mergeFilesIntoPdf } from '../services/ocrService.js';
import { streamDocumentReportPdf } from '../services/reportService.js';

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
  const frontFile = req.files?.front?.[0] || null;
  const backFile = req.files?.back?.[0] || null;
  const genericFiles = Array.isArray(req.files?.files)
    ? req.files.files
    : Array.isArray(req.files)
    ? req.files
    : req.file
    ? [req.file]
    : [];

  const allIncoming = [frontFile, backFile, ...genericFiles].filter(Boolean);
  if (allIncoming.length === 0) {
    return next(new AppError('Please attach at least one PDF, JPG, or PNG file', 400, 'NO_FILES'));
  }

  let mergedFilePathToCleanup = null;
  try {
    const createdDocs = [];
    const docTypeHint = String(req.body?.docTypeHint || req.body?.docType || '').trim();
    const combineRequested = String(req.body?.combine || '').toLowerCase() === 'true';

    const verifyOne = async (file) => {
      const signature = await detectFileSignature(file.path);
      if (!signature) {
        await fs.unlink(file.path).catch(() => {});
        throw new AppError(
          `File "${file.originalname}" failed magic-byte signature verification. Only genuine PDF, JPG, and PNG files are accepted.`,
          400,
          'INVALID_FILE_SIGNATURE'
        );
      }
      return { file, signature };
    };

    const insertSingleDocument = ({
      originalName,
      storedName,
      mimeType,
      size,
      docType,
      hint = '',
      back = null,
      auditExtra = {}
    }) => {
      const docId = `doc-${crypto.randomUUID()}`;
      const uploadedAt = new Date().toISOString();

      db.prepare(`
        INSERT INTO documents (
          id, owner_id, original_name, stored_name, mime_type, size, doc_type, doc_type_hint,
          back_stored_name, back_original_name, back_mime_type, back_size, status, uploaded_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'processing', ?)
      `).run(
        docId,
        req.user.id,
        originalName,
        storedName,
        mimeType,
        size,
        docType,
        hint || null,
        back?.storedName || null,
        back?.originalName || null,
        back?.mimeType || null,
        back?.size || null,
        uploadedAt
      );

      writeAuditLog({
        userId: req.user.id,
        action: 'UPLOAD',
        targetType: 'document',
        targetId: docId,
        metadata: {
          originalName,
          mimeType,
          size,
          docType,
          docTypeHint: hint || null,
          hasBackSide: Boolean(back),
          ...auditExtra
        }
      });

      enqueueScreening(docId, req.user.id);
      createdDocs.push(getDocumentWithDetails(docId));
    };

    // Case 1: Dedicated Front / Back upload fields (1 or 2 sides -> 1 screening)
    if (frontFile || backFile) {
      const verifiedFront = frontFile ? await verifyOne(frontFile) : null;
      const verifiedBack = backFile ? await verifyOne(backFile) : null;
      const primary = verifiedFront || verifiedBack;
      const secondary = verifiedFront && verifiedBack ? verifiedBack : null;

      const namesForInference = [primary.file.originalname, secondary?.file?.originalname].filter(Boolean);
      const inferredType = docTypeHint || inferDocType(namesForInference.join(' '));

      // Keep both original images independently when both are images; if PDF + image/PDF, merge safely
      const bothAreImages =
        primary.signature.mimeType !== 'application/pdf' &&
        (!secondary || secondary.signature.mimeType !== 'application/pdf');

      if (secondary && !bothAreImages) {
        const mergedStoredName = `${crypto.randomUUID()}.pdf`;
        const mergedPath = path.join(UPLOADS_ROOT, mergedStoredName);
        mergedFilePathToCleanup = mergedPath;
        await mergeFilesIntoPdf([primary.file.path, secondary.file.path], mergedPath);
        await fs.unlink(primary.file.path).catch(() => {});
        await fs.unlink(secondary.file.path).catch(() => {});
        const mergedStat = await fs.stat(mergedPath);
        const s1 = path.parse(primary.file.originalname).name.trim().slice(0, 40) || 'Front';
        const s2 = path.parse(secondary.file.originalname).name.trim().slice(0, 40) || 'Back';
        insertSingleDocument({
          originalName: `${s1} + ${s2}.pdf`,
          storedName: mergedStoredName,
          mimeType: 'application/pdf',
          size: mergedStat.size,
          docType: inferredType,
          hint: docTypeHint,
          auditExtra: { combinedFrom: namesForInference }
        });
        mergedFilePathToCleanup = null;
      } else {
        const displayName = secondary
          ? `${path.parse(primary.file.originalname).name.trim().slice(0, 40)} + ${path.parse(secondary.file.originalname).name.trim().slice(0, 40)} (Front & Back)`
          : primary.file.originalname;
        insertSingleDocument({
          originalName: displayName,
          storedName: primary.file.filename,
          mimeType: primary.signature.mimeType,
          size: primary.file.size,
          docType: inferredType,
          hint: docTypeHint,
          back: secondary
            ? {
                storedName: secondary.file.filename,
                originalName: secondary.file.originalname,
                mimeType: secondary.signature.mimeType,
                size: secondary.file.size
              }
            : null
        });
      }

      return res.status(201).json({
        document: createdDocs[0],
        documents: createdDocs
      });
    }

    // Case 2: Generic files array upload (multi-file or combined 2-image front+back drop)
    const verifiedFiles = [];
    for (const file of genericFiles) {
      verifiedFiles.push(await verifyOne(file));
    }

    if (
      combineRequested &&
      verifiedFiles.length === 2 &&
      verifiedFiles.every((v) => v.signature.mimeType !== 'application/pdf')
    ) {
      const [frontV, backV] = verifiedFiles;
      const namesForInference = [frontV.file.originalname, backV.file.originalname];
      const displayName = `${path.parse(frontV.file.originalname).name.trim().slice(0, 40)} + ${path.parse(backV.file.originalname).name.trim().slice(0, 40)} (Front & Back)`;
      insertSingleDocument({
        originalName: displayName,
        storedName: frontV.file.filename,
        mimeType: frontV.signature.mimeType,
        size: frontV.file.size,
        docType: docTypeHint || inferDocType(namesForInference.join(' ')),
        hint: docTypeHint,
        back: {
          storedName: backV.file.filename,
          originalName: backV.file.originalname,
          mimeType: backV.signature.mimeType,
          size: backV.file.size
        }
      });

      return res.status(201).json({
        document: createdDocs[0],
        documents: createdDocs
      });
    }

    if (combineRequested && verifiedFiles.length >= 2) {
      const mergedStoredName = `${crypto.randomUUID()}.pdf`;
      const mergedPath = path.join(UPLOADS_ROOT, mergedStoredName);
      mergedFilePathToCleanup = mergedPath;

      await mergeFilesIntoPdf(
        verifiedFiles.map((v) => v.file.path),
        mergedPath
      );

      for (const v of verifiedFiles) {
        await fs.unlink(v.file.path).catch(() => {});
      }

      const mergedStat = await fs.stat(mergedPath);
      const stems = verifiedFiles.map((v) => path.parse(v.file.originalname).name.trim()).filter(Boolean);
      const firstStem = (stems[0] || 'Combined_Document').slice(0, 40);
      const secondStem = (stems[1] || 'Page2').slice(0, 40);
      const extraSuffix = stems.length > 2 ? ` (+${stems.length - 2} more)` : '';
      const combinedName = `${firstStem} + ${secondStem}${extraSuffix}.pdf`;

      insertSingleDocument({
        originalName: combinedName,
        storedName: mergedStoredName,
        mimeType: 'application/pdf',
        size: mergedStat.size,
        docType: docTypeHint || inferDocType(verifiedFiles.map((v) => v.file.originalname).join(' ')),
        hint: docTypeHint,
        auditExtra: { combinedFrom: verifiedFiles.map((v) => v.file.originalname) }
      });
      mergedFilePathToCleanup = null;

      return res.status(201).json({
        document: createdDocs[0],
        documents: createdDocs
      });
    }

    for (const { file, signature } of verifiedFiles) {
      insertSingleDocument({
        originalName: file.originalname,
        storedName: file.filename,
        mimeType: signature.mimeType,
        size: file.size,
        docType: docTypeHint || inferDocType(file.originalname),
        hint: docTypeHint
      });
    }

    return res.status(201).json({
      document: createdDocs[0],
      documents: createdDocs
    });
  } catch (err) {
    // Cleanup any leftover files on error
    for (const file of allIncoming) {
      await fs.unlink(file.path).catch(() => {});
    }
    if (mergedFilePathToCleanup) {
      await fs.unlink(mergedFilePathToCleanup).catch(() => {});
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

    const useBack = String(req.query.side || '').toLowerCase() === 'back' && Boolean(docRow.back_stored_name);
    const targetStored = useBack ? docRow.back_stored_name : docRow.stored_name;
    const targetOriginal = useBack ? docRow.back_original_name || `back_${docRow.original_name}` : docRow.original_name;

    const filePath = path.join(UPLOADS_ROOT, targetStored);
    await fs.access(filePath).catch(() => {
      throw new AppError('Stored file not found on disk', 404, 'FILE_MISSING');
    });

    writeAuditLog({
      userId: req.user.id,
      action: 'DOWNLOAD',
      targetType: 'document',
      targetId: docRow.id,
      metadata: { originalName: targetOriginal, side: useBack ? 'back' : 'front' }
    });

    res.download(filePath, targetOriginal);
  } catch (err) {
    next(err);
  }
}

async function resolveSnapshotBuffer(filePath, mimeType, enhancedPreviewPath) {
  const fallbackBuffer = enhancedPreviewPath
    ? await fs.readFile(enhancedPreviewPath).catch(() => null)
    : null;

  let primaryBuffer = null;
  if (mimeType === 'image/jpeg' || mimeType === 'image/png') {
    primaryBuffer = await fs.readFile(filePath).catch(() => null);
  } else if (mimeType === 'application/pdf') {
    try {
      const rendered = await renderPdfPagePreview(filePath, 1);
      primaryBuffer = rendered?.buffer || null;
    } catch {
      primaryBuffer = null;
    }
  }

  return { primaryBuffer, fallbackBuffer };
}

export async function downloadDocumentReport(req, res, next) {
  try {
    const docRow = db.prepare('SELECT * FROM documents WHERE id = ?').get(req.params.id);
    if (!docRow) {
      throw new AppError('Document not found', 404, 'DOCUMENT_NOT_FOUND');
    }
    if (!isPrivileged(req.user) && docRow.owner_id !== req.user.id) {
      throw new AppError('You do not have permission to download this report', 403, 'FORBIDDEN');
    }

    const doc = getDocumentWithDetails(docRow.id);
    const frontPath = path.join(UPLOADS_ROOT, docRow.stored_name);
    const frontEnhancedPath = path.join(UPLOADS_ROOT, '_previews', docRow.id, 'enhanced_front_p1.png');
    const frontSnaps = await resolveSnapshotBuffer(frontPath, docRow.mime_type, frontEnhancedPath);

    let backSnapshotBuffer = null;
    if (docRow.back_stored_name) {
      const backPath = path.join(UPLOADS_ROOT, docRow.back_stored_name);
      const backEnhancedPath = path.join(UPLOADS_ROOT, '_previews', docRow.id, 'enhanced_back_p1.png');
      const backSnaps = await resolveSnapshotBuffer(
        backPath,
        docRow.back_mime_type || 'image/jpeg',
        backEnhancedPath
      );
      backSnapshotBuffer = backSnaps.primaryBuffer || backSnaps.fallbackBuffer || null;
    }

    writeAuditLog({
      userId: req.user.id,
      action: 'REPORT_EXPORT',
      targetType: 'document',
      targetId: docRow.id,
      metadata: {
        originalName: docRow.original_name,
        format: 'pdf',
        scope: 'single_document'
      }
    });

    return streamDocumentReportPdf(res, doc, {
      snapshotBuffer: frontSnaps.primaryBuffer,
      fallbackSnapshotBuffer: frontSnaps.fallbackBuffer,
      backSnapshotBuffer,
      actorName: req.user?.name || 'User'
    });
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

    const requestedSide = String(req.query.side || '').toLowerCase();
    const requestedPage = Math.max(1, Number(req.query.page || 1) || 1);

    if (docRow.back_stored_name) {
      const showBack = requestedSide === 'back' || (requestedSide !== 'front' && requestedPage >= 2);
      const targetStored = showBack ? docRow.back_stored_name : docRow.stored_name;
      const targetMime = showBack ? docRow.back_mime_type || 'image/jpeg' : docRow.mime_type || 'image/jpeg';
      const targetPath = path.join(UPLOADS_ROOT, targetStored);
      await fs.access(targetPath).catch(() => {
        throw new AppError('Stored side file not found on disk', 404, 'FILE_MISSING');
      });
      res.setHeader('Content-Type', targetMime);
      res.setHeader('Content-Disposition', 'inline');
      res.setHeader('X-Page-Number', showBack ? '2' : '1');
      res.setHeader('X-Total-Pages', '2');
      res.setHeader('X-Side', showBack ? 'back' : 'front');
      return res.sendFile(targetPath);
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

export async function previewEnhancedDocumentPage(req, res, next) {
  try {
    const docRow = db.prepare('SELECT * FROM documents WHERE id = ?').get(req.params.id);
    if (!docRow) {
      throw new AppError('Document not found', 404, 'DOCUMENT_NOT_FOUND');
    }
    if (!isPrivileged(req.user) && docRow.owner_id !== req.user.id) {
      throw new AppError('You do not have permission to view this document', 403, 'FORBIDDEN');
    }

    const requestedSide = String(req.query.side || '').toLowerCase();
    const requestedPage = Math.max(1, Number(req.query.page || 1) || 1);
    const hasBack = Boolean(docRow.back_stored_name);

    const side = hasBack
      ? requestedSide === 'back' || (requestedSide !== 'front' && requestedPage >= 2)
        ? 'back'
        : 'front'
      : 'front';
    const localPage = hasBack && side === 'back' ? 1 : requestedPage;

    const previewPath = path.join(UPLOADS_ROOT, '_previews', docRow.id, `enhanced_${side}_p${localPage}.png`);
    const exists = await fs
      .access(previewPath)
      .then(() => true)
      .catch(() => false);

    if (exists) {
      res.setHeader('Content-Type', 'image/png');
      res.setHeader('Content-Disposition', 'inline');
      res.setHeader('X-Page-Number', String(requestedPage));
      res.setHeader('X-Total-Pages', hasBack ? '2' : '1');
      res.setHeader('X-Side', side);
      res.setHeader('X-Enhanced', 'true');
      return res.sendFile(previewPath);
    }

    // Fallback to original preview if enhanced image is not available (e.g. legacy record or native PDF)
    res.setHeader('X-Enhanced', 'false');
    return previewDocumentPage(req, res, next);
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
    if (docRow.back_stored_name) {
      await fs.unlink(path.join(UPLOADS_ROOT, docRow.back_stored_name)).catch(() => {});
    }
    await fs.rm(path.join(UPLOADS_ROOT, '_previews', docRow.id), { recursive: true, force: true }).catch(() => {});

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
