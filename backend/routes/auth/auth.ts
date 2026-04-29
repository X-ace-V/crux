// routes/auth/auth.ts
import type { FastifyInstance } from "fastify";
import { auth } from "../../auth/auth.js";
import { requireAuth } from "../../auth/authMiddleware.js";
import { rl } from '../../middleware/rateLimit.js';
import { sanitizeUser, sanitizeAuthSession } from '../../utils/sanitizeResponse.js';
import { stopUserSessions } from '../../services/session/sessionManager.js';
import { globalState } from '../../state.js';
import { createLogger } from '../../utils/logger.js';
import { event } from '../../services/analytics/index.js';
import { registerForgotPasswordRoutes } from './forgotPassword.js';
import { registerEmailVerificationRoutes, startPendingSignup } from './emailVerification.js';
import { registerCompleteSignupRoute } from './completeSignup.js';
import { prisma } from '../../lib/prisma.js';
import { primeUserSlugCache } from '../../lib/userSlug.js';
import { warmMostRecentSessionForUser } from '../../services/browser-extension/extensionSessionManager.js';
import { getFrontendBaseUrl } from '../../utils/corsOrigins.js';

const log = createLogger('AUTH');

export const registerAuthRoutes = (fastify: FastifyInstance): void => {
  registerForgotPasswordRoutes(fastify);
  registerEmailVerificationRoutes(fastify);
  registerCompleteSignupRoute(fastify);

  // ── Signup (phase 1) — capture {name, email} and email a verification link ──
  // Password is collected later via /api/auth/complete-signup, so no User row
  // is created here. Any stale unverified User from the old flow is wiped so
  // the email can be re-used cleanly.
  fastify.post<{ Body: { name?: string; email?: string } }>(
    '/api/auth/sign-up/email',
    { config: { rateLimit: rl('auth') } },
    async (request, reply) => {
      const { name, email } = request.body || {};

      if (!name || typeof name !== 'string' || !name.trim()) {
        return reply.status(400).send({ message: 'Name is required' });
      }
      // Structural check — same shape the frontend enforces. Defense in depth for non-web clients.
      const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
      if (!email || typeof email !== 'string' || !EMAIL_RE.test(email.trim())) {
        return reply.status(400).send({ message: 'A valid email is required' });
      }

      const normalizedEmail = email.toLowerCase().trim();
      const existingUser = await prisma.user.findUnique({ where: { email: normalizedEmail } });

      if (existingUser?.emailVerified) {
        return reply.status(409).send({ code: 'USER_ALREADY_EXISTS', message: 'An account with this email already exists' });
      }

      // Existing but unverified — remnant of the old "password-at-signup" flow.
      // deleteMany is idempotent, so two parallel signups for the same email
      // don't race into P2025 on the second delete. Cascades to Session + Account.
      if (existingUser) {
        const cleared = await prisma.user.deleteMany({ where: { id: existingUser.id } });
        if (cleared.count > 0) log.info(`Cleared stale unverified user ${normalizedEmail} to allow re-signup`);
      }

      try {
        await startPendingSignup(normalizedEmail, name.trim());
      } catch (err: any) {
        log.error(`Failed to start pending signup for ${normalizedEmail}:`, err.message);
        return reply.status(500).send({ message: 'Failed to send verification email' });
      }

      return reply.status(200).send({
        email: normalizedEmail,
        verificationRequired: true,
      });
    }
  );

  fastify.route({
    method: ["GET", "POST"],
    url: "/api/auth/*",
    config: { rateLimit: rl('auth') },
    async handler(request, reply) {
      const isSignin = request.url.includes('/sign-in/email') && request.method === 'POST';
      const perfStart = isSignin ? performance.now() : 0;
      let perfCheckpoint = perfStart;
      const perfLog = (label: string) => {
        if (!isSignin) return;
        const now = performance.now();
        log.info(`[PERF] ${label}: +${(now - perfCheckpoint).toFixed(1)}ms  (total ${(now - perfStart).toFixed(1)}ms)`);
        perfCheckpoint = now;
      };

      // ── Pre-check: block unverified email users on sign-in ──
      if (isSignin) {
        const body = request.body as any;
        if (body?.email) {
          const user = await prisma.user.findUnique({
            where: { email: body.email.toLowerCase().trim() },
            select: { emailVerified: true },
          });
          perfLog('email-verified pre-check query');
          if (user && !user.emailVerified) {
            return reply.status(403).send({
              code: 'EMAIL_NOT_VERIFIED',
              message: 'Please verify your email address before signing in. Check your inbox for the verification link.',
            });
          }
        }
      }

      const url = new URL(
        request.url,
        `http://${request.headers.host}`
      );

      const headers = new Headers();
      Object.entries(request.headers).forEach(([key, value]) => {
        if (value) headers.append(key, String(value));
      });

      const req = new Request(url.toString(), {
        method: request.method,
        headers,
        ...(request.body ? { body: JSON.stringify(request.body) } : {}),
      });

      const response = await auth.handler(req);
      perfLog('better-auth handler (incl. scrypt + DB lookups)');
      const responseText = response.body ? await response.text() : null;

      // ── Normal response ──
      reply.status(response.status);
      response.headers.forEach((value, key) => {
        reply.header(key, value);
      });

      if (responseText) {
        try {
          const json = JSON.parse(responseText);
          if (json.user) json.user = sanitizeUser(json.user);
          if (json.session) json.session = sanitizeAuthSession(json.session);
          // Sign-up response has token at top level
          if (json.token) delete json.token;

          // Analytics: track auth lifecycle (only on success — opaque user_id only)
          if (response.status < 400 && json.user?.id) {
            if (request.url.includes('/sign-up/')) {
              event.record('user.signed_up', { method: request.url.split('/sign-up/')[1]?.split('?')[0] }, { user_id: json.user.id });
            } else if (request.url.includes('/sign-in/')) {
              event.record('user.signed_in', { method: request.url.split('/sign-in/')[1]?.split('?')[0] }, { user_id: json.user.id });
              if (json.user.slug) {
                const { id: userId, slug } = json.user;
                // Cache prime — next call (/api/local-token/issue) hits requireAuth → resolveUserSlug; without this it would pay a Neon round-trip
                primeUserSlugCache(userId, slug);
                // Pre-spawn OpenCode so the first message after login lands on a warm server — deferred so its sync prelude never runs before response flush
                setImmediate(() => {
                  warmMostRecentSessionForUser(slug, userId).catch(() => {});
                });
              }
            }
          } else if (response.status >= 400 && request.url.includes('/sign-in/')) {
            event.record('user.sign_in_failed', { status: response.status }, { level: 'warn' });
          }

          reply.send(JSON.stringify(json));
          perfLog('response serialized + sent');
        } catch {
          // Not JSON (e.g. HTML redirect) — send as-is
          reply.send(responseText);
        }
      } else {
        reply.send();
      }
    },
  });

  // Serves a browser page that POSTs to Better Auth client-side — required so cookies land in the browser context
  fastify.get("/api/auth/login/google", { config: { rateLimit: rl('auth') } }, async (request, reply) => {
    // callbackURL has to be a single URL whose host is in trustedOrigins.
    // Prefer FRONTEND_URL — CORS_ORIGIN is an allow-list and its ordering
    // is a CORS detail, not the right thing to use for redirects.
    const callbackURL = getFrontendBaseUrl();
    reply.type("text/html").send(`<!DOCTYPE html>
<html><body><p>Redirecting to Google...</p><script>
fetch('/api/auth/sign-in/social', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ provider: 'google', callbackURL: '${callbackURL}' }),
  credentials: 'include'
}).then(r => r.json()).then(d => {
  if (d.url) window.location.href = d.url;
  else document.body.textContent = 'Error: ' + JSON.stringify(d);
}).catch(e => document.body.textContent = 'Error: ' + e.message);
</script></body></html>`);
  });

  fastify.get(
    "/api/auth/me",
    { preHandler: requireAuth, config: { rateLimit: rl('read') } },
    async (req, reply) => {
      reply.send({
        user: sanitizeUser((req as any).authUser),
        session: sanitizeAuthSession((req as any).authSession),
      });
    }
  );

  // Logout: stop user's sessions, disconnect SSE, then sign out
  fastify.post(
    "/api/auth/logout",
    { preHandler: requireAuth, config: { rateLimit: rl('auth') } },
    async (req, reply) => {
      const userId = (req as any).authUser?.id;
      const userSlug = (req as any).authUser?.slug;

      if (userId) {
        const stopped = await stopUserSessions(userId);
        log.debug(`Logout cleanup: stopped ${stopped} session(s)`);
        event.record('user.signed_out', { sessions_stopped: stopped }, { user_id: userId });
      }

      // Close the user's SQLite connection so the next login gets a fresh one
      if (userSlug) {
        const { closeDatabase } = await import('../../services/storage/database.js');
        closeDatabase(userSlug);
        log.debug('Closed user database');
      }

      // SSE clients disconnect on navigation — clear the boot session reference
      globalState.bootSessionId = null;

      // Forward to Better Auth sign-out to clear the session cookie
      const url = new URL(
        '/api/auth/sign-out',
        `http://${req.headers.host}`
      );
      const headers = new Headers();
      Object.entries(req.headers).forEach(([key, value]) => {
        if (value) headers.append(key, String(value));
      });
      const signOutReq = new Request(url.toString(), {
        method: 'POST',
        headers,
      });
      const response = await auth.handler(signOutReq);

      reply.status(response.status);
      response.headers.forEach((value, key) => {
        reply.header(key, value);
      });
      reply.send({ success: true });
    }
  );
};
