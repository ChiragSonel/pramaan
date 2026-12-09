import { Router } from 'express';
import { z } from 'zod';
import { getReportsSummary, exportReports } from '../controllers/reportController.js';
import { authenticate } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';

const router = Router();

const summaryQuerySchema = z.object({
  from: z.string().trim().max(40).optional().default(''),
  to: z.string().trim().max(40).optional().default('')
});

const exportQuerySchema = z.object({
  format: z.enum(['csv', 'pdf']).optional().default('csv'),
  from: z.string().trim().max(40).optional().default(''),
  to: z.string().trim().max(40).optional().default('')
});

router.use(authenticate);

router.get('/summary', validate({ query: summaryQuerySchema }), getReportsSummary);
router.get('/export', validate({ query: exportQuerySchema }), exportReports);

export default router;
