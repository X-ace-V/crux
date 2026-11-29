// auth/localRequestGuard.ts
// Front door of the local server, run in onRequest before any handler:
//   1. Host must be our own loopback address. Blocks DNS rebinding, where a web
//      page re-points its own domain at 127.0.0.1 to reach us same-origin.
//   2. Auth is decided on the MATCHED route pattern (request.routeOptions.url),
//      never the raw URL: the router decodes percent-encoding, so a prefix check
//      on req.url let `/%61pi/...` reach handlers with no token. Default is
//      "install token required"; exemptions are listed by exact pattern.

import crypto from 'crypto';
import http from 'http';
import type { FastifyRequest, FastifyReply, FastifyError } from 'fastify';
import { createLogger } from '../utils/logger.js';
import { INTERNAL_API_SECRET } from '../config/env.js';
import { isAllowedExtensionOrigin } from '../config.js';
import { validateLocalToken, attachLocalIdentity } from './localTokenValidator.js';

const NO_AUTH_ROUTES = new Set([
  '/api/health',
]);

// OAuth providers redirect the user's browser here, so no install token rides
// along; the handlers verify their own signed state / one-time nonce instead.
const OAUTH_CALLBACK_ROUTES = new Set([
  '/api/mcp/google/oauth/callback',
  '/api/mcp/opencode-oauth/local-callback',
]);

// The Chrome extension claims its token here before it has one. Browsers can't forge
// Origin, so requiring our pinned extension origin keeps web pages out; the one-time,
// user-approved pairing id (auth/extensionToken.ts) does the rest.
const EXTENSION_CLAIM_ROUTE = '/api/extension/pair/claim';

// What the extension sidepanel calls. Its token opens nothing else (no settings,
// no internal routes, no pairing approve/revoke).
const EXTENSION_ROUTES = new Set([
  '/api/mcp/chrome-browser/health',
  '/api/upload/image',
  '/api/mcp/image-proxy',
]);
const isExtensionRoute = (route: string): boolean => route.startsWith('/agent/') || EXTENSION_ROUTES.has(route);

// Called by opencode (custom plugin tools, its MCP client for the Chrome bridge and
// the remote MCP proxy, which adds that MCP's saved headers), which gets
// INTERNAL_API_SECRET in its env / MCP headers instead of the install token.
const isInternalSecretRoute = (route: string): boolean =>
  route === '/api/chrome-mcp' || route === '/api/mcp-proxy/:mcpId' || route.startsWith('/api/internal/');

// Electron renderer sends no Origin (file://) or the Vite dev origin; any localhost
// port is fine in dev. Chrome extensions are pinned to our ID (config.ts). Parsed,
// not prefix-matched: `http://localhost:5173.evil.com` must not pass.
// Shared by server-local.ts and the smoke test. No proxy sits in front of a loopback
// server, so req.ip must be the socket peer and X-Forwarded-For must be ignored.
export const LOCAL_SERVER_OPTIONS = { logger: false, trustProxy: false } as const;

const errorLog = createLogger('SERVER-LOCAL');
/** fastify.setErrorHandler for the local server (shared with the smoke test). Thrown plain
 *  objects (the rate limiter's 429 body) keep their status instead of going out as HTTP 200.
 *  5xx bodies are generic (details stay in the log); 4xx keep a string message only. */
export const localErrorHandler = (err: FastifyError | Record<string, unknown>, req: FastifyRequest, reply: FastifyReply): void => {
  const thrown = Number((err as { statusCode?: unknown }).statusCode);
  const status = thrown >= 400 && thrown < 600 ? thrown : 500;
  if (status !== 429) {
    const errMsg = err instanceof Error ? err.message : JSON.stringify(err);
    errorLog.error(`Route handler error on ${req.method} ${req.url.split('?')[0]}: ${errMsg}`, err);
  }
  const { message, code } = err as { message?: unknown; code?: unknown };
  reply.code(status).send({
    statusCode: status,
    ...(status < 500 && typeof code === 'string' ? { code } : {}),
    error: http.STATUS_CODES[status] ?? 'Error',
    message: status >= 500 ? 'Internal error' : typeof message === 'string' ? message : http.STATUS_CODES[status],
  });
};

export const isAllowedCorsOrigin = (origin?: string): boolean => {
  if (!origin) return true;
  if (origin.startsWith('chrome-extension://')) return isAllowedExtensionOrigin(origin);
  try {
    const u = new URL(origin);
    return u.protocol === 'http:' && (u.hostname === 'localhost' || u.hostname === '127.0.0.1') && u.origin === origin;
  } catch {
    return false;
  }
};

export const isAllowedLocalHost = (host: unknown, port: number): boolean =>
  typeof host === 'string'
  && [`127.0.0.1:${port}`, `localhost:${port}`, `[::1]:${port}`].includes(host.toLowerCase());

const matchesInternalSecret = (value: unknown): boolean => {
  if (typeof value !== 'string') return false;
  const a = Buffer.from(value);
  const b = Buffer.from(INTERNAL_API_SECRET);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
};

/**
 * Rejects (reply sent) or admits the request. Returns true when the request is
 * bound to the local identity, so the caller sets up the per-user DB context.
 */
export const guardLocalRequest = async (
  req: FastifyRequest,
  reply: FastifyReply,
  port: number,
): Promise<boolean> => {
  if (!isAllowedLocalHost(req.headers.host, port)) {
    reply.code(403).send({ error: 'Forbidden host' });
    return false;
  }
  // undefined when nothing matched: falls through to the token check, so an
  // unknown path answers 401 (or 404 with a valid token) and never runs a handler.
  const route = req.routeOptions.url;
  if (route && NO_AUTH_ROUTES.has(route)) return false;
  if (route && isInternalSecretRoute(route)) {
    if (!matchesInternalSecret(req.headers['x-internal-secret'])) {
      reply.code(401).send({ error: 'Authentication required' });
    }
    return false;
  }
  if (route && OAUTH_CALLBACK_ROUTES.has(route)) {
    attachLocalIdentity(req);
    return true;
  }
  if (route === EXTENSION_CLAIM_ROUTE) {
    if (!isAllowedExtensionOrigin(String(req.headers.origin ?? ''))) {
      reply.code(403).send({ error: 'Forbidden origin' });
    }
    return false;
  }
  await validateLocalToken(req, reply, { allowExtensionToken: !!route && isExtensionRoute(route) });
  return !reply.sent;
};
