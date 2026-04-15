// services/analytics/forwarder.ts
// Local-only analytics sink. Buffers events in memory, flushes to hosted
// /api/analytics/events on a 2s timer or when the buffer hits 100 events.
// On network failure, appends to a JSONL queue file and keeps retrying —
// offline / hosted-down periods don't lose data.
//
// Register the sink with the collector at import time so event.record()
// inside the local bundle routes here.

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
const QUEUE_MAX_BYTES = 5 * 1024 * 1024; // 5 MB — truncate oldest on overflow

let buffer: PendingEvent[] = [];
let flushTimer: NodeJS.Timeout | null = null;
let flushing = false;

const queuePath = (): string => {
  const dir = getCruxDataDir();
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  return path.join(dir, 'analytics-queue.jsonl');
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

// errorTracker + httpTracker want their own (fingerprint, err, ctx) / (record)
// shapes but on local we just let them land on the events stream too — the
// hosted-side writer handles dedupe. Forward them through the same pipe by
// synthesizing a PendingEvent.

const forwardError = async (
  fingerprint: string,
  err: Error,
  ctx: ErrorContext,
): Promise<void> => {
  forwardEvent({
    type: 'error.captured',
    level: 'error',
    user_id: ctx.user_id ?? null,
    session_id: ctx.session_id ?? null,
    request_id: ctx.request_id ?? null,
    payload: {
      fingerprint,
      message: err.message,
      stack: err.stack?.split('\n').slice(0, 10).join('\n'),
      route: ctx.route ?? null,
      metadata: ctx.metadata ?? null,
    },
    ts: new Date(),
  });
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
  // useful at graceful shutdown — surface the in-memory buffer to disk.
  onFlush: async () => {
    if (buffer.length > 0) appendToQueue(buffer.splice(0));
  },
});
