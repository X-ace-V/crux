// auth/localTokenValidator.ts
// Validates JWTs issued by the hosted backend via /api/local-token/issue.
// Replaces requireAuth on local routes — no Postgres, no better-auth session
// lookup, just a signature verify against HOSTED_JWT_SECRET (HS256).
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

export const setBootstrapToken = (token: string | null): void => {
  cachedBootstrapToken = token;
  log.info(token ? 'Bootstrap token installed' : 'Bootstrap token cleared');
};

const readHeaderToken = (req: FastifyRequest): string | null => {
  const header = req.headers.authorization;
  if (!header || typeof header !== 'string') return null;
  const [scheme, token] = header.split(' ');
  if (scheme?.toLowerCase() !== 'bearer' || !token) return null;
  return token;
};

export const validateLocalToken = async (
  req: FastifyRequest,
  reply: FastifyReply,
): Promise<void> => {
  const token = readHeaderToken(req) ?? cachedBootstrapToken ?? process.env.CRUX_INITIAL_JWT ?? null;
  if (!token) {
    reply.code(HTTP_UNAUTHORIZED).send({ error: 'Authentication required' });
    return;
  }

  const claims = verifyLocalToken(token);
  if (!claims) {
    reply.code(HTTP_UNAUTHORIZED).send({ error: 'Invalid or expired token' });
    return;
  }

  (req as any).authUser = { id: claims.userId, slug: claims.slug };
  (req as any).authSession = null;
};
