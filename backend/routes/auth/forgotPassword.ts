// routes/auth/forgotPassword.ts
import type { FastifyInstance } from 'fastify';
import crypto from 'crypto';
import { prisma } from '../../lib/prisma.js';
import { rl } from '../../middleware/rateLimit.js';
import { sendOtpEmail } from '../../services/email/mailer.js';
import { createLogger } from '../../utils/logger.js';

const log = createLogger('FORGOT-PASSWORD');

const OTP_LENGTH = 6;
const OTP_EXPIRY_MINUTES = 10;
const RESET_TOKEN_EXPIRY_MINUTES = 15;
const MAX_OTP_ATTEMPTS = 5;

const generateOtp = (): string => {
  const bytes = crypto.randomBytes(4);
  const num = bytes.readUInt32BE(0) % 1_000_000;
  return num.toString().padStart(OTP_LENGTH, '0');
};

const generateResetToken = (): string => crypto.randomBytes(32).toString('hex');

export const registerForgotPasswordRoutes = (fastify: FastifyInstance): void => {
  // ── Step 1: Request OTP ──
  fastify.post<{ Body: { email: string } }>(
    '/api/auth/forgot-password',
    { config: { rateLimit: rl('auth') } },
    async (request, reply) => {
      const { email } = request.body || {};
      if (!email || typeof email !== 'string') {
        return reply.status(400).send({ message: 'Email is required' });
      }

      const normalizedEmail = email.toLowerCase().trim();

      // Always return success to prevent email enumeration
      const user = await prisma.user.findUnique({ where: { email: normalizedEmail } });
      if (!user) {
        log.debug(`Forgot-password request for non-existent email: ${normalizedEmail}`);
        return reply.send({ message: 'If an account exists with this email, a reset code has been sent.' });
      }

      // Check the user has a password-based account (not OAuth-only)
      const credentialAccount = await prisma.account.findFirst({
        where: { userId: user.id, providerId: 'credential' },
      });
      if (!credentialAccount) {
        log.debug(`Forgot-password: user ${normalizedEmail} has no credential account (OAuth-only)`);
        return reply.send({ message: 'If an account exists with this email, a reset code has been sent.' });
      }

      // Clear any previous OTPs for this email
      await prisma.verification.deleteMany({ where: { identifier: `otp:${normalizedEmail}` } });

      const otp = generateOtp();
      const expiresAt = new Date(Date.now() + OTP_EXPIRY_MINUTES * 60 * 1000);

      // Store OTP hashed so DB compromise doesn't leak codes. `attempts` counts
      // wrong guesses so the code self-invalidates after MAX_OTP_ATTEMPTS.
      const hashedOtp = crypto.createHash('sha256').update(otp).digest('hex');
      await prisma.verification.create({
        data: {
          identifier: `otp:${normalizedEmail}`,
          value: JSON.stringify({ hash: hashedOtp, attempts: 0 }),
          expiresAt,
        },
      });

      await sendOtpEmail(normalizedEmail, otp);
      log.info(`OTP generated for ${normalizedEmail}`);

      return reply.send({ message: 'If an account exists with this email, a reset code has been sent.' });
    }
  );

  // ── Step 2: Verify OTP → get reset token ──
  fastify.post<{ Body: { email: string; otp: string } }>(
    '/api/auth/verify-otp',
    { config: { rateLimit: rl('auth') } },
    async (request, reply) => {
      const { email, otp } = request.body || {};
      if (!email || !otp) {
        return reply.status(400).send({ message: 'Email and OTP are required' });
      }

      const normalizedEmail = email.toLowerCase().trim();
      const hashedOtp = crypto.createHash('sha256').update(otp).digest('hex');

      const record = await prisma.verification.findFirst({
        where: {
          identifier: `otp:${normalizedEmail}`,
          expiresAt: { gt: new Date() },
        },
      });

      if (!record) {
        return reply.status(400).send({ message: 'Invalid or expired code' });
      }

      // Records created before the {hash, attempts} format change stored the
      // OTP as a bare sha256 hex string. Tolerate those legacy values so codes
      // issued in the minutes before a deploy still verify after restart.
      let stored: { hash: string; attempts?: number } | null = null;
      try {
        const parsed = JSON.parse(record.value);
        if (parsed && typeof parsed === 'object' && typeof parsed.hash === 'string') {
          stored = parsed;
        }
      } catch {
        // Legacy bare-hash value — handled via the record.value comparison below.
      }

      const hashMatches = stored ? stored.hash === hashedOtp : record.value === hashedOtp;

      if (!hashMatches) {
        // Wrong guess — bump the per-code attempt counter and invalidate the
        // code once too many wrong guesses land within its validity window.
        // Legacy bare-hash records carry no attempts counter (they expire within
        // minutes), so the cap only applies to the new format.
        if (stored) {
          const attempts = (stored.attempts ?? 0) + 1;
          if (attempts >= MAX_OTP_ATTEMPTS) {
            await prisma.verification.delete({ where: { id: record.id } });
          } else {
            await prisma.verification.update({
              where: { id: record.id },
              data: { value: JSON.stringify({ ...stored, attempts }) },
            });
          }
        }
        return reply.status(400).send({ message: 'Invalid or expired code' });
      }

      // OTP verified — delete it and issue a short-lived reset token
      await prisma.verification.delete({ where: { id: record.id } });

      const resetToken = generateResetToken();
      const hashedToken = crypto.createHash('sha256').update(resetToken).digest('hex');
      const tokenExpiry = new Date(Date.now() + RESET_TOKEN_EXPIRY_MINUTES * 60 * 1000);

      await prisma.verification.create({
        data: {
          identifier: `reset:${normalizedEmail}`,
          value: hashedToken,
          expiresAt: tokenExpiry,
        },
      });

      return reply.send({ resetToken });
    }
  );

  // ── Step 3: Reset password ──
  fastify.post<{ Body: { email: string; resetToken: string; newPassword: string } }>(
    '/api/auth/reset-password',
    { config: { rateLimit: rl('auth') } },
    async (request, reply) => {
      const { email, resetToken, newPassword } = request.body || {};
      if (!email || !resetToken || !newPassword) {
        return reply.status(400).send({ message: 'Email, reset token, and new password are required' });
      }

      const normalizedEmail = email.toLowerCase().trim();

      // Validate password strength
      const { validatePasswordStrength } = await import('./passwordValidation.js');
      const strengthError = validatePasswordStrength(newPassword);
      if (strengthError) {
        return reply.status(400).send({ message: strengthError });
      }

      const hashedToken = crypto.createHash('sha256').update(resetToken).digest('hex');

      const record = await prisma.verification.findFirst({
        where: {
          identifier: `reset:${normalizedEmail}`,
          value: hashedToken,
          expiresAt: { gt: new Date() },
        },
      });

      if (!record) {
        return reply.status(400).send({ message: 'Invalid or expired reset token' });
      }

      // Token verified — delete it
      await prisma.verification.delete({ where: { id: record.id } });

      // Hash the new password and update the credential account
      const { hashPassword } = await import('better-auth/crypto');
      const hashedPassword = await hashPassword(newPassword);

      const user = await prisma.user.findUnique({ where: { email: normalizedEmail } });
      if (!user) {
        return reply.status(400).send({ message: 'Account not found' });
      }

      await prisma.account.updateMany({
        where: { userId: user.id, providerId: 'credential' },
        data: { password: hashedPassword },
      });

      // Invalidate all existing sessions for security
      await prisma.session.deleteMany({ where: { userId: user.id } });

      log.info(`Password reset for ${normalizedEmail}`);
      return reply.send({ message: 'Password reset successful. Please sign in with your new password.' });
    }
  );
};
