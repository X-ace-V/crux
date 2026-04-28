// routes/auth/emailVerification.ts
import type { FastifyInstance } from 'fastify';
import crypto from 'crypto';
import { prisma } from '../../lib/prisma.js';
import { rl } from '../../middleware/rateLimit.js';
import { sendVerificationLinkEmail } from '../../services/email/mailer.js';
import { createLogger } from '../../utils/logger.js';
import { getPrimaryCorsOrigin } from '../../utils/corsOrigins.js';

const log = createLogger('EMAIL-VERIFY');

const VERIFICATION_EXPIRY_MINUTES = 5;
const COMPLETION_EXPIRY_MINUTES = 15;
const RESEND_COOLDOWN_SECONDS = 60;

// ── Identifier prefixes ──
// pending-signup: user has submitted {name, email}, awaiting email click
// signup-complete: email verified, awaiting password submission
// email-verify: legacy — existing User rows from the old "password-at-signup" flow
const PENDING_SIGNUP_PREFIX = 'pending-signup:';
const SIGNUP_COMPLETE_PREFIX = 'signup-complete:';
const LEGACY_EMAIL_VERIFY_PREFIX = 'email-verify:';

const sha256 = (input: string): string =>
  crypto.createHash('sha256').update(input).digest('hex');

const generateToken = (): string => crypto.randomBytes(32).toString('hex');

interface PendingSignupPayload {
  tokenHash: string;
  name: string;
}

/**
 * Creates/refreshes a pending-signup record and emails a magic link.
 * No User row exists yet — the account is only materialized after the
 * user follows the link and sets a password.
 */
export const startPendingSignup = async (email: string, name: string): Promise<void> => {
  const normalizedEmail = email.toLowerCase().trim();

  // Clear any prior pending or completion records for this email — resending replaces, not stacks
  await prisma.verification.deleteMany({
    where: {
      OR: [
        { identifier: `${PENDING_SIGNUP_PREFIX}${normalizedEmail}` },
        { identifier: `${SIGNUP_COMPLETE_PREFIX}${normalizedEmail}` },
      ],
    },
  });

  const token = generateToken();
  const payload: PendingSignupPayload = { tokenHash: sha256(token), name };
  const expiresAt = new Date(Date.now() + VERIFICATION_EXPIRY_MINUTES * 60 * 1000);

  await prisma.verification.create({
    data: {
      identifier: `${PENDING_SIGNUP_PREFIX}${normalizedEmail}`,
      value: JSON.stringify(payload),
      expiresAt,
    },
  });

  const backendUrl = process.env.BETTER_AUTH_URL || 'http://localhost:3000';
  const verificationLink = `${backendUrl}/api/auth/verify-email?token=${token}`;

  await sendVerificationLinkEmail(normalizedEmail, verificationLink);
  log.info(`Pending-signup email sent to ${normalizedEmail}`);
};

/**
 * Legacy helper — retained for pre-change User rows that still use the
 * email-verify flow (password was set at signup, email not yet verified).
 */
export const sendEmailVerification = async (email: string): Promise<void> => {
  const normalizedEmail = email.toLowerCase().trim();

  await prisma.verification.deleteMany({
    where: { identifier: `${LEGACY_EMAIL_VERIFY_PREFIX}${normalizedEmail}` },
  });

  const token = generateToken();
  const expiresAt = new Date(Date.now() + VERIFICATION_EXPIRY_MINUTES * 60 * 1000);

  await prisma.verification.create({
    data: {
      identifier: `${LEGACY_EMAIL_VERIFY_PREFIX}${normalizedEmail}`,
      value: sha256(token),
      expiresAt,
    },
  });

  const backendUrl = process.env.BETTER_AUTH_URL || 'http://localhost:3000';
  const verificationLink = `${backendUrl}/api/auth/verify-email?token=${token}`;

  await sendVerificationLinkEmail(normalizedEmail, verificationLink);
  log.info(`Legacy verification email sent to ${normalizedEmail}`);
};

