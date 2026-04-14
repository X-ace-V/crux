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
import { validatePasswordStrength } from './passwordValidation.js';
import { registerForgotPasswordRoutes } from './forgotPassword.js';
import { registerEmailVerificationRoutes, sendEmailVerification } from './emailVerification.js';
import { prisma } from '../../lib/prisma.js';
import { warmMostRecentSessionForUser } from '../../services/browser-extension/extensionSessionManager.js';

const log = createLogger('AUTH');

export const registerAuthRoutes = (fastify: FastifyInstance): void => {
  registerForgotPasswordRoutes(fastify);
  registerEmailVerificationRoutes(fastify);
  fastify.route({
    method: ["GET", "POST"],
    url: "/api/auth/*",
    config: { rateLimit: rl('auth') },
    async handler(request, reply) {
      const isSignup = request.url.includes('/sign-up/email') && request.method === 'POST';
      const isSignin = request.url.includes('/sign-in/email') && request.method === 'POST';

      // ── Pre-check: validate password strength on signup ──
      if (isSignup) {
        const body = request.body as any;
        if (body?.password) {
          const error = validatePasswordStrength(body.password);
          if (error) {
            return reply.status(400).send({ message: error });
          }
        }
      }

      // ── Pre-check: block unverified email users on sign-in ──
      if (isSignin) {
        const body = request.body as any;
        if (body?.email) {
          const user = await prisma.user.findUnique({
            where: { email: body.email.toLowerCase().trim() },
          });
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
      const responseText = response.body ? await response.text() : null;

      // ── Post-signup: send verification email, suppress session ──
      if (isSignup && response.status < 400 && responseText) {
        try {
          const json = JSON.parse(responseText);
          if (json.user?.id && json.user?.email) {
            sendEmailVerification(json.user.email).catch((err) => {
              log.error('Failed to send verification email:', err.message);
            });

            // Unverified users must not hold a session — delete what Better-Auth just created
            await prisma.session.deleteMany({ where: { userId: json.user.id } });

            event.record('user.signed_up', { method: 'email' }, { user_id: json.user.id });

            // Return WITHOUT Better-Auth's Set-Cookie headers
            return reply.status(200).send({
              user: sanitizeUser(json.user),
              verificationRequired: true,
            });
          }
        } catch {
          // JSON parse failed — fall through to normal handling
        }
      }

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
              // Pre-spawn OpenCode for the user's most-recent extension session so
              // the first message after login lands on a warm server.
              if (json.user.slug) {
                warmMostRecentSessionForUser(json.user.slug, json.user.id).catch(() => {});
              }
            }
          } else if (response.status >= 400 && request.url.includes('/sign-in/')) {
            event.record('user.sign_in_failed', { status: response.status }, { level: 'warn' });
          }

          reply.send(JSON.stringify(json));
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
    const callbackURL = process.env.CORS_ORIGIN || "http://localhost:5173";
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
