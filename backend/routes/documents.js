import { Router } from 'express';
import { z } from 'zod';
import {
  uploadDocuments,
  listDocuments,
  getDocument,
  downloadDocument,
  downloadDocumentReport,
  viewDocumentFile,
  previewDocumentPage,
  previewEnhancedDocumentPage,
  deleteDocument,
  reviewDocument
} from '../controllers/documentController.js';
import { authenticate, requireRole } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { uploadLimiter } from '../middleware/rateLimiter.js';
import { uploadMiddleware } from '../middleware/upload.js';

const router = Router();

const listQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(10),
  search: z.string().trim().max(120).optional().default(''),
  status: z.enum(['all', 'pending', 'processing', 'passed', 'review', 'rejected', '']).optional().default(''),
  type: z.string().trim().max(60).optional().default(''),
  from: z.string().trim().max(40).optional().default(''),
  to: z.string().trim().max(40).optional().default(''),
  sort: z
    .enum(['uploaded_at_desc', 'uploaded_at_asc', 'name_asc', 'name_desc', 'status_asc'])
    .optional()
    .default('uploaded_at_desc')
});

const idParamSchema = z.object({
  id: z.string().trim().min(1).max(100)
});

const reviewBodySchema = z.object({
  decision: z.enum(['passed', 'rejected']),
  comment: z.string().trim().max(500).optional().default('')
});

router.use(authenticate);

router.post(
  '/upload',
  uploadLimiter,
  uploadMiddleware.fields([
    { name: 'front', maxCount: 1 },
    { name: 'back', maxCount: 1 },
    { name: 'files', maxCount: 5 }
  ]),
  uploadDocuments
);

router.get('/', validate({ query: listQuerySchema }), listDocuments);
router.get('/:id', validate({ params: idParamSchema }), getDocument);
router.get('/:id/download', validate({ params: idParamSchema }), downloadDocument);
router.get('/:id/report', validate({ params: idParamSchema }), downloadDocumentReport);
router.get('/:id/file', validate({ params: idParamSchema }), viewDocumentFile);
router.get('/:id/preview', validate({ params: idParamSchema }), previewDocumentPage);
router.get('/:id/enhanced-preview', validate({ params: idParamSchema }), previewEnhancedDocumentPage);
router.delete('/:id', validate({ params: idParamSchema }), deleteDocument);
router.post(
  '/:id/review',
  requireRole('reviewer', 'admin'),
  validate({ params: idParamSchema, body: reviewBodySchema }),
  reviewDocument
);

export default router;
