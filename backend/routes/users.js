import { Router } from 'express';
import { z } from 'zod';
import { getMe, updateMe } from '../controllers/userController.js';
import { authenticate } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';

const router = Router();

const updateMeSchema = z.object({
  name: z.string().trim().min(2).max(80).optional(),
  email: z.string().trim().email().optional(),
  currentPassword: z.string().min(1).max(128).optional(),
  newPassword: z.string().min(6).max(128).optional(),
  themeMode: z.enum(['light', 'dark', 'slate']).optional(),
  notificationPrefs: z
    .object({
      emailNotifs: z.boolean().optional(),
      screeningAlerts: z.boolean().optional(),
      reportReady: z.boolean().optional(),
      twoFactor: z.boolean().optional(),
      retentionDays: z.string().optional(),
      dataEncryption: z.boolean().optional(),
      accessLogs: z.boolean().optional(),
      allowAnalytics: z.boolean().optional()
    })
    .optional()
});

router.use(authenticate);

router.get('/me', getMe);
router.patch('/me', validate({ body: updateMeSchema }), updateMe);

export default router;
