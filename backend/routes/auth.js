import { Router } from 'express';
import { z } from 'zod';
import {
  sendVerification,
  register,
  login,
  googleGisLogin,
  oauthProviders,
  oauthStart,
  oauthCallback,
  logout,
  me
} from '../controllers/authController.js';
import { authenticate } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { authLimiter } from '../middleware/rateLimiter.js';

const router = Router();

const sendVerificationSchema = z.object({
  email: z.string().trim().email('Valid email address required'),
  purpose: z.enum(['register', 'social']),
  provider: z.enum(['credentials', 'google', 'microsoft', 'github']).optional().default('credentials')
});

const registerSchema = z.object({
  name: z.string().trim().min(2, 'Name must be at least 2 characters').max(80),
  email: z.string().trim().email('Valid email address required'),
  password: z.string().min(6, 'Password must be at least 6 characters').max(128),
  code: z.string().trim().regex(/^\d{6}$/, '6-digit email verification code required')
});

const loginSchema = z.object({
  email: z.string().trim().email('Valid email address required'),
  password: z.string().min(1, 'Password is required').max(128)
});

const googleGisSchema = z.object({
  credential: z.string().min(20, 'Valid Google ID token credential is required')
});

router.post('/send-verification', authLimiter, validate({ body: sendVerificationSchema }), sendVerification);
router.post('/register', authLimiter, validate({ body: registerSchema }), register);
router.post('/login', authLimiter, validate({ body: loginSchema }), login);
router.get('/oauth/providers', oauthProviders);
router.post('/oauth/google/gis', authLimiter, validate({ body: googleGisSchema }), googleGisLogin);
router.get('/oauth/:provider', oauthStart);
router.get('/oauth/:provider/callback', oauthCallback);
router.post('/logout', authenticate, logout);
router.get('/me', authenticate, me);

export default router;
