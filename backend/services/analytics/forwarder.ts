// services/analytics/forwarder.ts
// Local-only analytics sink. Two parallel pipelines:
//   - events  → POST /api/analytics/events (batched 100 or every 2s)
//   - errors  → POST /api/analytics/errors (fingerprint-deduped in memory,
//               flushed every 2s — one wire-row per unique fingerprint with
//               a `count` field so hosted's errors-table upsert can add the
//               occurrences in a single increment)
// On network failure, each pipeline appends to its own JSONL queue file and
// keeps retrying — offline / hosted-down periods don't lose data.
//
// Register the sinks with the collector at import time so event.record() and
// errorTracker.capture() inside the local bundle route here.

import fs from 'fs';
import path from 'path';
import { registerCollector } from './collector.js';
import { getBootstrapToken } from '../../auth/localTokenValidator.js';
import { HOSTED_URL } from '../../config/hostedUrl.js';
import { getCruxDataDir } from '../../utils/cruxDataDir.js';
import { createLogger } from '../../utils/logger.js';
import type { PendingEvent } from './event.js';
import type { ErrorContext } from './errorTracker.js';
import type { HttpRecord } from './httpTracker.js';

const log = createLogger('ANALYTICS_FWD');

const FLUSH_INTERVAL_MS = 2_000;
const MAX_BUFFER_SIZE = 100;
const MAX_BATCH_SIZE = 500;          // server-side ingest cap
const MAX_ERROR_FLUSH_FINGERPRINTS = 500; // cap per POST to /api/analytics/errors
const QUEUE_MAX_BYTES = 5 * 1024 * 1024; // 5 MB — truncate oldest on overflow

let buffer: PendingEvent[] = [];
let flushTimer: NodeJS.Timeout | null = null;
let flushing = false;

// Error pipeline — keyed by fingerprint so a burst of identical errors
// collapses to one wire row before we even hit the network.
interface AggregatedError {
  fingerprint: string;
  message: string;
  stack?: string;
  route?: string | null;
  metadata?: Record<string, unknown>;
  count: number;
  last_seen: Date;
}
const errorBuffer: Map<string, AggregatedError> = new Map();
let errorFlushTimer: NodeJS.Timeout | null = null;
let errorFlushing = false;

const queuePath = (): string => {
  const dir = getCruxDataDir();
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  return path.join(dir, 'analytics-queue.jsonl');
};

const errorQueuePath = (): string => {
  const dir = getCruxDataDir();
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  return path.join(dir, 'analytics-error-queue.jsonl');
};

const appendToQueue = (events: PendingEvent[]): void => {
  try {
    const qp = queuePath();
    const lines = events.map((e) => JSON.stringify({ ...e, ts: e.ts.toISOString() })).join('\n') + '\n';
    fs.appendFileSync(qp, lines, 'utf-8');

    // Truncate oldest half if queue grew unbounded during a long outage
    const stat = fs.statSync(qp);
    if (stat.size > QUEUE_MAX_BYTES) {
      const contents = fs.readFileSync(qp, 'utf-8').split('\n').filter(Boolean);
      const keep = contents.slice(Math.floor(contents.length / 2));
      fs.writeFileSync(qp, keep.join('\n') + '\n', 'utf-8');
      log.warn(`analytics queue exceeded ${QUEUE_MAX_BYTES} bytes — dropped oldest half`);
    }
  } catch (err) {
    log.error('Failed to append to analytics queue:', (err as Error)?.message);
  }
};

const drainQueue = (): PendingEvent[] => {
  try {
    const qp = queuePath();
    if (!fs.existsSync(qp)) return [];
    const contents = fs.readFileSync(qp, 'utf-8');
    if (contents.length === 0) return [];
    fs.unlinkSync(qp);
    return contents
      .split('\n')
      .filter(Boolean)
      .map((line) => {
        try {
          const obj = JSON.parse(line);
          return { ...obj, ts: new Date(obj.ts) } as PendingEvent;
        } catch {
          return null;
        }
      })
      .filter((e): e is PendingEvent => e !== null);
  } catch (err) {
    log.error('Failed to drain analytics queue:', (err as Error)?.message);
    return [];
  }
};