/**
 * Atomically finds and deletes a pending-signup record whose stored tokenHash
 * matches the given raw hash. Identifiers carry the email (not the token), so
 * we scan the active rows and then consume via `deleteMany` — the row-level
 * delete is the lock that makes the second racing click return null instead
 * of double-processing. Identifiers with malformed/expired values are skipped.
 */
const consumePendingSignup = async (
  hashedToken: string
): Promise<{ email: string; name: string } | null> => {
  const now = new Date();
  const candidates = await prisma.verification.findMany({
    where: {
      identifier: { startsWith: PENDING_SIGNUP_PREFIX },
      expiresAt: { gt: now },
    },
  });

  for (const record of candidates) {
    try {
      const payload = JSON.parse(record.value) as PendingSignupPayload;
      if (payload.tokenHash !== hashedToken) continue;

      // deleteMany returns count 0 silently if a concurrent request already
      // consumed this row — we treat that as "token already used".
      const deleted = await prisma.verification.deleteMany({ where: { id: record.id } });
      if (deleted.count === 0) return null;

      return {
        email: record.identifier.slice(PENDING_SIGNUP_PREFIX.length),
        name: payload.name,
      };
    } catch {
      // Malformed value — skip
    }
  }

  return null;
};

/**
 * Issues a signup-complete token after email verification. The returned
 * raw token is placed in the redirect URL so the set-password page can
 * prove the email was verified.
 */
const issueCompletionToken = async (email: string, name: string): Promise<string> => {
  await prisma.verification.deleteMany({
    where: { identifier: `${SIGNUP_COMPLETE_PREFIX}${email}` },
  });

  const token = generateToken();
  const payload: PendingSignupPayload = { tokenHash: sha256(token), name };
  const expiresAt = new Date(Date.now() + COMPLETION_EXPIRY_MINUTES * 60 * 1000);

  await prisma.verification.create({
    data: {
      identifier: `${SIGNUP_COMPLETE_PREFIX}${email}`,
      value: JSON.stringify(payload),
      expiresAt,
    },
  });

  return token;
};

/**
 * Consumes a signup-complete token and returns the captured email+name.
 * Returns null if the token is invalid, expired, OR already consumed by a
 * racing request — the deleteMany count is the atomic lock that ensures
 * exactly one caller sees the payload.
 */
export const consumeCompletionToken = async (
  rawToken: string
): Promise<{ email: string; name: string } | null> => {
  const hashedToken = sha256(rawToken);
  const now = new Date();

  const candidates = await prisma.verification.findMany({
    where: {
      identifier: { startsWith: SIGNUP_COMPLETE_PREFIX },
      expiresAt: { gt: now },
    },
  });

  for (const record of candidates) {
    try {
      const payload = JSON.parse(record.value) as PendingSignupPayload;
      if (payload.tokenHash !== hashedToken) continue;

      const deleted = await prisma.verification.deleteMany({ where: { id: record.id } });
      if (deleted.count === 0) return null;

      return {
        email: record.identifier.slice(SIGNUP_COMPLETE_PREFIX.length),
        name: payload.name,
      };
    } catch {
      // Malformed value — skip
    }
  }

  return null;
};

