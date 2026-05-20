// services/analytics/errorTracker.ts
// Public API for error capture. Computes a stable fingerprint (sha256 of route +
// message + top stack frames) and dispatches to the registered sink.
//
// The actual database write + Discord webhook fires from writer.ts (hosted only).
// On local, forwarder.ts receives the dispatch and forwards to hosted.
//
// Note: we deliberately do NOT mirror each capture as an `error.captured` event.
// The `errors` table is the system of record — its upsert already deduplicates
// by fingerprint and increments `count` on repeats, so a burst of the same
// error from many users is one row, not thousands. Writing an event per
// occurrence used to flood the events table during incidents.

import crypto from 'crypto';
import { dispatchError } from './collector.js';

export interface ErrorContext {
  route?: string;
  user_id?: string | null;
  session_id?: string | null;
  request_id?: string | null;
  metadata?: Record<string, unknown>;
}

const fingerprintError = (err: Error, route?: string): string => {
  const message = err.message || 'Unknown error';
  const stackLines = (err.stack || '').split('\n').slice(1, 4).join('\n');
  const routePart = route || 'unknown-route';
  return crypto.createHash('sha256').update(`${routePart}\n${message}\n${stackLines}`).digest('hex').slice(0, 16);
};

/**
 * Record an error. Deduplicates by fingerprint on the sink side. Returns the
 * fingerprint so callers can correlate.
 *
 * Async/fire-and-forget. Never throws.
 */
const stringifyUnknown = (value: unknown): string => {
  if (value === null || value === undefined) return String(value);
  if (typeof value === 'string') return value;
  // Prisma errors & many library errors cross async boundaries as plain objects
  // whose `.message` is still set. Prefer that over JSON.stringify — otherwise
  // enumerable-only serialization drops the real message and we get payloads
  // like `{"clientVersion":"7.4.2"}` which are useless in analytics.
  if (typeof value === 'object') {
    const maybeMsg = (value as { message?: unknown }).message;
    if (typeof maybeMsg === 'string' && maybeMsg) return maybeMsg;
    const maybeErr = (value as { error?: unknown }).error;
    if (typeof maybeErr === 'string' && maybeErr) return maybeErr;
  }
  try { return JSON.stringify(value); } catch { return String(value); }
};

// Errors that are expected / user-facing / external-dependency noise, not
// system bugs. Filtering at capture-time stops them from flooding the errors
// table and firing Discord alerts on first-occurrence. Treat this list as
// "warn, not error" — if you add a pattern, it becomes invisible in analytics.
const CAPACITY_PATTERNS = [
  /no available ports/i,                         // OpenCode port pool
  /max(?:imum)? concurrent sessions? reached/i,  // startSession.ts session cap
  /max(?:imum)? sessions?/i,                     // generic session cap variants
  /session limit/i,                              // front-end-surfaced session cap
  /too many (?:pending|concurrent|open|active|sse)/i, // pair/SSE capacity guards
];

const TRANSIENT_PATTERNS = [
  /rate limit/i,                  // any rate-limit-ish message even outside 429
  /retry limit|max(?:imum)? retries|retries exhausted|too many retries/i,
  /\baborted\b|operation was cancel(?:l)?ed|request aborted/i, // user aborts, AbortController
];

const PIPE_PATTERNS = [
  /\bEPIPE\b|broken pipe/i, // Electron closed the stdio; our log writes fail
];

const isNonSystemError = (err: unknown): boolean => {
  // ── 4xx HTTP responses (rate limits, validation, auth) — normal client-facing behavior ──
  const statusCode = (err as { statusCode?: number })?.statusCode;
  if (typeof statusCode === 'number' && statusCode >= 400 && statusCode < 500) return true;

  // Some backend throws use `httpCode` (e.g., startSession) instead of Fastify's `statusCode`.
  const httpCode = (err as { httpCode?: number })?.httpCode;
  if (typeof httpCode === 'number' && httpCode >= 400 && httpCode < 500) return true;

  const code = (err as { code?: string })?.code;
  const name = (err as { name?: string })?.name;

  // Fastify rate-limit plugin — belt-and-suspenders alongside the statusCode check above.
  if (code === 'FST_ERR_RATE_LIMIT') return true;

  // ── Electron closed the parent stdio pipe — every subsequent log write throws ──
  if (code === 'EPIPE' || code === 'ERR_STREAM_DESTROYED') return true;

  // ── AbortController / user cancellation — not a server bug ──
  if (code === 'ABORT_ERR' || code === 'ERR_ABORTED' || name === 'AbortError') return true;

  const message = err instanceof Error ? err.message : typeof err === 'string' ? err : '';
  if (!message) return false;

  for (const re of PIPE_PATTERNS) if (re.test(message)) return true;
  for (const re of CAPACITY_PATTERNS) if (re.test(message)) return true;
  for (const re of TRANSIENT_PATTERNS) if (re.test(message)) return true;

  return false;
};

const capture = (err: Error | unknown, context: ErrorContext = {}): string => {
  const error = err instanceof Error ? err : new Error(stringifyUnknown(err));
  const fingerprint = fingerprintError(error, context.route);
  if (isNonSystemError(err)) return fingerprint;  // filter benign noise before dispatch
  void dispatchError(fingerprint, error, context);
  return fingerprint;
};

export const errorTracker = { capture };
