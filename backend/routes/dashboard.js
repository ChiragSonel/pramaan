import { Router } from 'express';
import { getDashboardStats, getDashboardActivity, getDashboardRecent } from '../controllers/dashboardController.js';
import { authenticate } from '../middleware/auth.js';

const router = Router();

router.use(authenticate);

router.get('/stats', getDashboardStats);
router.get('/activity', getDashboardActivity);
router.get('/recent', getDashboardRecent);

export default router;
