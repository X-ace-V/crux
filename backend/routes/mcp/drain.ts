// routes/mcp/drain.ts
// GET /api/mcp/oauth/drain — long-poll SSE that streams pending OAuth token
// deliveries to the user's local backend. Hosted-only — the local backend
// opens this connection on startup and keeps it open for the life of the
// process.
//
// Wire format (SSE):
//   event: ready          (sent once on connect after the queue flush — lets
//                         the consumer know it's safe to start treating the
//                         absence of events as "no pending work")
//   event: oauth_delivery
//   data:  {"mcpId":"github","payload":{...},"accountEmail":null}
//
// Authentication: Bearer JWT (the same one /api/local-token/issue produced).
// We don't reuse the better-auth session cookie here because the local
// backend doesn't have it.
//
// On disconnect (network blip, hosted restart) the local consumer reconnects
// — drainForUser() flushes whatever was queued during the gap, then live
// deliveries resume via subscribeOAuthDeliveries().

import type { FastifyRequest, FastifyReply } from 'fastify';
import { drainForUser, subscribeOAuthDeliveries } from '../../services/mcp/oauthQueue.js';
import { verifyLocalToken } from '../../auth/jwtKeys.js';
import { logRejectedToken } from '../../auth/rejectedTokenLog.js';
import { tarpitIfZombie } from '../../auth/badTokenTarpit.js';
import { createLogger } from '../../utils/logger.js';

const log = createLogger('OAUTH-DRAIN');

const HEARTBEAT_INTERVAL_MS = 25_000; // SSE keepalive against proxy timeouts

const writeSse = (reply: FastifyReply, event: string, data: unknown): void => {
  reply.raw.write(`event: ${event}\n`);
  reply.raw.write(`data: ${JSON.stringify(data)}\n\n`);
};

const readBearer = (req: FastifyRequest): string | null => {
  const header = req.headers.authorization;
  if (!header || typeof header !== 'string') return null;
  const [scheme, token] = header.split(' ');
  if (scheme?.toLowerCase() !== 'bearer' || !token) return null;
  return token;
};

export const oauthDrainRoute = (req: FastifyRequest, reply: FastifyReply): void => {
  // Authenticate via JWT — local backend's only valid hand-off mechanism.
  const token = readBearer(req);
  if (!token) {
    reply.code(401).send({ error: 'Bearer token required' });
    return;
  }
  const claims = verifyLocalToken(token);
  if (!claims) {
    logRejectedToken('mcp/oauth/drain', token);
    // Zombie devices (permanently-invalid tokens on a retry loop) get their
    // connection held open instead of a 401 that feeds the loop.
    if (tarpitIfZombie(req, reply, token, 'mcp/oauth/drain')) return;
    reply.code(401).send({ error: 'Invalid or expired token' });
    return;
  }
  const { userId } = claims;

  reply.hijack();

  reply.raw.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache, no-transform',
    'Connection': 'keep-alive',
    'X-Accel-Buffering': 'no',
  });

  // Flush any deliveries the user accrued before this consumer connected.
  for (const delivery of drainForUser(userId)) {
    writeSse(reply, 'oauth_delivery', {
      mcpId: delivery.mcpId,
      payload: delivery.payload,
      accountEmail: delivery.accountEmail ?? null,
    });
  }
  writeSse(reply, 'ready', { ts: Date.now() });

  // Live tail: forward each future enqueue.
  const unsubscribe = subscribeOAuthDeliveries(userId, (delivery) => {
    try {
      writeSse(reply, 'oauth_delivery', {
        mcpId: delivery.mcpId,
        payload: delivery.payload,
        accountEmail: delivery.accountEmail ?? null,
      });
    } catch (err) {
      log.warn(`oauth_delivery write failed for ${userId}:`, (err as Error)?.message);
    }
  });

  const heartbeat = setInterval(() => {
    try { reply.raw.write(': hb\n\n'); } catch { /* socket closed */ }
  }, HEARTBEAT_INTERVAL_MS);

  const teardown = () => {
    clearInterval(heartbeat);
    unsubscribe();
    log.debug(`oauth drain stream closed for ${claims.slug}`);
  };
  req.raw.on('close', teardown);
  req.raw.on('error', teardown);

  log.info(`oauth drain stream open for ${claims.slug}`);
};
