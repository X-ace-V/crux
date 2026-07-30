// services/analytics/buffer.ts
// Async batched writer for events and sampled http requests. Collects writes
// in memory, flushes every FLUSH_INTERVAL_MS or when the combined buffers hit
// MAX_BUFFER_SIZE. Never blocks request handlers - fire and forget.
//
// The flush interval is deliberately long: Neon bills compute-hours and only
// autosuspends after minutes of idle, so rare large batches cost far less
// than a steady 2s trickle that keeps the endpoint hot 24/7.
//
// On flush failure: falls back to logging the dropped rows to stdout so
// they're not lost silently. The backend keeps running.

import { getAnalyticsClient } from './client.js';
import { createLogger } from '../../utils/logger.js';
import type { PendingEvent } from './event.js';
import type { HttpRecord } from './httpTracker.js';

const log = createLogger('ANALYTICS');

const FLUSH_INTERVAL_MS = 5 * 60_000;  // long idle gaps let Neon autosuspend
const MAX_BUFFER_SIZE = 100;           // flush early when this many rows accumulate

export interface PendingHttpRow extends HttpRecord {
  ts: Date;  // captured at enqueue time - batching must not skew timestamps
}

const eventBuffer: PendingEvent[] = [];
const httpBuffer: PendingHttpRow[] = [];
let flushTimer: NodeJS.Timeout | null = null;
let flushing = false;

const pendingCount = (): number => eventBuffer.length + httpBuffer.length;

const scheduleOrFlush = (): void => {
  if (pendingCount() >= MAX_BUFFER_SIZE) {
    void flushBuffer();
    return;
  }
  if (!flushTimer) {
    flushTimer = setTimeout(() => {
      flushTimer = null;
      void flushBuffer();
    }, FLUSH_INTERVAL_MS);
  }
};

/** Add an event to the buffer. Triggers a flush if the buffer is full. */
export const enqueueEvent = (event: PendingEvent): void => {
  eventBuffer.push(event);
  scheduleOrFlush();
};

/** Add a sampled http request row to the buffer. Same flush lifecycle as events. */
export const enqueueHttp = (row: PendingHttpRow): void => {
  httpBuffer.push(row);
  scheduleOrFlush();
};

const flushEvents = async (sql: NonNullable<ReturnType<typeof getAnalyticsClient>>): Promise<void> => {
  if (eventBuffer.length === 0) return;
  const batch = eventBuffer.splice(0, eventBuffer.length);

  try {
    // Bulk insert via UNNEST - one round trip for the entire batch
    const types       = batch.map((e) => e.type);
    const levels      = batch.map((e) => e.level);
    const userIds     = batch.map((e) => e.user_id);
    const sessionIds  = batch.map((e) => e.session_id);
    const requestIds  = batch.map((e) => e.request_id);
    const payloads    = batch.map((e) => JSON.stringify(e.payload));
    const tsValues    = batch.map((e) => e.ts.toISOString());

    await sql`
      INSERT INTO events (type, level, user_id, session_id, request_id, payload, ts)
      SELECT * FROM UNNEST(
        ${types}::text[],
        ${levels}::text[],
        ${userIds}::text[],
        ${sessionIds}::text[],
        ${requestIds}::text[],
        ${payloads}::jsonb[],
        ${tsValues}::timestamptz[]
      )
    `;
  } catch (err) {
    log.error(`Analytics event flush failed (${batch.length} events dropped):`, (err as Error)?.message || err);
    // Print the dropped events to stdout as a fallback so they're recoverable from platform logs
    for (const event of batch) {
      log.warn(`[dropped event] ${event.type}`, event.payload);
    }
  }
};

const flushHttp = async (sql: NonNullable<ReturnType<typeof getAnalyticsClient>>): Promise<void> => {
  if (httpBuffer.length === 0) return;
  const batch = httpBuffer.splice(0, httpBuffer.length);

  try {
    const methods     = batch.map((r) => r.method);
    const paths       = batch.map((r) => r.path);
    const statuses    = batch.map((r) => r.status);
    const durations   = batch.map((r) => r.duration_ms);
    const userIds     = batch.map((r) => r.user_id ?? null);
    const requestIds  = batch.map((r) => r.request_id ?? null);
    const tsValues    = batch.map((r) => r.ts.toISOString());

    await sql`
      INSERT INTO http_requests (method, path, status, duration_ms, user_id, request_id, ts)
      SELECT * FROM UNNEST(
        ${methods}::text[],
        ${paths}::text[],
        ${statuses}::int[],
        ${durations}::int[],
        ${userIds}::text[],
        ${requestIds}::text[],
        ${tsValues}::timestamptz[]
      )
    `;
  } catch (err) {
    log.error(`Analytics http flush failed (${batch.length} rows dropped):`, (err as Error)?.message || err);
  }
};

/** Drain both buffers to the analytics DB. Safe to call concurrently - uses a flushing flag. */
const flushBuffer = async (): Promise<void> => {
  if (flushing || pendingCount() === 0) return;

  const sql = getAnalyticsClient();
  if (!sql) {
    // No analytics configured - drop the buffers silently (already warned at init)
    eventBuffer.length = 0;
    httpBuffer.length = 0;
    return;
  }

  flushing = true;
  try {
    await flushEvents(sql);
    await flushHttp(sql);
  } finally {
    flushing = false;
    // Rows enqueued while the flush was in flight would otherwise wait for
    // the next enqueue to reschedule - pick them up on the normal interval.
    if (pendingCount() > 0) scheduleOrFlush();
  }
};

/** Force-flush the buffers. Call on graceful shutdown to avoid losing pending rows. */
export const flushAnalyticsNow = async (): Promise<void> => {
  if (flushTimer) {
    clearTimeout(flushTimer);
    flushTimer = null;
  }
  await flushBuffer();
};
