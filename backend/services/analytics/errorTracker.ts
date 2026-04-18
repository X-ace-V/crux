// services/analytics/errorTracker.ts
// Public API for error capture. Computes a stable fingerprint (sha256 of message +
// top stack frames) and dispatches to the registered sink.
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

const fingerprintError = (err: Error): string => {
  const message = err.message || 'Unknown error';
  const stackLines = (err.stack || '').split('\n').slice(1, 4).join('\n');
  return crypto.createHash('sha256').update(`${message}\n${stackLines}`).digest('hex').slice(0, 16);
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
  try { return JSON.stringify(value); } catch { return String(value); }
};

const capture = (err: Error | unknown, context: ErrorContext = {}): string => {
  const error = err instanceof Error ? err : new Error(stringifyUnknown(err));
  const fingerprint = fingerprintError(error);
  void dispatchError(fingerprint, error, context);
  return fingerprint;
};

export const errorTracker = { capture };
