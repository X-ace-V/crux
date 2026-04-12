// routes/auth/emailVerification.ts
import type { FastifyInstance } from 'fastify';
import crypto from 'crypto';
import { prisma } from '../../lib/prisma.js';
import { rl } from '../../middleware/rateLimit.js';
import { sendVerificationLinkEmail } from '../../services/email/mailer.js';
import { createLogger } from '../../utils/logger.js';

const log = createLogger('EMAIL-VERIFY');

const VERIFICATION_EXPIRY_MINUTES = 5;
const RESEND_COOLDOWN_SECONDS = 60;

const IDENTIFIER_PREFIX = 'email-verify:';

/**
 * Generates a verification token, stores its hash, and sends the magic link.
 * Caller is responsible for catching errors (fire-and-forget is fine on signup).
 */
export const sendEmailVerification = async (email: string): Promise<void> => {
  const normalizedEmail = email.toLowerCase().trim();

  await prisma.verification.deleteMany({ where: { identifier: `${IDENTIFIER_PREFIX}${normalizedEmail}` } });

  const token = crypto.randomBytes(32).toString('hex');
  const hashedToken = crypto.createHash('sha256').update(token).digest('hex');
  const expiresAt = new Date(Date.now() + VERIFICATION_EXPIRY_MINUTES * 60 * 1000);

  await prisma.verification.create({
    data: {
      identifier: `${IDENTIFIER_PREFIX}${normalizedEmail}`,
      value: hashedToken,
      expiresAt,
    },
  });

  const backendUrl = process.env.BETTER_AUTH_URL || 'http://localhost:3000';
  const verificationLink = `${backendUrl}/api/auth/verify-email?token=${token}`;

  await sendVerificationLinkEmail(normalizedEmail, verificationLink);
  log.info(`Verification email sent to ${normalizedEmail}`);
};

export const registerEmailVerificationRoutes = (fastify: FastifyInstance): void => {
  // ── Magic link handler — browser GET from the email ──
  fastify.get<{ Querystring: { token?: string } }>(
    '/api/auth/verify-email',
    { config: { rateLimit: rl('auth') } },
    async (request, reply) => {
      const { token } = request.query;
      const frontendUrl = process.env.CORS_ORIGIN || 'http://localhost:5173';

      if (!token) {
        return reply.redirect(`${frontendUrl}/auth/callback?status=error&message=${encodeURIComponent('Missing verification token')}`);
      }

      const hashedToken = crypto.createHash('sha256').update(token).digest('hex');

      const record = await prisma.verification.findFirst({
        where: {
          value: hashedToken,
          identifier: { startsWith: IDENTIFIER_PREFIX },
          expiresAt: { gt: new Date() },
        },
      });

      if (!record) {
        return reply.redirect(`${frontendUrl}/auth/callback?status=error&message=${encodeURIComponent('Invalid or expired verification link')}`);
      }

      const email = record.identifier.replace(IDENTIFIER_PREFIX, '');

      await prisma.user.update({
        where: { email },
        data: { emailVerified: true },
      });

      await prisma.verification.delete({ where: { id: record.id } });

      log.info(`Email verified for ${email}`);
      return reply.redirect(`${frontendUrl}/auth/callback?status=success&type=email-verify`);
    }
  );

  // ── Resend verification email ──
  fastify.post<{ Body: { email: string } }>(
    '/api/auth/resend-verification',
    { config: { rateLimit: rl('auth') } },
    async (request, reply) => {
      const { email } = request.body || {};
      if (!email || typeof email !== 'string') {
        return reply.status(400).send({ message: 'Email is required' });
      }

      const normalizedEmail = email.toLowerCase().trim();

      // Enforce cooldown — prevent spam
      const existingToken = await prisma.verification.findFirst({
        where: { identifier: `${IDENTIFIER_PREFIX}${normalizedEmail}` },
      });

      if (existingToken) {
        const elapsedMs = Date.now() - existingToken.createdAt.getTime();
        if (elapsedMs < RESEND_COOLDOWN_SECONDS * 1000) {
          const waitSeconds = Math.ceil((RESEND_COOLDOWN_SECONDS * 1000 - elapsedMs) / 1000);
          return reply.status(429).send({ message: `Please wait ${waitSeconds} seconds before requesting another email` });
        }
      }

      // Generic response to prevent email enumeration
      const genericMessage = 'If your email is registered and unverified, a new verification link has been sent.';

      const user = await prisma.user.findUnique({ where: { email: normalizedEmail } });
      if (!user || user.emailVerified) {
        return reply.send({ message: genericMessage });
      }

      try {
        await sendEmailVerification(normalizedEmail);
      } catch (err: any) {
        log.error(`Failed to resend verification to ${normalizedEmail}:`, err.message);
      }

      return reply.send({ message: genericMessage });
    }
  );
};
