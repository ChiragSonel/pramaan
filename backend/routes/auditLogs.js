import { Router } from 'express';
import { z } from 'zod';
import { listAuditLogs } from '../controllers/auditController.js';
import { authenticate } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';

const router = Router();

const auditQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  action: z.string().trim().max(40).optional().default(''),
  userId: z.string().trim().max(100).optional().default(''),
  from: z.string().trim().max(40).optional().default(''),
  to: z.string().trim().max(40).optional().default('')
});

router.use(authenticate);

router.get('/', validate({ query: auditQuerySchema }), listAuditLogs);

export default router;
