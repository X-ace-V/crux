// services/analytics/buffer.ts
// Async batched writer for events. Collects writes in memory, flushes every FLUSH_INTERVAL_MS
// or when buffer hits MAX_BUFFER_SIZE. Never blocks request handlers — fire and forget.
//
// On flush failure: falls back to logging the dropped events to stdout so they're not lost
// silently. The backend keeps running.

import { neon } from '@neondatabase/serverless';
import { getAnalyticsClient } from './client.js';
import { createLogger } from '../../utils/logger.js';

const log = createLogger('ANALYTICS');

const FLUSH_INTERVAL_MS = 2_000;   // flush every 2s
const MAX_BUFFER_SIZE = 100;       // or when 100 events accumulate
const MAX_DROP_RETRY = 3;          // give up after 3 failed flushes for the same batch

export interface PendingEvent {
  type: string;
  level: 'info' | 'warn' | 'error';
  user_id: string | null;
  session_id: string | null;
  request_id: string | null;
  payload: Record<string, unknown>;
  ts: Date;
}

const buffer: PendingEvent[] = [];
let flushTimer: NodeJS.Timeout | null = null;
let flushing = false;

/** Add an event to the buffer. Triggers a flush if the buffer is full. */
export const enqueueEvent = (event: PendingEvent): void => {
  buffer.push(event);

  if (buffer.length >= MAX_BUFFER_SIZE) {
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

/** Drain the buffer to the analytics DB. Safe to call concurrently — uses a flushing flag. */
const flushBuffer = async (): Promise<void> => {
  if (flushing || buffer.length === 0) return;

  const sql = getAnalyticsClient();
  if (!sql) {
    // No analytics configured — drop the buffer silently (already warned at init)
    buffer.length = 0;
    return;
  }

  flushing = true;
  const batch = buffer.splice(0, buffer.length);

  try {
    // Bulk insert via UNNEST — one round trip for the entire batch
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
    log.error(`Analytics flush failed (${batch.length} events dropped):`, (err as Error)?.message || err);
    // Print the dropped events to stdout as a fallback so they're recoverable from platform logs
    for (const event of batch) {
      log.warn(`[dropped event] ${event.type}`, event.payload);
    }
  } finally {
    flushing = false;
  }
};

/** Force-flush the buffer. Call on graceful shutdown to avoid losing pending events. */
export const flushAnalyticsNow = async (): Promise<void> => {
  if (flushTimer) {
    clearTimeout(flushTimer);
    flushTimer = null;
  }
  await flushBuffer();
};
