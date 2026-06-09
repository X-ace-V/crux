// routes/analytics.ts
// POST /api/analytics/events — hosted-only ingest endpoint for events
// forwarded by the local bundled backend (services/analytics/forwarder.ts).
// Body: { events: PendingEvent[] }. Each event gets re-dispatched through
// the hosted collector so it lands in the Neon `events` table via
// writer.ts / buffer.ts.
//
// POST /api/analytics/errors — legacy local-error endpoint.
// Production error analytics intentionally come only from the hosted backend's
// errorTracker. This route still authenticates old local clients, but ignores
// the payload so local desktop/runtime failures do not pollute production
// error counts.
//
// Auth: Bearer JWT (same HOSTED_JWT_SECRET the local-token endpoint uses).
// The local backend attaches its JWT on every batch POST; hosted verifies
// signature and extracts userId → every event is attributed to the token's
// own userId. Client-supplied user_id is ignored so a token cannot write
// events against another user.

import type { FastifyRequest, FastifyReply } from 'fastify';
import { dispatchEvent } from '../services/analytics/collector.js';
import { verifyLocalToken } from '../auth/jwtKeys.js';
import { createLogger } from '../utils/logger.js';
import type { PendingEvent } from '../services/analytics/event.js';

const log = createLogger('ANALYTICS-INGEST');

const MAX_BATCH_SIZE = 500;

const readBearer = (req: FastifyRequest): string | null => {
  const header = req.headers.authorization;
  if (!header || typeof header !== 'string') return null;
  const [scheme, token] = header.split(' ');
  if (scheme?.toLowerCase() !== 'bearer' || !token) return null;
  return token;
};

export const analyticsEventsRoute = async (
  req: FastifyRequest<{ Body: { events?: unknown[] } }>,
  reply: FastifyReply,
) => {
  const token = readBearer(req);
  if (!token) {
    return reply.code(401).send({ error: 'Bearer token required' });
  }
  const claims = verifyLocalToken(token);
  if (!claims) {
    return reply.code(401).send({ error: 'Invalid or expired token' });
  }

  const events = Array.isArray(req.body?.events) ? req.body.events : [];
  if (events.length === 0) {
    return { accepted: 0 };
  }
  if (events.length > MAX_BATCH_SIZE) {
    return reply.code(413).send({ error: `Batch exceeds ${MAX_BATCH_SIZE} events` });
  }

  let accepted = 0;
  for (const raw of events) {
    if (!raw || typeof raw !== 'object') continue;
    const e = raw as Record<string, unknown>;
    const tsValue = e.ts;
    const ts = typeof tsValue === 'string' || typeof tsValue === 'number'
      ? new Date(tsValue)
      : tsValue instanceof Date
        ? tsValue
        : new Date();
    const event: PendingEvent = {
      type: String(e.type ?? 'unknown'),
      level: (e.level === 'warn' || e.level === 'error') ? e.level : 'info',
      // Always the token's own user — never honor a client-supplied user_id,
      // or any valid token could attribute events to other users.
      user_id: claims.userId,
      session_id: (e.session_id as string | null | undefined) ?? null,
      request_id: (e.request_id as string | null | undefined) ?? null,
      payload: (e.payload && typeof e.payload === 'object') ? (e.payload as Record<string, unknown>) : {},
      ts,
    };
    dispatchEvent(event);
    accepted++;
  }

  log.debug(`Ingested ${accepted} events for user ${claims.slug}`);
  return { accepted };
};

export const analyticsErrorsRoute = async (
  req: FastifyRequest<{ Body: { errors?: unknown[] } }>,
  reply: FastifyReply,
) => {
  const token = readBearer(req);
  if (!token) {
    return reply.code(401).send({ error: 'Bearer token required' });
  }
  const claims = verifyLocalToken(token);
  if (!claims) {
    return reply.code(401).send({ error: 'Invalid or expired token' });
  }

  const ignored = Array.isArray(req.body?.errors) ? req.body.errors.length : 0;
  log.debug(`Ignored ${ignored} forwarded local error rows for user ${claims.slug}`);
  return { accepted: 0, ignored };
};
