import { Router } from 'express';
import { z } from 'zod';
import { authenticate, requireRole } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import {
  getMockRecords,
  addMockRecord,
  patchMockRecord,
  removeMockRecord
} from '../controllers/mockRecordController.js';

const router = Router();

// Strictly restrict internal mock reference records to authenticated administrators
router.use(authenticate, requireRole('admin'));

const idParamSchema = z.object({
  id: z.string().trim().min(1).max(100)
});

const createMockSchema = z.object({
  documentCategory: z.string().trim().min(2).max(60).default('Identity'),
  documentType: z.string().trim().min(2).max(80),
  documentNumber: z.string().trim().min(3).max(80),
  holderName: z.string().trim().min(2).max(120),
  dateOfBirth: z.string().trim().max(40).nullable().optional(),
  issueDate: z.string().trim().max(40).nullable().optional(),
  expiryDate: z.string().trim().max(40).nullable().optional(),
  extraFields: z.record(z.unknown()).optional(),
  memberGroup: z.string().trim().max(60).optional(),
  notes: z.string().trim().max(300).optional()
});

const patchMockSchema = createMockSchema.partial().extend({
  isActive: z.boolean().optional()
});

router.get('/', getMockRecords);
router.post('/', validate({ body: createMockSchema }), addMockRecord);
router.patch('/:id', validate({ params: idParamSchema, body: patchMockSchema }), patchMockRecord);
router.delete('/:id', validate({ params: idParamSchema }), removeMockRecord);

export default router;
