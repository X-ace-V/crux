// auth/auth.ts
import { betterAuth, type BetterAuthOptions } from "better-auth";
import { prismaAdapter } from "better-auth/adapters/prisma";
import { prisma } from "../lib/prisma.js";
import { getCorsOrigins } from "../utils/corsOrigins.js";
import { ALLOWED_EXTENSION_IDS } from "../config.js";
import { backendSecret } from '../config/env.js';

const MIN_PASSWORD_LENGTH = 8;
const MAX_PASSWORD_LENGTH = 128;
export const SESSION_EXPIRY_SECONDS = 60 * 60 * 24 * 30;
const SESSION_REFRESH_INTERVAL_SECONDS = 60 * 60 * 24;
// Session is served from the signed cookie (no DB read) for this long after
// each refresh — it doubles as the grace window that keeps active users working
// through a brief Neon outage. Trade-off: a sign-out/revocation on another
// device takes up to this long to propagate. Does not delay paid-unlock, which
// rides the re-issued JWT, not this cache.
const COOKIE_CACHE_MAX_AGE_SECONDS = 15 * 60;
const DEFAULT_AUTH_BASE_URL = "http://localhost:3000";
const AUTH_BASE_PATH = "/api/auth";
// chrome-extension://<id> — the pinned Crux browser extension(s), derived from
// ALLOWED_EXTENSION_IDS so this matches the CORS allow-list exactly (config.ts).
// A bare wildcard here would trust every installed extension, contradicting that
// pinned allow-list.
// https://api.crux.org.in — synthetic same-origin value forged by the
// packaged Electron app's main process (electron/main.js webRequest handler)
// so better-auth stops rejecting renderer requests as "Missing or null
// Origin". The renderer loads via file:// (origin: null) and we rewrite
// outgoing hosted-API Origin headers to match the API's own host.
// Whatever's in CORS_ORIGIN is also trusted — callbackURL must be on a
// trusted host or better-auth rejects with INVALID_CALLBACKURL, and the
// deployed frontend (e.g. https://crux.org.in) lives there.
const TRUSTED_ORIGINS = [
  ...[...ALLOWED_EXTENSION_IDS].map((id) => `chrome-extension://${id}`),
  "https://api.crux.org.in",
  ...getCorsOrigins(),
];

const authOptions: BetterAuthOptions = {
  secret: backendSecret('BETTER_AUTH_SECRET'),
  baseURL: process.env.BETTER_AUTH_URL || DEFAULT_AUTH_BASE_URL,
  basePath: AUTH_BASE_PATH,
  database: prismaAdapter(prisma, { provider: "postgresql" }),

  emailAndPassword: {
    enabled: true,
    minPasswordLength: MIN_PASSWORD_LENGTH,
    maxPasswordLength: MAX_PASSWORD_LENGTH,
    password: {
      async hash(password: string) {
        // better-auth invokes hash() on both sign-up and sign-in — password strength validation must live in the sign-up route, not here
        const { hashPassword } = await import("better-auth/crypto");
        return hashPassword(password);
      },
      async verify({ password, hash }) {
        const { verifyPassword } = await import("better-auth/crypto");
        return verifyPassword({ password, hash });
      },
    },
  },

  socialProviders: {
    google: {
      clientId: process.env.AUTH_GOOGLE_CLIENT_ID!,
      clientSecret: backendSecret('AUTH_GOOGLE_CLIENT_SECRET')!,
      accessType: "offline",
      prompt: "select_account consent",
    },
  },

  session: {
    expiresIn: SESSION_EXPIRY_SECONDS,
    updateAge: SESSION_REFRESH_INTERVAL_SECONDS,
    cookieCache: {
      enabled: true,
      maxAge: COOKIE_CACHE_MAX_AGE_SECONDS,
    },
  },

  trustedOrigins: TRUSTED_ORIGINS,

  // Packaged Electron loads the renderer via file://, which is a different
  // site from api.crux.org.in. The default SameSite=Lax cookies don't flow
  // on cross-site fetches with credentials, so the session cookie set on
  // /sign-in/email never makes it back on /get-session — AuthGuard sees no
  // session and bounces back to /login. SameSite=None is sent on cross-site
  // fetches; CSRF protection still works because trustedOrigins above gates
  // every state-changing call. Web/dev (localhost:5173) is unaffected since
  // it's a same-site origin pair with the dev backend.
  advanced: {
    defaultCookieAttributes: {
      sameSite: "none",
      secure: true,
    },
  },
};

export const auth = betterAuth(authOptions);
