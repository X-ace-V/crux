// routes/auth/auth.ts
import type { FastifyInstance } from "fastify";
import { fromNodeHeaders } from 'better-auth/node';
import { auth, SESSION_EXPIRY_SECONDS } from "../../auth/auth.js";
import { requireAuth } from "../../auth/authMiddleware.js";
import { rl } from '../../middleware/rateLimit.js';
import { sanitizeUser, sanitizeAuthSession } from '../../utils/sanitizeResponse.js';
import { stopUserSessions } from '../../services/session/sessionManager.js';
import { globalState } from '../../state.js';
import { createLogger } from '../../utils/logger.js';
import { event } from '../../services/analytics/index.js';
import { registerForgotPasswordRoutes } from './forgotPassword.js';
import { registerEmailVerificationRoutes, startPendingSignup } from './emailVerification.js';
import { registerCompleteSignupRoute, buildBetterAuthRequest } from './completeSignup.js';
import { storeOtp, verifyOtp } from '../../services/otp/verification.js';
import { sendLoginOtpEmail } from '../../services/email/mailer.js';
import { prisma } from '../../lib/prisma.js';
import { primeUserSlugCache, resolveUserSlug } from '../../lib/userSlug.js';
import { warmMostRecentSessionForUser } from '../../services/browser-extension/extensionSessionManager.js';
import { signLocalToken } from '../../auth/jwtKeys.js';
import { mintBridge, consumeBridge } from '../../auth/signinBridge.js';
import { getPublicBackendUrl } from '../../utils/publicBackendUrl.js';
import { claimPrepaidPurchaseForUser } from '../../payments/prepaidPurchase.js';

const log = createLogger('AUTH');

// ── Login OTP: every email/password login needs an emailed code before a
// session is issued. Google OAuth is exempt (carries its own second factor). ──
const LOGIN_OTP_PREFIX = 'login-otp:';
const LOGIN_OTP_EXPIRY_MINUTES = 5;
const LOGIN_OTP_MAX_ATTEMPTS = 5;
const LOGIN_OTP_RESEND_COOLDOWN_SECONDS = 60;

// ── Demo-account OTP bypass ──
// Reviewer/demo accounts (YC, investor walkthroughs) sign in on a mailbox that
// receives nothing, so the login OTP would lock them out permanently. Emails
// listed here skip the gate and keep the session better-auth already issued.
// Password is still fully enforced — this waives the second factor, not the first.
//
// Set via env only, never hardcoded: DEMO_NO_OTP_EMAILS=demo@crux.test
// Comma-separated. Unset (the default) means no account can bypass, so dev and
// any environment that forgets to set it keep the normal OTP flow.
const DEMO_NO_OTP_EMAILS = new Set(
  (process.env.DEMO_NO_OTP_EMAILS || '')
    .split(',')
    .map((entry) => entry.trim().toLowerCase())
    .filter(Boolean),
);

if (DEMO_NO_OTP_EMAILS.size > 0) {
  log.warn(
    `Login OTP bypass active for ${DEMO_NO_OTP_EMAILS.size} demo account(s): ` +
    `${[...DEMO_NO_OTP_EMAILS].join(', ')} — unset DEMO_NO_OTP_EMAILS to disable.`,
  );
}

const EMAIL_NOT_VERIFIED_RESPONSE = {
  code: 'EMAIL_NOT_VERIFIED',
  message: 'Please verify your email address before signing in. Check your inbox for the verification link.',
} as const;

// Runs better-auth's email sign-in internally and parses the JSON body.
const betterAuthSignIn = async (
  email: string,
  password: string,
  incomingHeaders: Parameters<typeof buildBetterAuthRequest>[2],
): Promise<{ response: Response; json: any }> => {
  const req = buildBetterAuthRequest('/api/auth/sign-in/email', { email, password }, incomingHeaders);
  const response = await auth.handler(req);
  const text = response.body ? await response.text() : null;
  let json: any = null;
  if (text) {
    try {
      json = JSON.parse(text);
    } catch {
      // Non-JSON body — callers treat as failure
    }
  }
  return { response, json };
};

