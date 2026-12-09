import jwt from 'jsonwebtoken';
import db from '../../database/database.js';
import { AppError } from '../utils/errors.js';
import { sanitizeUser } from '../utils/formatters.js';

const JWT_SECRET = process.env.JWT_SECRET || 'pramaan-dev-jwt-secret-change-before-production-2026';
const JWT_EXPIRES_IN = process.env.JWT_EXPIRES_IN || '7d';
export const AUTH_COOKIE_NAME = 'pramaan_jwt';

export function signToken(user) {
  return jwt.sign(
    { sub: user.id, role: user.role, email: user.email, purpose: 'session' },
    JWT_SECRET,
    { expiresIn: JWT_EXPIRES_IN }
  );
}

export function signRememberToken(user, provider = 'credentials') {
  return jwt.sign(
    { sub: user.id, role: user.role, email: user.email, provider, purpose: 'remembered_device' },
    JWT_SECRET,
    { expiresIn: '30d' }
  );
}

export function verifyRememberToken(token) {
  const payload = jwt.verify(token, JWT_SECRET);
  if (payload?.purpose !== 'remembered_device' || payload?.role !== 'user' || !payload?.sub) {
    throw new AppError('Saved account session expired. Please verify your email again.', 401, 'INVALID_REMEMBER_TOKEN');
  }
  return payload;
}

export function signOAuthState(payload) {
  return jwt.sign(
    { ...payload, purpose: 'oauth_state' },
    JWT_SECRET,
    { expiresIn: '10m' }
  );
}

export function verifyOAuthState(token) {
  const payload = jwt.verify(token, JWT_SECRET);
  if (payload?.purpose !== 'oauth_state' || !payload?.nonce || !payload?.provider) {
    throw new AppError('Invalid OAuth state', 400, 'INVALID_OAUTH_STATE');
  }
  return payload;
}

export function setAuthCookie(res, token) {
  res.cookie(AUTH_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.COOKIE_SECURE === 'true',
    maxAge: 7 * 24 * 60 * 60 * 1000,
    path: '/'
  });
}

export function clearAuthCookie(res) {
  res.clearCookie(AUTH_COOKIE_NAME, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.COOKIE_SECURE === 'true',
    path: '/'
  });
}

export function parseCookieHeader(cookieHeader = '') {
  const result = {};
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) result[key] = decodeURIComponent(val);
  }
  return result;
}

export function authenticate(req, _res, next) {
  try {
    let token = null;
    const authHeader = req.headers.authorization || '';
    if (authHeader.startsWith('Bearer ')) {
      token = authHeader.slice(7).trim();
    } else if (req.headers.cookie) {
      const cookies = parseCookieHeader(req.headers.cookie);
      token = cookies[AUTH_COOKIE_NAME] || null;
    }

    if (!token) {
      throw new AppError('Authentication required', 401, 'UNAUTHORIZED');
    }

    const payload = jwt.verify(token, JWT_SECRET);
    if (payload.purpose && payload.purpose !== 'session') {
      throw new AppError('Invalid authentication token', 401, 'INVALID_TOKEN');
    }
    const userRow = db.prepare('SELECT * FROM users WHERE id = ?').get(payload.sub);
    if (!userRow) {
      throw new AppError('User account no longer exists', 401, 'UNAUTHORIZED');
    }

    req.user = sanitizeUser(userRow);
    next();
  } catch (err) {
    if (err instanceof AppError) return next(err);
    return next(new AppError('Invalid or expired authentication token', 401, 'INVALID_TOKEN'));
  }
}

export function requireRole(...allowedRoles) {
  return (req, _res, next) => {
    if (!req.user) {
      return next(new AppError('Authentication required', 401, 'UNAUTHORIZED'));
    }
    if (!allowedRoles.includes(req.user.role)) {
      return next(new AppError('Insufficient permissions for this action', 403, 'FORBIDDEN'));
    }
    return next();
  };
}

export function isPrivileged(user) {
  return user && (user.role === 'admin' || user.role === 'reviewer');
}
