// services/analytics/errorTracker.ts
// Public API for error capture. Computes a stable fingerprint (sha256 of message +
// top stack frames) and dispatches to the registered sink. Also always records an
// 'error.captured' event for the activity feed.
//
// The actual database write + Discord webhook fires from writer.ts (hosted only).
// On local, forwarder.ts receives the dispatch and forwards to hosted.

import crypto from 'crypto';
import { event } from './event.js';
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

  // Always also record as an event for the activity feed
  event.record('error.captured', {
    fingerprint,
    message: error.message,
    route: context.route,
    metadata: context.metadata,
  }, {
    level: 'error',
    user_id: context.user_id,
    session_id: context.session_id,
    request_id: context.request_id,
  });

  void dispatchError(fingerprint, error, context);

  return fingerprint;
};

export const errorTracker = { capture };
