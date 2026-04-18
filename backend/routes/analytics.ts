// routes/analytics.ts
// POST /api/analytics/events — hosted-only ingest endpoint for events
// forwarded by the local bundled backend (services/analytics/forwarder.ts).
// Body: { events: PendingEvent[] }. Each event gets re-dispatched through
// the hosted collector so it lands in the Neon `events` table via
// writer.ts / buffer.ts.
//
// POST /api/analytics/errors — companion endpoint for errors specifically.
// Local forwarders batch-dedupe same-fingerprint errors in memory and POST
// { errors: [{fingerprint, message, stack?, route?, metadata?, count, last_seen}] }.
// Hosted upserts into the `errors` table with count += EXCLUDED.count in a
// single round trip. This keeps incident bursts (100 users × 10k errors)
// from inflating the events table — the errors table already dedupes by
// fingerprint, and this path stops the local-forwarder from wrapping each
// capture as an event.
//
// Auth: Bearer JWT (same HOSTED_JWT_SECRET the local-token endpoint uses).
// The local backend attaches its JWT on every batch POST; hosted verifies
// signature and extracts userId → any missing user_id on an event gets
// stamped with the token's userId as a last-ditch attribution.

import type { FastifyRequest, FastifyReply } from 'fastify';
import { dispatchEvent } from '../services/analytics/collector.js';
import { writeErrorBatch, type IngestedErrorRow } from '../services/analytics/writer.js';
import { verifyLocalToken } from '../auth/jwtKeys.js';
import { createLogger } from '../utils/logger.js';
import type { PendingEvent } from '../services/analytics/event.js';

const log = createLogger('ANALYTICS-INGEST');

const MAX_BATCH_SIZE = 500;
const MAX_ERROR_BATCH_SIZE = 500;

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
      user_id: (e.user_id as string | null | undefined) ?? claims.userId,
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

  const rawErrors = Array.isArray(req.body?.errors) ? req.body.errors : [];
  if (rawErrors.length === 0) {
    return { accepted: 0 };
  }
  if (rawErrors.length > MAX_ERROR_BATCH_SIZE) {
    return reply.code(413).send({ error: `Batch exceeds ${MAX_ERROR_BATCH_SIZE} errors` });
  }

  const rows: IngestedErrorRow[] = [];
  for (const raw of rawErrors) {
    if (!raw || typeof raw !== 'object') continue;
    const e = raw as Record<string, unknown>;
    if (typeof e.fingerprint !== 'string' || typeof e.message !== 'string') continue;

    const lastSeenValue = e.last_seen;
    const lastSeen = typeof lastSeenValue === 'string' || typeof lastSeenValue === 'number'
      ? new Date(lastSeenValue)
      : lastSeenValue instanceof Date
        ? lastSeenValue
        : new Date();

    rows.push({
      fingerprint: e.fingerprint,
      message: e.message,
      stack: typeof e.stack === 'string' ? e.stack : null,
      route: typeof e.route === 'string' ? e.route : null,
      metadata: (e.metadata && typeof e.metadata === 'object')
        ? (e.metadata as Record<string, unknown>)
        : undefined,
      count: typeof e.count === 'number' && e.count > 0 ? e.count : 1,
      last_seen: lastSeen,
    });
  }

  if (rows.length === 0) {
    return { accepted: 0 };
  }

  await writeErrorBatch(rows);
  log.debug(`Ingested ${rows.length} error rows for user ${claims.slug}`);
  return { accepted: rows.length };
};
