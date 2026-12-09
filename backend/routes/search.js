import { Router } from 'express';
import { z } from 'zod';
import { globalSearch } from '../controllers/searchController.js';
import { authenticate } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';

const router = Router();

const searchQuerySchema = z.object({
  q: z.string().trim().max(120).optional().default('')
});

router.use(authenticate);

router.get('/', validate({ query: searchQuerySchema }), globalSearch);

export default router;
