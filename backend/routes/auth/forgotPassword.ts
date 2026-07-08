// routes/auth/forgotPassword.ts
import type { FastifyInstance } from 'fastify';
import { prisma } from '../../lib/prisma.js';
import { rl } from '../../middleware/rateLimit.js';
import { sendOtpEmail } from '../../services/email/mailer.js';
import { generateToken, sha256 } from '../../services/otp/core.js';
import { storeOtp, verifyOtp } from '../../services/otp/verification.js';
import { createLogger } from '../../utils/logger.js';

const log = createLogger('FORGOT-PASSWORD');

const OTP_EXPIRY_MINUTES = 10;
const RESET_TOKEN_EXPIRY_MINUTES = 15;
const MAX_OTP_ATTEMPTS = 5;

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

      // Store a hashed, single-use OTP (self-invalidates after MAX_OTP_ATTEMPTS).
      const otp = await storeOtp(`otp:${normalizedEmail}`, OTP_EXPIRY_MINUTES);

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

      // raceSafe:false preserves the original throwing delete on the consume path.
      const verified = await verifyOtp(`otp:${normalizedEmail}`, otp, MAX_OTP_ATTEMPTS, false);
      if (!verified) {
        return reply.status(400).send({ message: 'Invalid or expired code' });
      }

      // OTP verified — issue a short-lived reset token
      const resetToken = generateToken();
      const hashedToken = sha256(resetToken);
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

      const hashedToken = sha256(resetToken);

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
