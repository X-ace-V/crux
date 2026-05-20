// services/analytics/writer.ts
// Hosted-only: registers the Neon-backed sinks and lifecycle hooks with the
// collector registry. Importing this module wires:
//   - event sink → buffered batch insert into `events` table (buffer.ts)
//   - error sink → upsert into `errors` table + first-occurrence Discord alert
//   - http sink  → sampled insert into `http_requests` table
//   - init       → runs schema.sql via client.ts.initAnalytics
//   - flush      → buffer.ts.flushAnalyticsNow (graceful shutdown)
//   - maintenance→ cleanup + daily aggregation loops
//
// The local bundle MUST NOT import this file — it transitively pulls in
// `@neondatabase/serverless`. The forbidden-imports esbuild plugin (C4)
// will fail the local build if it does.

import { registerCollector } from './collector.js';
import { enqueueEvent, flushAnalyticsNow } from './buffer.js';
import { initAnalytics as initAnalyticsClient, getAnalyticsClient } from './client.js';
import { startAnalyticsMaintenance, stopAnalyticsMaintenance } from './maintenance.js';
import { sendDiscordAlert } from './discordAlert.js';
import { createLogger } from '../../utils/logger.js';
import type { PendingEvent } from './event.js';
import type { ErrorContext } from './errorTracker.js';
import type { HttpRecord } from './httpTracker.js';

const log = createLogger('ANALYTICS');

const writeErrorRow = async (
  fingerprint: string,
  err: Error,
  context: ErrorContext,
): Promise<void> => {
  const sql = getAnalyticsClient();
  if (!sql) return;

  try {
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

    if (context.user_id) {
      await sql`
        INSERT INTO error_users (fingerprint, user_id, last_seen, count)
        VALUES (${fingerprint}, ${context.user_id}, NOW(), 1)
        ON CONFLICT (fingerprint, user_id) DO UPDATE
        SET count = error_users.count + 1,
            last_seen = NOW()
      `;

      await sql`
        UPDATE errors
        SET affected_users = (
          SELECT COUNT(*)::int
          FROM error_users
          WHERE error_users.fingerprint = ${fingerprint}
        )
        WHERE fingerprint = ${fingerprint}
      `;
    }

    if (isNew) {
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
    log.error(`[error] ${err.message}`, { fingerprint, route: context.route });
  }
};

const writeHttpRow = async (req: HttpRecord): Promise<void> => {
  const sql = getAnalyticsClient();
  if (!sql) return;

  try {
    await sql`
      INSERT INTO http_requests (method, path, status, duration_ms, user_id, request_id)
      VALUES (
        ${req.method},
        ${req.path},
        ${req.status},
        ${req.duration_ms},
        ${req.user_id || null},
        ${req.request_id || null}
      )
    `;
  } catch (err) {
    log.warn('http_requests insert failed:', (err as Error)?.message || err);
  }
};

registerCollector({
  eventSink: (event: PendingEvent) => { enqueueEvent(event); },
  errorSink: writeErrorRow,
  httpSink: writeHttpRow,
  onInit: initAnalyticsClient,
  onFlush: flushAnalyticsNow,
  onStartMaintenance: startAnalyticsMaintenance,
  onStopMaintenance: stopAnalyticsMaintenance,
});