const postBatch = async (events: PendingEvent[]): Promise<boolean> => {
  const token = getBootstrapToken();
  if (!token) {
    // No auth token yet — keep the events in the queue, retry later.
    return false;
  }

  const url = `${HOSTED_URL.replace(/\/$/, '')}/api/analytics/events`;
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        events: events.map((e) => ({ ...e, ts: e.ts.toISOString() })),
      }),
      // 10s cap — hosted ingest is a simple DB insert, shouldn't take long
      signal: AbortSignal.timeout(10_000),
    });
    return res.ok;
  } catch (err) {
    log.debug(`analytics forward failed: ${(err as Error)?.message || err}`);
    return false;
  }
};

const flush = async (): Promise<void> => {
  if (flushing) return;
  flushing = true;
  try {
    // First, try to drain the on-disk queue from past outages.
    const fromQueue = drainQueue();
    const pending = [...fromQueue, ...buffer.splice(0)];
    if (pending.length === 0) return;

    // Chop into batches the server will accept.
    for (let i = 0; i < pending.length; i += MAX_BATCH_SIZE) {
      const chunk = pending.slice(i, i + MAX_BATCH_SIZE);
      const ok = await postBatch(chunk);
      if (!ok) {
        // Put everything we haven't delivered back on disk and stop.
        appendToQueue(pending.slice(i));
        return;
      }
    }
  } finally {
    flushing = false;
  }
};

const scheduleFlush = (): void => {
  if (flushTimer) return;
  flushTimer = setTimeout(() => {
    flushTimer = null;
    void flush();
  }, FLUSH_INTERVAL_MS);
};

const forwardEvent = (event: PendingEvent): void => {
  buffer.push(event);
  if (buffer.length >= MAX_BUFFER_SIZE) {
    if (flushTimer) { clearTimeout(flushTimer); flushTimer = null; }
    void flush();
    return;
  }
  scheduleFlush();
};

// errorTracker dispatches here via the errorSink registration below. We keep
// a fingerprint-keyed aggregator so a burst of the same error (same fingerprint
// from many places on the local process) collapses to one wire row with a
// `count` field — hosted's errors-table upsert increments count by that value
// in a single round trip. This is what stops incident bursts from flooding
// the events table on hosted.

const appendErrorsToQueue = (rows: AggregatedError[]): void => {
  if (rows.length === 0) return;
  try {
    const qp = errorQueuePath();
    const lines = rows.map((r) => JSON.stringify({ ...r, last_seen: r.last_seen.toISOString() })).join('\n') + '\n';
    fs.appendFileSync(qp, lines, 'utf-8');

    const stat = fs.statSync(qp);
    if (stat.size > QUEUE_MAX_BYTES) {
      const contents = fs.readFileSync(qp, 'utf-8').split('\n').filter(Boolean);
      const keep = contents.slice(Math.floor(contents.length / 2));
      fs.writeFileSync(qp, keep.join('\n') + '\n', 'utf-8');
      log.warn(`analytics-error queue exceeded ${QUEUE_MAX_BYTES} bytes — dropped oldest half`);
    }
  } catch (err) {
    log.error('Failed to append to analytics-error queue:', (err as Error)?.message);
  }
};

const drainErrorQueue = (): AggregatedError[] => {
  try {
    const qp = errorQueuePath();
    if (!fs.existsSync(qp)) return [];
    const contents = fs.readFileSync(qp, 'utf-8');
    if (contents.length === 0) return [];
    fs.unlinkSync(qp);
    return contents
      .split('\n')
      .filter(Boolean)
      .map((line) => {
        try {
          const obj = JSON.parse(line);
          return { ...obj, last_seen: new Date(obj.last_seen) } as AggregatedError;
        } catch {
          return null;
        }
      })
      .filter((e): e is AggregatedError => e !== null);
  } catch (err) {
    log.error('Failed to drain analytics-error queue:', (err as Error)?.message);
    return [];
  }
};

/** Merge two aggregates (same fingerprint) into one, summing counts and
 *  keeping the most recent last_seen + the latest non-empty context fields. */
