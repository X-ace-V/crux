// auth/badTokenTarpit.ts
// Quarantine for zombie devices holding permanently-invalid JWTs (bad
// signature, e.g. tokens issued before a key rotation). Refusing these with
// 401 feeds the client's reconnect loop - old builds retry every 30s forever,
// storming the server around the clock. Accepting the SSE connection and
// holding it open with heartbeats (never delivering any event) makes the
// client sit silently in its stream-read loop instead: the storm collapses
// into one idle socket.
//
// Safety: recovery is automatic. When the device gets a fresh valid token
// (user signs in again), its token-change handler aborts the held connection
// and reconnects with the new token, which verifies and gets real service.
// Expired-but-well-signed tokens are never tarpitted - a live client may
// refresh those, and it must see the 401 to know it should.

import crypto from 'crypto';
import jwt from 'jsonwebtoken';
import type { FastifyRequest, FastifyReply } from 'fastify';
import { createLogger } from '../utils/logger.js';

const log = createLogger('TARPIT');

// First few rejections still get honest 401s so a freshly misconfigured
// client surfaces a real error; only persistent repeat offenders are held.
const REJECTIONS_BEFORE_TARPIT = 5;
const MAX_TRACKED_TOKENS = 10_000;   // LRU cap on the rejection counter map
const MAX_HELD_SOCKETS = 200;        // beyond this, fall back to 401 (no FD exhaustion)
const HEARTBEAT_INTERVAL_MS = 25_000; // SSE keepalive against proxy idle timeouts

const rejectionCounts = new Map<string, number>();
let heldSockets = 0;

const tokenHash = (token: string): string =>
  crypto.createHash('sha256').update(token).digest('hex').slice(0, 16);

// Permanently invalid = decodable and unexpired, yet failed verification:
// the signature can never become valid, so the token is a zombie.
const isPermanentlyInvalid = (token: string): boolean => {
  const decoded = jwt.decode(token) as { exp?: number } | null;
  if (!decoded) return false;
  if (decoded.exp && decoded.exp * 1000 < Date.now()) return false;
  return true;
};

const countRejection = (hash: string): number => {
  const count = (rejectionCounts.get(hash) ?? 0) + 1;
  // Delete-then-set refreshes Map insertion order, giving cheap LRU eviction.
  rejectionCounts.delete(hash);
  rejectionCounts.set(hash, count);
  if (rejectionCounts.size > MAX_TRACKED_TOKENS) {
    const oldest = rejectionCounts.keys().next().value;
    if (oldest !== undefined) rejectionCounts.delete(oldest);
  }
  return count;
};

/**
 * Call after a bearer token fails verification on an SSE endpoint. Returns
 * true if the connection was taken over and is being held open (caller must
 * NOT send a response); false means respond with the normal 401.
 */
export const tarpitIfZombie = (
  req: FastifyRequest,
  reply: FastifyReply,
  token: string,
  route: string,
): boolean => {
  if (!isPermanentlyInvalid(token)) return false;

  const hash = tokenHash(token);
  const count = countRejection(hash);
  if (count < REJECTIONS_BEFORE_TARPIT || heldSockets >= MAX_HELD_SOCKETS) return false;

  heldSockets += 1;
  reply.hijack();
  reply.raw.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache, no-transform',
    'Connection': 'keep-alive',
    'X-Accel-Buffering': 'no',
  });

  // Comment-only heartbeats: SSE parsers skip lines starting with ':', so the
  // client dispatches nothing and just keeps waiting for events that never come.
  const heartbeat = setInterval(() => {
    try { reply.raw.write(': hb\n\n'); } catch { /* socket closed */ }
  }, HEARTBEAT_INTERVAL_MS);

  let torndown = false;
  const teardown = () => {
    if (torndown) return;
    torndown = true;
    clearInterval(heartbeat);
    heldSockets -= 1;
    log.debug(`released zombie socket on ${route} (hash=${hash}, held=${heldSockets})`);
  };
  req.raw.on('close', teardown);
  req.raw.on('error', teardown);

  log.info(`holding zombie SSE socket on ${route} (hash=${hash}, rejection #${count}, held=${heldSockets})`);
  return true;
};