// Drops the session a credential check just created so its cookie is never usable.
const discardValidationSession = async (json: any): Promise<void> => {
  if (json?.token) {
    await prisma.session.deleteMany({ where: { token: json.token } });
  } else if (json?.user?.id) {
    await prisma.session.deleteMany({ where: { userId: json.user.id } });
  }
};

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

      // Generic response returned for every syntactically-valid email, whether
      // or not an account already exists. Diverging here (e.g. 409
      // USER_ALREADY_EXISTS) would turn this endpoint into an account
      // enumeration oracle.
      const genericResponse = {
        email: normalizedEmail,
        verificationRequired: true,
        verificationMethod: 'otp' as const,
      };

      const existingUser = await prisma.user.findUnique({ where: { email: normalizedEmail } });

      // Already-verified account: do NOT start a new signup or reveal existence.
      // Branch server-side and return the identical generic response.
      if (existingUser?.emailVerified) {
        return reply.status(200).send(genericResponse);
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

      return reply.status(200).send(genericResponse);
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
            return reply.status(403).send(EMAIL_NOT_VERIFIED_RESPONSE);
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

      // ── Login OTP gate: password proved, but the session is withheld until
      // the emailed code is verified via /api/auth/verify-login-otp. Failure
      // responses fall through untouched. ──
      if (isSignin && response.status < 400 && responseText) {
        let json: any = null;
        try {
          json = JSON.parse(responseText);
        } catch {
          // Non-JSON — fall through to normal handling
        }
        if (json?.user?.id) {
          const bodyEmail = (request.body as any)?.email;
          const otpEmail = String(
            typeof bodyEmail === 'string' && bodyEmail ? bodyEmail : json.user.email,
          ).toLowerCase().trim();

          // Demo accounts fall straight through to the normal success path below,
          // keeping the session cookie better-auth just set — no discard, no email.
          if (DEMO_NO_OTP_EMAILS.has(otpEmail)) {
            log.info(`Login OTP bypassed for demo account ${otpEmail}`);
            perfLog('demo account — login OTP bypassed');
          } else {
            // The cookie in this response is never forwarded; drop its session row too.
            await discardValidationSession(json);

            try {
              const loginOtp = await storeOtp(`${LOGIN_OTP_PREFIX}${otpEmail}`, LOGIN_OTP_EXPIRY_MINUTES);
              await sendLoginOtpEmail(otpEmail, loginOtp);
            } catch (err: any) {
              log.error(`Failed to send login OTP to ${otpEmail}:`, err?.message || err);
              return reply.status(500).send({ message: 'Failed to send verification code' });
            }

            perfLog('login OTP stored + emailed');
            return reply.status(200).send({ status: 'LOGIN_OTP_REQUIRED' });
          }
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

  // ── Login OTP step 2: code + password → real session ──
  // The frontend holds the password in form state through the OTP step (same
  // pattern as complete-signup receiving the password at its final step).
  fastify.post<{ Body: { email?: string; password?: string; otp?: string } }>(
    '/api/auth/verify-login-otp',
    { config: { rateLimit: rl('auth') } },
    async (request, reply) => {
      const { email, password, otp } = request.body || {};
      if (
        !email || typeof email !== 'string' ||
        !password || typeof password !== 'string' ||
        !otp || typeof otp !== 'string'
      ) {
        return reply.status(400).send({ message: 'Email, password, and verification code are required' });
      }

      const normalizedEmail = email.toLowerCase().trim();
      const normalizedOtp = otp.trim();
      if (!/^\d{6}$/.test(normalizedOtp)) {
        return reply.status(400).send({ code: 'INVALID_LOGIN_OTP', message: 'Invalid or expired verification code' });
      }

      // Same gate as the sign-in pre-check — this route must not become a bypass.
      const gate = await prisma.user.findUnique({
        where: { email: normalizedEmail },
        select: { emailVerified: true },
      });
      if (gate && !gate.emailVerified) {
        return reply.status(403).send(EMAIL_NOT_VERIFIED_RESPONSE);
      }

      const verified = await verifyOtp(
        `${LOGIN_OTP_PREFIX}${normalizedEmail}`,
        normalizedOtp,
        LOGIN_OTP_MAX_ATTEMPTS,
        true,
      );
      if (!verified) {
        return reply.status(400).send({ code: 'INVALID_LOGIN_OTP', message: 'Invalid or expired verification code' });
      }

      // OTP proven — perform the real sign-in and return the session like the
      // old sign-in success path did.
      const { response, json } = await betterAuthSignIn(normalizedEmail, password, request.headers);
      if (response.status >= 400 || !json?.user?.id) {
        event.record('user.sign_in_failed', { status: response.status }, { level: 'warn' });
        return reply
          .status(response.status >= 400 ? response.status : 500)
          .send(json ?? { message: 'Sign in failed' });
      }

      reply.status(200);
      response.headers.forEach((value, key) => {
        reply.header(key, value);
      });

      if (json.user) json.user = sanitizeUser(json.user);
      if (json.session) json.session = sanitizeAuthSession(json.session);
      if (json.token) delete json.token;

      event.record('user.signed_in', { method: 'email' }, { user_id: json.user.id });
      if (json.user.slug) {
        const { id: userId, slug } = json.user;
        primeUserSlugCache(userId, slug);
        setImmediate(() => {
          warmMostRecentSessionForUser(slug, userId).catch(() => {});
        });
      }

      log.info(`Login OTP verified — session issued for ${normalizedEmail}`);
      return reply.send(JSON.stringify(json));
    },
  );

  // ── Login OTP resend — password re-checked so codes never go out on an email alone ──
  fastify.post<{ Body: { email?: string; password?: string } }>(
    '/api/auth/resend-login-otp',
    { config: { rateLimit: rl('auth') } },
    async (request, reply) => {
      const { email, password } = request.body || {};
      if (!email || typeof email !== 'string' || !password || typeof password !== 'string') {
        return reply.status(400).send({ message: 'Email and password are required' });
      }

      const normalizedEmail = email.toLowerCase().trim();

      const gate = await prisma.user.findUnique({
        where: { email: normalizedEmail },
        select: { emailVerified: true },
      });
      if (gate && !gate.emailVerified) {
        return reply.status(403).send(EMAIL_NOT_VERIFIED_RESPONSE);
      }

      const { response, json } = await betterAuthSignIn(normalizedEmail, password, request.headers);
      if (response.status >= 400 || !json?.user?.id) {
        return reply
          .status(response.status >= 400 ? response.status : 500)
          .send(json ?? { message: 'Sign in failed' });
      }
      await discardValidationSession(json);

      // 60s server-side cooldown, mirroring the signup resend.
      const existing = await prisma.verification.findFirst({
        where: { identifier: `${LOGIN_OTP_PREFIX}${normalizedEmail}` },
        orderBy: { createdAt: 'desc' },
      });
      if (existing) {
        const elapsedMs = Date.now() - existing.createdAt.getTime();
        if (elapsedMs < LOGIN_OTP_RESEND_COOLDOWN_SECONDS * 1000) {
          const waitSeconds = Math.ceil((LOGIN_OTP_RESEND_COOLDOWN_SECONDS * 1000 - elapsedMs) / 1000);
          return reply.status(429).send({ message: `Please wait ${waitSeconds} seconds before requesting another code` });
        }
      }

      try {
        const loginOtp = await storeOtp(`${LOGIN_OTP_PREFIX}${normalizedEmail}`, LOGIN_OTP_EXPIRY_MINUTES);
        await sendLoginOtpEmail(normalizedEmail, loginOtp);
      } catch (err: any) {
        log.error(`Failed to resend login OTP to ${normalizedEmail}:`, err?.message || err);
        return reply.status(500).send({ message: 'Failed to send verification code' });
      }

      return reply.send({ message: 'Verification code sent' });
    },
  );

  // Serves a browser page that POSTs to Better Auth client-side — required so cookies land in the browser context.
  // Anchored on getPublicBackendUrl() (this same backend) — the desktop
  // app opens this URL in the user's default browser, so the entire OAuth
  // round-trip happens there. callbackURL points at /api/auth/post-google
  // (one hop further on this backend) which mints the cookie→JWT bridge
  // and hands off to /auth/callback for the crux:// deep-link back into
  // the desktop app.
  fastify.get("/api/auth/login/google", { config: { rateLimit: rl('auth') } }, async (request, reply) => {
    const callbackURL = `${getPublicBackendUrl()}/api/auth/post-google`;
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

  // Post-Google bridge — better-auth has just set its session cookie on
  // the browser making this request. We mint a local-bundle JWT for the
  // user, snapshot the session cookies, stash both behind a one-shot
  // bridge id, and 302 to /auth/callback?type=signin&bridge=<id>. The
  // callback page fires `crux://signin?bridge=<id>` so the desktop app
  // can exchange the id for the JWT + cookies and rehydrate its session.
  fastify.get('/api/auth/post-google', { config: { rateLimit: rl('auth') } }, async (request, reply) => {
    const callback = `${getPublicBackendUrl()}/auth/callback`;
    try {
      const session = await auth.api.getSession({ headers: fromNodeHeaders(request.headers) });
      if (!session?.user?.id) {
        reply.redirect(`${callback}?status=error&type=signin&message=${encodeURIComponent('Sign-in did not complete. Please try again.')}`);
        return;
      }

      const slug = await resolveUserSlug(session.user.id);

      // Google sign-in skips the email-signup path, so it never claims a
      // prepaid landing-page purchase. Claim it here too, keyed on the
      // Google account email, so a user who paid before logging in via
      // Google is recognised as paid. No-op if there is nothing to claim.
      // Only claim on a provider-verified email. The claim hands a paid
      // PrepaidPurchase to whoever presents the matching address, so an
      // unverified email would let an account claim a purchase it does not own.
      // Google always returns verified emails today; this makes the invariant
      // local instead of relying on that.
      if (session.user.email && session.user.emailVerified) {
        try {
          await claimPrepaidPurchaseForUser(session.user.id, session.user.email);
        } catch (claimErr: any) {
          log.error('post-google prepaid claim failed:', claimErr?.message || claimErr);
        }
      }

      const row = await prisma.user.findUnique({ where: { id: session.user.id }, select: { paidAt: true } });
      const jwtToken = signLocalToken({ userId: session.user.id, slug, paid: row?.paidAt != null });

      // Better-auth cookies (session + any csrf companions) are HttpOnly,
      // so we can't read them from JS — we relay the raw Cookie header
      // value the browser already sent us. Filter to better-auth's prefix
      // so we don't ferry unrelated cookies into the desktop session.
      const rawCookies = (request.headers.cookie as string | undefined) || '';
      const authCookies = rawCookies
        .split(';')
        .map((c) => c.trim())
        .filter((c) => /^(__Secure-)?better-auth\./i.test(c))
        .join('; ');

      const bridgeId = mintBridge({ jwt: jwtToken, cookies: authCookies, cookieMaxAgeSeconds: SESSION_EXPIRY_SECONDS });
      log.info(`Issued signin bridge for user ${slug}`);
      event.record('user.signed_in', { method: 'google' }, { user_id: session.user.id });

      reply.redirect(`${callback}?status=success&type=signin&bridge=${encodeURIComponent(bridgeId)}`);
    } catch (err: any) {
      log.error('post-google bridge failed:', err?.message || err);
      reply.redirect(`${callback}?status=error&type=signin&message=${encodeURIComponent('Sign-in could not complete. Please try again.')}`);
    }
  });

  // Bridge exchange — desktop app trades the one-shot id (delivered via
  // crux://signin) for the JWT + cookie snapshot. consumeBridge() deletes
  // on read, so each id is single-use; expired/unknown ids 404.
  fastify.post<{ Body: { bridgeId?: string } }>(
    '/api/auth/bridge/exchange',
    { config: { rateLimit: rl('auth') } },
    async (request, reply) => {
      const bridgeId = request.body?.bridgeId;
      if (!bridgeId || typeof bridgeId !== 'string') {
        return reply.status(400).send({ error: 'bridgeId is required' });
      }
      const payload = consumeBridge(bridgeId);
      if (!payload) {
        return reply.status(404).send({ error: 'Bridge expired or already used' });
      }
      reply.send(payload);
    },
  );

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
