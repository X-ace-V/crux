// auth/authMiddleware.ts
import type { FastifyRequest, FastifyReply } from "fastify";
import { fromNodeHeaders } from "better-auth/node";
import { auth } from "./auth.js";
import { verifyLocalToken } from "./jwtKeys.js";
import { resolveUserSlug } from "../lib/userSlug.js";
import { isDbReachable } from "../lib/dbHealth.js";
import { SERVICE_UNAVAILABLE_MESSAGE, SERVICE_UNAVAILABLE_CODE } from "../lib/dbErrors.js";
import { createLogger } from '../utils/logger.js';

const HTTP_UNAUTHORIZED = 401;
const HTTP_FORBIDDEN = 403;
const HTTP_SERVICE_UNAVAILABLE = 503;
const log = createLogger('AUTH');

// Per-request PERF logs are noisy in normal dev (polled endpoints fire every
// few seconds). Opt-in via AUTH_PERF_LOGS=1 when profiling auth latency.
const PERF_LOGS = process.env.AUTH_PERF_LOGS === '1';

const readBearerToken = (req: FastifyRequest): string | null => {
  const header = req.headers.authorization;
  if (typeof header !== 'string') return null;
  const match = header.match(/^Bearer\s+(.+)$/i);
  return match ? match[1].trim() : null;
};

// Identity carried by the stateless RS256 JWT the desktop app sends — verifiable
// with no DB round-trip, so it's the fallback credential during a DB outage.
const bearerClaims = (req: FastifyRequest) => {
  const token = readBearerToken(req);
  return token ? verifyLocalToken(token) : null;
};

export type AuthResolution =
  | { kind: 'authenticated'; user: any; session: any }
  | { kind: 'degraded'; user: { id: string; slug: string; paid: boolean } }
  | { kind: 'unauthenticated' }
  | { kind: 'unavailable' };

// Single source of truth for "who is this request" — used by requireAuth and by
// the public /api/session-state probe. The subtlety: better-auth answers a
// missing session AND a DB outage the same way (null, no throw), so a bare null
// is ambiguous. We disambiguate with an explicit DB health check:
//   session present                        → authenticated
//   null + DB up                           → genuinely unauthenticated (401)
//   null + DB down + valid token           → degraded (fail-open on the token)
//   null + DB down + no token              → unavailable (503)
export const resolveAuth = async (req: FastifyRequest): Promise<AuthResolution> => {
  let session: Awaited<ReturnType<typeof auth.api.getSession>> = null;
  try {
    session = await auth.api.getSession({ headers: fromNodeHeaders(req.headers) });
  } catch {
    // better-auth normally swallows DB errors, but treat a throw the same way:
    // fall through to the health check below rather than 500.
    session = null;
  }
  if (session?.user) return { kind: 'authenticated', user: session.user, session: session.session };

  const claims = bearerClaims(req);
  if (await isDbReachable()) return { kind: 'unauthenticated' };
  if (claims) return { kind: 'degraded', user: { id: claims.userId, slug: claims.slug, paid: claims.paid } };
  return { kind: 'unavailable' };
};

export const requireAuth = async (req: FastifyRequest, reply: FastifyReply) => {
  const perfStart = performance.now();
  const resolution = await resolveAuth(req);

  if (resolution.kind === 'unauthenticated') {
    reply.code(HTTP_UNAUTHORIZED).send({ error: "Authentication required" });
    return;
  }
  if (resolution.kind === 'unavailable') {
    reply.code(HTTP_SERVICE_UNAVAILABLE).send({ error: SERVICE_UNAVAILABLE_MESSAGE, code: SERVICE_UNAVAILABLE_CODE });
    return;
  }
  if (resolution.kind === 'degraded') {
    // DB down — trust the token's claims; no slug lookup (it would hit Neon).
    (req as any).authUser = resolution.user;
    (req as any).authSession = null;
    (req as any).authDegraded = true;
    return;
  }

  // Authenticated via better-auth session.
  if (!resolution.user.emailVerified) {
    reply.code(HTTP_FORBIDDEN).send({ error: "Email verification required", code: "EMAIL_NOT_VERIFIED" });
    return;
  }
  (req as any).authUser = resolution.user;
  (req as any).authSession = resolution.session;

  // resolveUserSlug is memoized in-process — first call per user hits Neon, rest are O(1)
  try {
    const userSlug = await resolveUserSlug(resolution.user.id);
    const afterSlug = performance.now();
    (req as any).authUser.slug = userSlug;
    if (PERF_LOGS) {
      log.info(`[PERF] ${req.method} ${req.url} requireAuth total=${(afterSlug - perfStart).toFixed(1)}ms`);
    }
  } catch (err) {
    // A slug lookup that fails only because the DB blipped shouldn't 401 a valid
    // session — fall back to the token's slug claim when we have one.
    const claims = bearerClaims(req);
    if (claims) {
      (req as any).authUser.slug = claims.slug;
      return;
    }
    log.error('Failed to resolve user slug:', err);
    reply.code(HTTP_UNAUTHORIZED).send({ error: "Could not resolve user account" });
    return;
  }
};
