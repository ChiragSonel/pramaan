import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import bcrypt from 'bcrypt';
import nodemailer from 'nodemailer';
import db from '../../database/database.js';
import { AppError } from '../utils/errors.js';

const TYPO_DOMAINS = new Set([
  'gmial.com',
  'gmal.com',
  'gamil.com',
  'gnail.com',
  'gmail.co',
  'outlok.com',
  'hotmal.com',
  'yaho.com',
  'example.invalid',
  'test.invalid'
]);

const GMAIL_DOMAINS = new Set(['gmail.com', 'googlemail.com']);

export async function verifyEmailDomain(email, provider = 'credentials') {
  const normalized = String(email || '').trim().toLowerCase();
  const atIdx = normalized.lastIndexOf('@');
  if (atIdx <= 0 || atIdx === normalized.length - 1) {
    throw new AppError('Please enter a valid email address', 400, 'INVALID_EMAIL');
  }

  const domain = normalized.slice(atIdx + 1);
  if (!domain.includes('.') || domain.endsWith('.local') || domain.endsWith('.test') || TYPO_DOMAINS.has(domain)) {
    throw new AppError(`Invalid or misspelled email domain "${domain}". Please check your email address.`, 400, 'INVALID_EMAIL_DOMAIN');
  }

  if (provider === 'google' && !GMAIL_DOMAINS.has(domain)) {
    // Allow custom Google Workspace domains only if DNS resolves, otherwise enforce valid domain
    // Wait: if someone types a non-gmail domain under "Continue with Gmail / Google", let's verify it resolves and warn on obvious non-existent domains
    try {
      await dns.lookup(domain);
    } catch (err) {
      if (err?.code === 'ENOTFOUND' || err?.code === 'ENODATA') {
        throw new AppError(`The domain "${domain}" could not be found. Please use a valid Gmail or Google Workspace address.`, 400, 'INVALID_EMAIL_DOMAIN');
      }
    }
  } else {
    try {
      await dns.lookup(domain);
    } catch (err) {
      if (err?.code === 'ENOTFOUND' || err?.code === 'ENODATA') {
        throw new AppError(`The email domain "${domain}" does not exist. Please enter a real email address.`, 400, 'INVALID_EMAIL_DOMAIN');
      }
    }
  }

  return normalized;
}

function getSmtpTransporter() {
  const host = (process.env.SMTP_HOST || '').trim();
  const user = (process.env.SMTP_USER || '').trim();
  const pass = (process.env.SMTP_PASS || '').trim();
  if (!host || !user || !pass) return null;

  return nodemailer.createTransport({
    host,
    port: Number(process.env.SMTP_PORT || 587),
    secure: Number(process.env.SMTP_PORT || 587) === 465,
    auth: { user, pass }
  });
}

export async function issueVerificationCode({ email, purpose, provider = 'credentials' }) {
  const normalizedEmail = await verifyEmailDomain(email, provider);

  // Invalidate any previous unused codes for this email + purpose
  db.prepare(`UPDATE email_verifications SET used = 1 WHERE LOWER(email) = ? AND purpose = ? AND used = 0`).run(
    normalizedEmail,
    purpose
  );

  const code = String(crypto.randomInt(100000, 1000000));
  const codeHash = await bcrypt.hash(code, 8);
  const now = new Date();
  const expiresAt = new Date(now.getTime() + 10 * 60 * 1000).toISOString();

  db.prepare(`
    INSERT INTO email_verifications (id, email, purpose, provider, code_hash, attempts, expires_at, used, created_at)
    VALUES (?, ?, ?, ?, ?, 0, ?, 0, ?)
  `).run(
    `otp-${crypto.randomUUID()}`,
    normalizedEmail,
    purpose,
    provider,
    codeHash,
    expiresAt,
    now.toISOString()
  );

  const transporter = getSmtpTransporter();
  if (transporter) {
    await transporter.sendMail({
      from: process.env.SMTP_FROM || 'PRAMAAN <no-reply@pramaan.local>',
      to: normalizedEmail,
      subject: `Your PRAMAAN Verification Code: ${code}`,
      text: `Your PRAMAAN 6-digit verification code is: ${code}\n\nThis code expires in 10 minutes. If you did not request this, ignore this email.`
    });

    return {
      email: normalizedEmail,
      delivery: 'smtp',
      expiresInSeconds: 600
    };
  }

  console.log(`[PRAMAAN Email Verification] (${purpose}/${provider}) ${normalizedEmail} -> OTP: ${code}`);

  return {
    email: normalizedEmail,
    delivery: 'dev_preview',
    expiresInSeconds: 600,
    ...(process.env.NODE_ENV !== 'production' ? { devCode: code } : {})
  };
}

export async function consumeVerificationCode({ email, purpose, code }) {
  const normalizedEmail = String(email || '').trim().toLowerCase();
  const trimmedCode = String(code || '').trim();

  if (!/^\d{6}$/.test(trimmedCode)) {
    throw new AppError('Please enter the 6-digit verification code sent to your email', 400, 'INVALID_OTP_FORMAT');
  }

  const row = db
    .prepare(`
      SELECT * FROM email_verifications
      WHERE LOWER(email) = ? AND purpose = ? AND used = 0
      ORDER BY created_at DESC
      LIMIT 1
    `)
    .get(normalizedEmail, purpose);

  if (!row) {
    throw new AppError('No active verification code found. Please request a new code.', 400, 'OTP_NOT_FOUND');
  }

  if (new Date(row.expires_at).getTime() < Date.now()) {
    db.prepare('UPDATE email_verifications SET used = 1 WHERE id = ?').run(row.id);
    throw new AppError('Verification code has expired. Please request a new code.', 400, 'OTP_EXPIRED');
  }

  if (row.attempts >= 5) {
    db.prepare('UPDATE email_verifications SET used = 1 WHERE id = ?').run(row.id);
    throw new AppError('Too many failed verification attempts. Please request a new code.', 429, 'TOO_MANY_ATTEMPTS');
  }

  const matches = await bcrypt.compare(trimmedCode, row.code_hash);
  if (!matches) {
    db.prepare('UPDATE email_verifications SET attempts = attempts + 1 WHERE id = ?').run(row.id);
    throw new AppError('Invalid verification code. Please check the 6-digit code.', 401, 'INVALID_OTP');
  }

  db.prepare('UPDATE email_verifications SET used = 1 WHERE id = ?').run(row.id);
  return { verified: true, email: normalizedEmail };
}
