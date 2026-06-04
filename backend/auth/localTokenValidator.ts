// auth/localTokenValidator.ts
// Validates JWTs issued by the hosted backend via /api/local-token/issue.
// Replaces requireAuth on local routes — no Postgres, no better-auth session
// lookup, just an RS256 signature verify against the baked-in public key.
//
// Token source, in order:
//   1. Authorization: Bearer <jwt> header — normal request-time flow.
//   2. In-memory bootstrap token — set by POST /api/internal/set-token (C13)
//      when Electron finishes login and pushes the JWT into the running
//      backend. Lets the renderer make authenticated calls without passing
//      the header on every request.
//   3. CRUX_INITIAL_JWT env var — legacy fallback the spawner can set for
//      dev convenience. Not used in production flow.
//
// 401 on anything that doesn't cryptographically verify.

import type { FastifyRequest, FastifyReply } from 'fastify';
import { verifyLocalToken } from './jwtKeys.js';
import { createLogger } from '../utils/logger.js';

const log = createLogger('LOCAL-AUTH');

const HTTP_UNAUTHORIZED = 401;

let cachedBootstrapToken: string | null = null;
type BootstrapListener = (token: string | null) => void;
const bootstrapListeners = new Set<BootstrapListener>();

export const setBootstrapToken = (token: string | null): void => {
  if (cachedBootstrapToken === token) return;
  cachedBootstrapToken = token;
  log.info(token ? 'Bootstrap token installed' : 'Bootstrap token cleared');
  for (const listener of bootstrapListeners) {
    try { listener(token); } catch { /* listener errors mustn't break token install */ }
  }
};

export const getBootstrapToken = (): string | null => {
  return cachedBootstrapToken ?? process.env.CRUX_INITIAL_JWT ?? null;
};

/**
 * Subscribe to bootstrap-token changes (install / clear / replace). Returns
 * an unsubscribe function. Used by services that need to start work only
 * when a user is authenticated (e.g. the local OAuth drain).
 */
export const onBootstrapTokenChange = (listener: BootstrapListener): (() => void) => {
  bootstrapListeners.add(listener);
  // Replay current state so subscribers don't miss the bootstrap that already
  // happened (env var set at spawn, or set-token already called).
  const current = getBootstrapToken();
  if (current) {
    try { listener(current); } catch { /* ignore */ }
  }
  return () => { bootstrapListeners.delete(listener); };
};

const readHeaderToken = (req: FastifyRequest): string | null => {
  const header = req.headers.authorization;
  if (!header || typeof header !== 'string') return null;
  const [scheme, token] = header.split(' ');
  if (scheme?.toLowerCase() !== 'bearer' || !token) return null;
  return token;
};

// EventSource and <img> can't set Authorization headers — the JWT rides as
// `?token=<jwt>` in those cases. Only accept it on GET to limit blast radius
// if a token ever leaked into a URL.
const readQueryToken = (req: FastifyRequest): string | null => {
  if (req.method !== 'GET') return null;
  const query = req.query as { token?: unknown } | undefined;
  const token = query?.token;
  return typeof token === 'string' && token.length > 0 ? token : null;
};

export const validateLocalToken = async (
  req: FastifyRequest,
  reply: FastifyReply,
): Promise<void> => {
  const token = readHeaderToken(req) ?? readQueryToken(req) ?? cachedBootstrapToken ?? process.env.CRUX_INITIAL_JWT ?? null;
  if (!token) {
    reply.code(HTTP_UNAUTHORIZED).send({ error: 'Authentication required' });
    return;
  }

  const claims = verifyLocalToken(token);
  if (!claims) {
    reply.code(HTTP_UNAUTHORIZED).send({ error: 'Invalid or expired token' });
    return;
  }

  (req as any).authUser = { id: claims.userId, slug: claims.slug, paid: claims.paid };
  (req as any).authSession = null;
};
