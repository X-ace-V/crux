// auth/localTokenValidator.ts
// Validates a JWT issued by the hosted backend — the local backend's auth path.
// Replaces requireAuth (which needs Prisma + better-auth session lookup) on
// routes served by the local bundle.
//
// C4 (this file, first cut): decodes the payload WITHOUT cryptographic
// verification. Accepts a token via `Authorization: Bearer <jwt>` or via
// the `CRUX_INITIAL_JWT` env var (for startup before the renderer has pushed
// a token into the backend). Sets req.authUser = { id, slug } so existing
// routes that read from it work unchanged.
//
// C12 will replace the decode with a real signature check using jwtKeys.ts
// and the HOSTED_JWT_SECRET key distributed at build time.
//
// DO NOT SHIP without C12 — this file deliberately accepts ANY well-formed
// JWT as valid, which is only safe on a localhost-only port during Phase 1
// testing before the signing pipeline lands.

import type { FastifyRequest, FastifyReply } from 'fastify';
import { createLogger } from '../utils/logger.js';

const log = createLogger('LOCAL-AUTH');

const HTTP_UNAUTHORIZED = 401;

interface DecodedPayload {
  userId?: string;
  sub?: string;
  slug?: string;
  exp?: number;
}

let cachedBootstrapToken: string | null = null;

export const setBootstrapToken = (token: string | null): void => {
  cachedBootstrapToken = token;
};

const readHeaderToken = (req: FastifyRequest): string | null => {
  const header = req.headers.authorization;
  if (!header || typeof header !== 'string') return null;
  const [scheme, token] = header.split(' ');
  if (scheme?.toLowerCase() !== 'bearer' || !token) return null;
  return token;
};

const base64UrlDecode = (segment: string): string => {
  const pad = segment.length % 4 === 0 ? '' : '='.repeat(4 - (segment.length % 4));
  const normal = (segment + pad).replace(/-/g, '+').replace(/_/g, '/');
  return Buffer.from(normal, 'base64').toString('utf-8');
};

const decodeWithoutVerify = (token: string): DecodedPayload | null => {
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  try {
    return JSON.parse(base64UrlDecode(parts[1])) as DecodedPayload;
  } catch {
    return null;
  }
};

export const validateLocalToken = async (
  req: FastifyRequest,
  reply: FastifyReply,
): Promise<void> => {
  const token = readHeaderToken(req) ?? process.env.CRUX_INITIAL_JWT ?? cachedBootstrapToken;
  if (!token) {
    reply.code(HTTP_UNAUTHORIZED).send({ error: 'Authentication required' });
    return;
  }

  const payload = decodeWithoutVerify(token);
  if (!payload) {
    reply.code(HTTP_UNAUTHORIZED).send({ error: 'Malformed token' });
    return;
  }

  if (payload.exp && payload.exp * 1000 < Date.now()) {
    reply.code(HTTP_UNAUTHORIZED).send({ error: 'Token expired' });
    return;
  }

  const userId = payload.userId ?? payload.sub;
  const slug = payload.slug;
  if (!userId || !slug) {
    reply.code(HTTP_UNAUTHORIZED).send({ error: 'Token missing userId/slug' });
    return;
  }

  (req as any).authUser = { id: userId, slug };
  (req as any).authSession = null;

  if (!cachedBootstrapToken) {
    log.debug('Accepted bootstrap token (no signature verification — C4 stub)');
  }
};
