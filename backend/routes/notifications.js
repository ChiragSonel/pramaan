import { Router } from 'express';
import { z } from 'zod';
import {
  listNotifications,
  markNotificationRead,
  markAllNotificationsRead
} from '../controllers/notificationController.js';
import { authenticate } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';

const router = Router();

const idParamSchema = z.object({
  id: z.string().trim().min(1).max(100)
});

router.use(authenticate);

router.get('/', listNotifications);
router.patch('/read-all', markAllNotificationsRead);
router.patch('/:id/read', validate({ params: idParamSchema }), markNotificationRead);

export default router;
