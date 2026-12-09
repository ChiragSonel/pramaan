import crypto from 'node:crypto';
import bcrypt from 'bcrypt';
import db from '../../database/database.js';
import { AppError } from '../utils/errors.js';
import { sanitizeUser } from '../utils/formatters.js';
import {
  clearAuthCookie,
  parseCookieHeader,
  setAuthCookie,
  signOAuthState,
  signToken,
  verifyOAuthState
} from '../middleware/auth.js';
import { writeAuditLog } from '../services/auditService.js';
import {
  consumeVerificationCode,
  issueVerificationCode
} from '../services/emailVerificationService.js';
import {
  buildOAuthAuthorizeUrl,
  exchangeOAuthCode,
  getConfiguredOAuthProviders,
  verifyGoogleIdToken
} from '../services/oauthService.js';

const OAUTH_STATE_COOKIE = 'pramaan_oauth_state';

function getPrimaryClientOrigin() {
  return (process.env.CLIENT_ORIGIN || 'http://localhost:5173')
    .split(',')[0]
    .trim()
    .replace(/\/+$/, '');
}

/**
 * Resolves an authenticated OAuth identity to an existing account (by provider ID or email)
 * or creates a new user account cleanly without duplicates.
 */
async function findOrCreateVerifiedUser({
  email,
  name,
  provider,
  providerUserId,
  avatarUrl = null
}) {
  const normalizedEmail = email.trim().toLowerCase();
  const normalizedProviderId = providerUserId ? String(providerUserId) : null;
  const now = new Date().toISOString();

  let linkedIdentity = null;
  let userRow = null;

  if (provider && normalizedProviderId) {
    linkedIdentity = db
      .prepare('SELECT * FROM oauth_accounts WHERE provider = ? AND provider_user_id = ?')
      .get(provider, normalizedProviderId);
    if (linkedIdentity) {
      userRow = db.prepare('SELECT * FROM users WHERE id = ?').get(linkedIdentity.user_id);
    }
  }

  if (!userRow) {
    userRow = db.prepare('SELECT * FROM users WHERE LOWER(email) = ?').get(normalizedEmail);
  }

  if (userRow && userRow.role !== 'user') {
    throw new AppError(
      'Administrative Officer accounts must sign in using official email and password credentials',
      403,
      'OFFICER_PASSWORD_REQUIRED'
    );
  }

  let createdNewUser = false;
  if (!userRow) {
    const derivedName = (name && name.trim())
      || normalizedEmail
          .split('@')[0]
          .replace(/[._-]+/g, ' ')
          .replace(/\b\w/g, (c) => c.toUpperCase())
      || 'PRAMAAN User';

    const userId = `usr-${crypto.randomUUID()}`;
    const randomSecret = crypto.randomBytes(24).toString('hex');
    const passwordHash = await bcrypt.hash(randomSecret, 10);

    db.prepare(`
      INSERT INTO users (
        id, name, email, password_hash, role, email_verified,
        auth_provider, provider_user_id, avatar_url, theme_mode, created_at
      )
      VALUES (?, ?, ?, ?, 'user', 1, ?, ?, ?, 'light', ?)
    `).run(
      userId,
      derivedName,
      normalizedEmail,
      passwordHash,
      provider || 'credentials',
      normalizedProviderId,
      avatarUrl,
      now
    );

    userRow = db.prepare('SELECT * FROM users WHERE id = ?').get(userId);
    createdNewUser = true;
  } else {
    const nextAvatar = avatarUrl || userRow.avatar_url || null;
    const nextName = userRow.name || (name && name.trim()) || 'PRAMAAN User';
    db.prepare(`
      UPDATE users
      SET email_verified = 1,
          auth_provider = ?,
          provider_user_id = ?,
          avatar_url = ?,
          name = ?
      WHERE id = ?
    `).run(
      provider || userRow.auth_provider || 'credentials',
      normalizedProviderId || userRow.provider_user_id || null,
      nextAvatar,
      nextName,
      userRow.id
    );
    userRow = db.prepare('SELECT * FROM users WHERE id = ?').get(userRow.id);
  }

  if (provider && normalizedProviderId) {
    if (linkedIdentity) {
      db.prepare(`
        UPDATE oauth_accounts
        SET email = ?, avatar_url = ?, updated_at = ?
        WHERE id = ?
      `).run(normalizedEmail, avatarUrl || linkedIdentity.avatar_url || null, now, linkedIdentity.id);
    } else {
      db.prepare(`
        INSERT INTO oauth_accounts (id, user_id, provider, provider_user_id, email, avatar_url, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        `oa-${crypto.randomUUID()}`,
        userRow.id,
        provider,
        normalizedProviderId,
        normalizedEmail,
        avatarUrl,
        now,
        now
      );
    }
  }

  return { user: sanitizeUser(userRow), createdNewUser };
}

function sendOAuthPopupResponse(res, payload, fallbackRedirectUrl) {
  const nonce = crypto.randomBytes(16).toString('base64');
  const clientOrigin = getPrimaryClientOrigin();
  const safePayload = JSON.stringify(payload).replace(/</g, '\\u003c');
  const safeOrigin = JSON.stringify(clientOrigin);
  const safeRedirect = JSON.stringify(fallbackRedirectUrl || clientOrigin);

  res.setHeader(
    'Content-Security-Policy',
    `default-src 'self'; script-src 'nonce-${nonce}'; style-src 'unsafe-inline'`
  );
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.send(`<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>PRAMAAN Sign In</title></head>
<body style="font-family:system-ui,sans-serif;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;background:#f8fafc;color:#1e293b;">
  <div style="text-align:center;padding:24px;">
    <p style="font-weight:600;margin:0 0 8px;">Completing PRAMAAN sign-in...</p>
    <p style="font-size:13px;color:#64748b;margin:0;">This window will close automatically.</p>
  </div>
  <script nonce="${nonce}">
    (function () {
      var data = ${safePayload};
      var targetOrigin = ${safeOrigin};
      if (window.opener && !window.opener.closed) {
        try {
          window.opener.postMessage(data, targetOrigin);
          window.close();
          return;
        } catch (e) {}
      }
      window.location.replace(${safeRedirect});
    })();
  </script>
</body>
</html>`);
}

export async function sendVerification(req, res, next) {
  try {
    const { email, purpose, provider = 'credentials' } = req.body;
    const normalizedEmail = email.trim().toLowerCase();

    const existing = db.prepare('SELECT id, role FROM users WHERE LOWER(email) = ?').get(normalizedEmail);

    if (purpose === 'register' && existing) {
      throw new AppError('An account with this email already exists. Please sign in instead.', 409, 'EMAIL_EXISTS');
    }

    if (purpose === 'social' && existing && existing.role !== 'user') {
      throw new AppError(
        'Administrative Officer accounts must sign in using official email and password credentials',
        403,
        'OFFICER_PASSWORD_REQUIRED'
      );
    }

    const result = await issueVerificationCode({
      email: normalizedEmail,
      purpose,
      provider
    });

    writeAuditLog({
      userId: existing?.id || null,
      action: 'OTP_REQUESTED',
      targetType: 'auth',
      metadata: { email: normalizedEmail, purpose, provider, delivery: result.delivery }
    });

    res.json({
      verificationRequired: true,
      ...result
    });
  } catch (err) {
    next(err);
  }
}

export async function register(req, res, next) {
  try {
    const { name, email, password, code } = req.body;
    const normalizedEmail = email.trim().toLowerCase();

    const existing = db.prepare('SELECT id FROM users WHERE LOWER(email) = ?').get(normalizedEmail);
    if (existing) {
      throw new AppError('An account with this email already exists', 409, 'EMAIL_EXISTS');
    }

    await consumeVerificationCode({
      email: normalizedEmail,
      purpose: 'register',
      code
    });

    const userId = `usr-${crypto.randomUUID()}`;
    const passwordHash = await bcrypt.hash(password, 10);
    const now = new Date().toISOString();

    db.prepare(`
      INSERT INTO users (id, name, email, password_hash, role, email_verified, auth_provider, theme_mode, created_at)
      VALUES (?, ?, ?, ?, 'user', 1, 'credentials', 'light', ?)
    `).run(userId, name.trim(), normalizedEmail, passwordHash, now);

    const userRow = db.prepare('SELECT * FROM users WHERE id = ?').get(userId);
    const user = sanitizeUser(userRow);
    const token = signToken(user);
    setAuthCookie(res, token);

    writeAuditLog({
      userId: user.id,
      action: 'REGISTER',
      targetType: 'user',
      targetId: user.id,
      metadata: { email: user.email, emailVerified: true }
    });

    res.status(201).json({ token, user });
  } catch (err) {
    next(err);
  }
}

export async function login(req, res, next) {
  try {
    const { email, password } = req.body;
    const normalizedEmail = email.trim().toLowerCase();

    const userRow = db.prepare('SELECT * FROM users WHERE LOWER(email) = ?').get(normalizedEmail);
    if (!userRow) {
      throw new AppError('Invalid email or password', 401, 'INVALID_CREDENTIALS');
    }

    const isMatch = await bcrypt.compare(password, userRow.password_hash);
    if (!isMatch) {
      throw new AppError('Invalid email or password', 401, 'INVALID_CREDENTIALS');
    }

    const user = sanitizeUser(userRow);
    const token = signToken(user);
    setAuthCookie(res, token);

    writeAuditLog({
      userId: user.id,
      action: 'LOGIN',
      targetType: 'session',
      targetId: user.id,
      metadata: { email: user.email, role: user.role }
    });

    res.json({ token, user });
  } catch (err) {
    next(err);
  }
}

export async function googleGisLogin(req, res, next) {
  try {
    const { credential } = req.body;
    const profile = await verifyGoogleIdToken(credential);
    const { user, createdNewUser } = await findOrCreateVerifiedUser({
      email: profile.email,
      name: profile.name,
      provider: 'google',
      providerUserId: profile.providerUserId,
      avatarUrl: profile.avatarUrl
    });

    const token = signToken(user);
    setAuthCookie(res, token);

    writeAuditLog({
      userId: user.id,
      action: 'OAUTH_LOGIN',
      targetType: 'session',
      targetId: user.id,
      metadata: {
        provider: 'google',
        flow: 'gis_id_token',
        providerUserId: profile.providerUserId,
        email: user.email,
        createdNewUser
      }
    });

    res.json({ token, user });
  } catch (err) {
    next(err);
  }
}

export function oauthProviders(_req, res) {
  const info = getConfiguredOAuthProviders();
  res.json({
    providers: {
      google: info.google,
      microsoft: info.microsoft,
      github: info.github
    },
    googleClientId: info.googleClientId
  });
}

export function oauthStart(req, res) {
  const { provider } = req.params;
  const mode = req.query.mode === 'popup' ? 'popup' : 'redirect';
  const requestedOrigin = typeof req.query.origin === 'string' ? req.query.origin.trim().replace(/\/+$/, '') : '';
  const allowedList = (process.env.CLIENT_ORIGIN || 'http://localhost:5173')
    .split(',')
    .map((o) => o.trim().replace(/\/+$/, ''))
    .filter(Boolean);
  const clientOrigin = allowedList.includes(requestedOrigin) ? requestedOrigin : getPrimaryClientOrigin();

  try {
    const nonce = crypto.randomUUID();
    const state = signOAuthState({ nonce, provider, mode, clientOrigin });
    const authorizeUrl = buildOAuthAuthorizeUrl(provider, state);

    res.cookie(OAUTH_STATE_COOKIE, nonce, {
      httpOnly: true,
      sameSite: 'lax',
      secure: process.env.COOKIE_SECURE === 'true',
      maxAge: 10 * 60 * 1000,
      path: '/'
    });

    res.redirect(authorizeUrl);
  } catch (err) {
    sendOAuthPopupResponse(
      res,
      { type: 'pramaan-oauth-error', provider, error: err.message || 'OAuth unavailable' },
      `${clientOrigin}/?oauth_error=${encodeURIComponent(err.message || 'OAuth unavailable')}`
    );
  }
}

export async function oauthCallback(req, res) {
  const { provider } = req.params;
  const { code, state, error, error_description: errorDescription } = req.query;
  let clientOrigin = getPrimaryClientOrigin();

  res.clearCookie(OAUTH_STATE_COOKIE, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.COOKIE_SECURE === 'true',
    path: '/'
  });

  try {
    if (error) {
      throw new AppError(String(errorDescription || error), 401, 'OAUTH_CANCELLED');
    }
    if (!code || !state) {
      throw new AppError('Missing OAuth authorization code or state', 400, 'OAUTH_INVALID_CALLBACK');
    }

    const cookies = parseCookieHeader(req.headers.cookie || '');
    const statePayload = verifyOAuthState(String(state));
    if (statePayload.clientOrigin) {
      clientOrigin = statePayload.clientOrigin;
    }
    if (statePayload.provider !== provider || cookies[OAUTH_STATE_COOKIE] !== statePayload.nonce) {
      throw new AppError('OAuth session check failed. Please try signing in again.', 400, 'OAUTH_STATE_MISMATCH');
    }

    const profile = await exchangeOAuthCode(provider, String(code));
    const { user, createdNewUser } = await findOrCreateVerifiedUser({
      email: profile.email,
      name: profile.name,
      provider,
      providerUserId: profile.providerUserId,
      avatarUrl: profile.avatarUrl
    });
    const token = signToken(user);
    setAuthCookie(res, token);

    writeAuditLog({
      userId: user.id,
      action: 'OAUTH_LOGIN',
      targetType: 'session',
      targetId: user.id,
      metadata: {
        provider,
        providerUserId: profile.providerUserId,
        email: user.email,
        emailVerified: true,
        createdNewUser
      }
    });

    if (statePayload.mode === 'redirect') {
      return res.redirect(`${clientOrigin}/#oauth=1&provider=${encodeURIComponent(provider)}`);
    }

    sendOAuthPopupResponse(
      res,
      {
        type: 'pramaan-oauth-success',
        provider,
        token,
        user
      },
      `${clientOrigin}/#oauth=1&provider=${encodeURIComponent(provider)}`
    );
  } catch (err) {
    sendOAuthPopupResponse(
      res,
      {
        type: 'pramaan-oauth-error',
        provider,
        error: err.message || 'OAuth authentication failed'
      },
      `${clientOrigin}/?oauth_error=${encodeURIComponent(err.message || 'OAuth authentication failed')}`
    );
  }
}

export function logout(req, res) {
  if (req.user) {
    writeAuditLog({
      userId: req.user.id,
      action: 'LOGOUT',
      targetType: 'session',
      targetId: req.user.id,
      metadata: { email: req.user.email }
    });
  }
  clearAuthCookie(res);
  res.json({ ok: true });
}

export function me(req, res) {
  const token = signToken(req.user);
  res.json({
    user: req.user,
    token
  });
}
