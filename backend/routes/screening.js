import { Router } from 'express';
import { z } from 'zod';
import { getScreeningByDocument, rescreenDocument } from '../controllers/screeningController.js';
import { authenticate } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';

const router = Router();

const docIdParamSchema = z.object({
  documentId: z.string().trim().min(1).max(100)
});

const rescreenBodySchema = z.object({
  documentTypeHint: z.string().trim().max(80).optional().default('')
});

router.use(authenticate);

router.get('/:documentId', validate({ params: docIdParamSchema }), getScreeningByDocument);
router.post(
  '/:documentId/rescreen',
  validate({ params: docIdParamSchema, body: rescreenBodySchema }),
  rescreenDocument
);

export default router;