const mergeErrorInto = (target: AggregatedError, incoming: AggregatedError): void => {
  target.count += incoming.count;
  if (incoming.last_seen > target.last_seen) target.last_seen = incoming.last_seen;
  if (incoming.stack && !target.stack) target.stack = incoming.stack;
  if (incoming.route != null) target.route = incoming.route;
  if (incoming.metadata) target.metadata = incoming.metadata;
};

const postErrorBatch = async (rows: AggregatedError[]): Promise<boolean> => {
  const token = getBootstrapToken();
  if (!token) return false;

  const url = `${HOSTED_URL.replace(/\/$/, '')}/api/analytics/errors`;
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        errors: rows.map((r) => ({ ...r, last_seen: r.last_seen.toISOString() })),
      }),
      signal: AbortSignal.timeout(10_000),
    });
    return res.ok;
  } catch (err) {
    log.debug(`analytics-error forward failed: ${(err as Error)?.message || err}`);
    return false;
  }
};

const flushErrors = async (): Promise<void> => {
  if (errorFlushing) return;
  errorFlushing = true;
  try {
    // Merge any on-disk queue from past outages into the live map first so
    // duplicates across runs collapse correctly.
    const fromQueue = drainErrorQueue();
    for (const q of fromQueue) {
      const existing = errorBuffer.get(q.fingerprint);
      if (existing) mergeErrorInto(existing, q);
      else errorBuffer.set(q.fingerprint, q);
    }

    if (errorBuffer.size === 0) return;

    const pending = Array.from(errorBuffer.values());
    errorBuffer.clear();

    for (let i = 0; i < pending.length; i += MAX_ERROR_FLUSH_FINGERPRINTS) {
      const chunk = pending.slice(i, i + MAX_ERROR_FLUSH_FINGERPRINTS);
      const ok = await postErrorBatch(chunk);
      if (!ok) {
        appendErrorsToQueue(pending.slice(i));
        return;
      }
    }
  } finally {
    errorFlushing = false;
  }
};

const scheduleErrorFlush = (): void => {
  if (errorFlushTimer) return;
  errorFlushTimer = setTimeout(() => {
    errorFlushTimer = null;
    void flushErrors();
  }, FLUSH_INTERVAL_MS);
};

const forwardError = async (
  fingerprint: string,
  err: Error,
  ctx: ErrorContext,
): Promise<void> => {
  const existing = errorBuffer.get(fingerprint);
  if (existing) {
    // Same fingerprint fired again this interval — bump count, don't add a row.
    existing.count += 1;
    existing.last_seen = new Date();
    if (ctx.route) existing.route = ctx.route;
    if (ctx.metadata) existing.metadata = ctx.metadata;
  } else {
    errorBuffer.set(fingerprint, {
      fingerprint,
      message: err.message,
      stack: err.stack?.split('\n').slice(0, 10).join('\n'),
      route: ctx.route ?? null,
      metadata: ctx.metadata,
      count: 1,
      last_seen: new Date(),
    });
  }
  scheduleErrorFlush();
};

const forwardHttp = async (req: HttpRecord): Promise<void> => {
  forwardEvent({
    type: 'http.request',
    level: req.status >= 500 ? 'error' : req.status >= 400 ? 'warn' : 'info',
    user_id: req.user_id ?? null,
    session_id: null,
    request_id: req.request_id ?? null,
    payload: {
      method: req.method,
      path: req.path,
      status: req.status,
      duration_ms: req.duration_ms,
    },
    ts: new Date(),
  });
};

registerCollector({
  eventSink: forwardEvent,
  errorSink: forwardError,
  httpSink: forwardHttp,
  // Local has no Neon to init / flush / maintenance on. But onFlush is
  // useful at graceful shutdown — surface the in-memory buffers to disk so
  // nothing is lost when the process exits mid-interval.
  onFlush: async () => {
    if (buffer.length > 0) appendToQueue(buffer.splice(0));
    if (errorBuffer.size > 0) {
      appendErrorsToQueue(Array.from(errorBuffer.values()));
      errorBuffer.clear();
    }
  },
});
