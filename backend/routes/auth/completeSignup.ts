// routes/auth/completeSignup.ts
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { auth } from '../../auth/auth.js';
import { prisma } from '../../lib/prisma.js';
import { rl } from '../../middleware/rateLimit.js';
import { sanitizeUser, sanitizeAuthSession } from '../../utils/sanitizeResponse.js';
import { event } from '../../services/analytics/index.js';
import { warmMostRecentSessionForUser } from '../../services/browser-extension/extensionSessionManager.js';
import { createLogger } from '../../utils/logger.js';
import { validatePasswordStrength } from './passwordValidation.js';
import { consumeCompletionToken } from './emailVerification.js';
import { claimPrepaidPurchaseForUser } from '../../payments/prepaidPurchase.js';

const log = createLogger('SIGNUP-COMPLETE');

interface CompleteSignupBody {
  token?: string;
  password?: string;
  confirmPassword?: string;
}

// Builds an internal Better-Auth request that mirrors the incoming fastify
// request's headers (so IP/user-agent/origin checks line up) while forcing
// JSON content-type.
export const buildBetterAuthRequest = (
  path: string,
  body: Record<string, unknown>,
  incoming: FastifyRequest['headers'],
): Request => {
  const url = new URL(path, `http://${incoming.host || 'localhost'}`);
  const headers = new Headers();
  Object.entries(incoming).forEach(([key, value]) => {
    if (value) headers.append(key, String(value));
  });
  headers.set('content-type', 'application/json');
  return new Request(url.toString(), {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  });
};

export const registerCompleteSignupRoute = (fastify: FastifyInstance): void => {
  fastify.post<{ Body: CompleteSignupBody }>(
    '/api/auth/complete-signup',
    { config: { rateLimit: rl('auth') } },
    async (request, reply) => {
      const { token, password, confirmPassword } = request.body || {};

      if (!token || !password || !confirmPassword) {
        return reply.status(400).send({ message: 'Token, password, and confirm password are required' });
      }
      if (password !== confirmPassword) {
        return reply.status(400).send({ code: 'PASSWORD_MISMATCH', message: 'Passwords do not match' });
      }

      const strengthError = validatePasswordStrength(password);
      if (strengthError) {
        return reply.status(400).send({ code: 'WEAK_PASSWORD', message: strengthError });
      }

      const payload = await consumeCompletionToken(token);
      if (!payload) {
        return reply.status(400).send({ code: 'INVALID_TOKEN', message: 'Invalid or expired link. Please sign up again.' });
      }

      const { email, name } = payload;

      const existing = await prisma.user.findUnique({ where: { email } });
      if (existing) {
        return reply.status(409).send({ code: 'USER_ALREADY_EXISTS', message: 'An account with this email already exists' });
      }

      // ── 1. Sign up via Better-Auth (creates User + Account + Session) ──
      const signupReq = buildBetterAuthRequest('/api/auth/sign-up/email', { name, email, password }, request.headers);
      const signupResponse = await auth.handler(signupReq);
      const signupText = signupResponse.body ? await signupResponse.text() : null;

      if (signupResponse.status >= 400 || !signupText) {
        log.error(`Better-Auth sign-up failed for ${email}: status=${signupResponse.status}`);
        return reply.status(signupResponse.status || 500).send({ message: 'Failed to create account' });
      }

      let signupJson: any;
      try {
        signupJson = JSON.parse(signupText);
      } catch {
        return reply.status(500).send({ message: 'Malformed auth response' });
      }
      if (!signupJson.user?.id) {
        return reply.status(500).send({ message: 'Account creation incomplete' });
      }

      const userId = signupJson.user.id;

      // ── 2. Mark verified ──
      // Completion token proves the email was confirmed.
      await prisma.user.update({ where: { id: userId }, data: { emailVerified: true } });
      await claimPrepaidPurchaseForUser(userId, email);

      // ── 3. Kill the sign-up's session ──
      // Better-Auth caches user data (including emailVerified) inside the session
      // cookie for 5 minutes. The cookie just handed back says emailVerified=false
      // because it was signed BEFORE step 2 ran — which means requireAuth would
      // 403 the very next request. Throw the session away and mint a new one.
      await prisma.session.deleteMany({ where: { userId } });

      // ── 4. Sign in to get a fresh session cookie with emailVerified=true ──
      // We bypass the Fastify wildcard (which would block unverified sign-ins);
      // by step 2 the DB row IS verified, and better-auth's own sign-in doesn't
      // gate on emailVerified.
      const signinReq = buildBetterAuthRequest('/api/auth/sign-in/email', { email, password }, request.headers);
      const signinResponse = await auth.handler(signinReq);
      const signinText = signinResponse.body ? await signinResponse.text() : null;

      if (signinResponse.status >= 400 || !signinText) {
        log.error(`Sign-in after complete-signup failed for ${email}: status=${signinResponse.status}`);
        return reply.status(500).send({
          code: 'SIGNIN_AFTER_SIGNUP_FAILED',
          message: 'Account created. Please sign in with your email and password.',
        });
      }

      let signinJson: any;
      try {
        signinJson = JSON.parse(signinText);
      } catch {
        return reply.status(500).send({ message: 'Malformed sign-in response' });
      }

      event.record('user.signed_up', { method: 'email' }, { user_id: userId });
      event.record('user.signed_in', { method: 'email' }, { user_id: userId });

      if (signinJson.user?.slug) {
        warmMostRecentSessionForUser(signinJson.user.slug, userId).catch(() => {});
      }

      // Forward Better-Auth's Set-Cookie headers (the fresh session cookie)
      reply.status(200);
      signinResponse.headers.forEach((value, key) => {
        reply.header(key, value);
      });

      if (signinJson.user) signinJson.user = sanitizeUser(signinJson.user);
      if (signinJson.session) signinJson.session = sanitizeAuthSession(signinJson.session);
      if (signinJson.token) delete signinJson.token;

      log.info(`Account created + signed in for ${email}`);
      return reply.send(JSON.stringify(signinJson));
    }
  );
};
