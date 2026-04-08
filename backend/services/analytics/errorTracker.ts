// services/analytics/errorTracker.ts
// Mini-Sentry: deduplicates errors by fingerprint, increments count for repeats,
// fires Discord webhook on first occurrence of new fingerprint.
//
// Usage:
//   import { errorTracker } from '../services/analytics/errorTracker.js';
//   errorTracker.capture(err, { route: '/api/chat', user_id, request_id });

import crypto from 'crypto';
import { getAnalyticsClient } from './client.js';
import { sendDiscordAlert } from './discordAlert.js';
import { event } from './event.js';
import { createLogger } from '../../utils/logger.js';

const log = createLogger('ANALYTICS');

export interface ErrorContext {
  route?: string;
  user_id?: string | null;
  session_id?: string | null;
  request_id?: string | null;
  metadata?: Record<string, unknown>;
}

/**
 * Build a fingerprint from the error message + first 3 stack frames.
 * Same error from the same code path → same fingerprint → deduped.
 */
const fingerprintError = (err: Error): string => {
  const message = err.message || 'Unknown error';
  const stackLines = (err.stack || '').split('\n').slice(1, 4).join('\n');
  return crypto.createHash('sha256').update(`${message}\n${stackLines}`).digest('hex').slice(0, 16);
};

/**
 * Record an error. Deduplicates by fingerprint. Increments count for repeats.
 * Returns the fingerprint so callers can correlate.
 *
 * On first occurrence of a fingerprint: fires the Discord webhook (if configured).
 * On repeat occurrence: just bumps count + last_seen.
 *
 * Async/fire-and-forget. Never throws.
 */
const capture = (err: Error | unknown, context: ErrorContext = {}): string => {
  const error = err instanceof Error ? err : new Error(String(err));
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

  // Async write to errors table — fire and forget
  void writeErrorRow(fingerprint, error, context);

  return fingerprint;
};

const writeErrorRow = async (
  fingerprint: string,
  err: Error,
  context: ErrorContext,
): Promise<void> => {
  const sql = getAnalyticsClient();
  if (!sql) return;

  try {
    // Try to UPSERT — if new, insert and trigger Discord alert; if existing, increment.
    const result = await sql`
      INSERT INTO errors (fingerprint, message, stack, route, metadata, count, last_seen)
      VALUES (
        ${fingerprint},
        ${err.message},
        ${err.stack || null},
        ${context.route || null},
        ${JSON.stringify(context.metadata || {})}::jsonb,
        1,
        NOW()
      )
      ON CONFLICT (fingerprint) DO UPDATE
      SET count = errors.count + 1,
          last_seen = NOW()
      RETURNING (xmax = 0) AS is_new
    `;

    const isNew = result[0]?.is_new === true;

    if (isNew) {
      // First occurrence — fire Discord alert (graceful no-op if webhook not set)
      void sendDiscordAlert({
        title: '🚨 New error in production',
        message: err.message,
        fingerprint,
        route: context.route,
        userId: context.user_id || undefined,
        stack: err.stack,
      });
    }
  } catch (writeErr) {
    log.error('Failed to write error row:', (writeErr as Error)?.message || writeErr);
    // Fall back to stdout so the error isn't silently dropped
    log.error(`[error] ${err.message}`, { fingerprint, route: context.route });
  }
};

export const errorTracker = { capture };