export const registerEmailVerificationRoutes = (fastify: FastifyInstance): void => {
  // ── Magic link handler — browser GET from the email ──
  fastify.get<{ Querystring: { token?: string } }>(
    '/api/auth/verify-email',
    { config: { rateLimit: rl('auth') } },
    async (request, reply) => {
      const { token } = request.query;
      const frontendUrl = getPrimaryCorsOrigin();

      if (!token) {
        return reply.redirect(`${frontendUrl}/auth/callback?status=error&message=${encodeURIComponent('Missing verification token')}`);
      }

      const hashedToken = sha256(token);

      // ── New flow: pending-signup → issue completion token → status page → set-password ──
      const pending = await consumePendingSignup(hashedToken);
      if (pending) {
        const completionToken = await issueCompletionToken(pending.email, pending.name);
        log.info(`Email verified (pending-signup) for ${pending.email}`);
        // Route through the callback page first so the user sees a clear
        // "Email Verified" confirmation before the set-password form loads.
        return reply.redirect(
          `${frontendUrl}/auth/callback?status=success&type=signup-continue&token=${completionToken}`
        );
      }

      // ── Legacy flow: existing unverified User row ──
      const legacyRecord = await prisma.verification.findFirst({
        where: {
          value: hashedToken,
          identifier: { startsWith: LEGACY_EMAIL_VERIFY_PREFIX },
          expiresAt: { gt: new Date() },
        },
      });

      if (!legacyRecord) {
        return reply.redirect(`${frontendUrl}/auth/callback?status=error&message=${encodeURIComponent('Invalid or expired verification link')}`);
      }

      // deleteMany is the atomic lock — if a concurrent click beat us to it,
      // count is 0 and we surface the "already used" error instead of a race.
      const deletedLegacy = await prisma.verification.deleteMany({ where: { id: legacyRecord.id } });
      if (deletedLegacy.count === 0) {
        return reply.redirect(`${frontendUrl}/auth/callback?status=error&message=${encodeURIComponent('Invalid or expired verification link')}`);
      }

      const email = legacyRecord.identifier.slice(LEGACY_EMAIL_VERIFY_PREFIX.length);
      await prisma.user.update({ where: { email }, data: { emailVerified: true } });

      log.info(`Email verified (legacy) for ${email}`);
      return reply.redirect(`${frontendUrl}/auth/callback?status=success&type=email-verify`);
    }
  );

  // ── Resend verification email — supports both pending-signup and legacy flows ──
  fastify.post<{ Body: { email: string } }>(
    '/api/auth/resend-verification',
    { config: { rateLimit: rl('auth') } },
    async (request, reply) => {
      const { email } = request.body || {};
      if (!email || typeof email !== 'string') {
        return reply.status(400).send({ message: 'Email is required' });
      }

      const normalizedEmail = email.toLowerCase().trim();
      const genericMessage = 'If your email is registered and unverified, a new verification link has been sent.';

      // Cooldown check — look at whichever pending record exists for this email
      const existingToken = await prisma.verification.findFirst({
        where: {
          OR: [
            { identifier: `${PENDING_SIGNUP_PREFIX}${normalizedEmail}` },
            { identifier: `${LEGACY_EMAIL_VERIFY_PREFIX}${normalizedEmail}` },
          ],
        },
        orderBy: { createdAt: 'desc' },
      });

      if (existingToken) {
        const elapsedMs = Date.now() - existingToken.createdAt.getTime();
        if (elapsedMs < RESEND_COOLDOWN_SECONDS * 1000) {
          const waitSeconds = Math.ceil((RESEND_COOLDOWN_SECONDS * 1000 - elapsedMs) / 1000);
          return reply.status(429).send({ message: `Please wait ${waitSeconds} seconds before requesting another email` });
        }
      }

      // ── New flow — pending signup awaiting verification ──
      const pending = await prisma.verification.findFirst({
        where: { identifier: `${PENDING_SIGNUP_PREFIX}${normalizedEmail}` },
      });
      if (pending) {
        try {
          const payload = JSON.parse(pending.value) as PendingSignupPayload;
          await startPendingSignup(normalizedEmail, payload.name);
        } catch (err: any) {
          log.error(`Failed to resend pending-signup to ${normalizedEmail}:`, err.message);
        }
        return reply.send({ message: genericMessage });
      }

      // ── Legacy flow — unverified User row from old flow ──
      const user = await prisma.user.findUnique({ where: { email: normalizedEmail } });
      if (user && !user.emailVerified) {
        try {
          await sendEmailVerification(normalizedEmail);
        } catch (err: any) {
          log.error(`Failed to resend verification to ${normalizedEmail}:`, err.message);
        }
      }

      return reply.send({ message: genericMessage });
    }
  );
};
