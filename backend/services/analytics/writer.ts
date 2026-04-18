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

/**
 * Batch-upsert a pre-deduplicated list of error occurrences into the `errors`
 * table in one round trip. Used by the /api/analytics/errors ingest endpoint
 * so local-bundled backends can forward a bucket of { fingerprint, count }
 * tuples during incident bursts — the single upsert increments errors.count
 * by the reported count per fingerprint, so 10k same-fingerprint captures on
 * a local backend land as one row mutation on hosted.
 *
 * Does NOT emit Discord alerts (batch ingest is typically high-volume field
 * errors; per-first-occurrence alerts still fire on direct hosted captures
 * via writeErrorRow).
 */
export interface IngestedErrorRow {
  fingerprint: string;
  message: string;
  stack?: string | null;
  route?: string | null;
  metadata?: Record<string, unknown>;
  count: number;
  last_seen: Date;
}

export const writeErrorBatch = async (rows: IngestedErrorRow[]): Promise<void> => {
  if (rows.length === 0) return;
  const sql = getAnalyticsClient();
  if (!sql) return;

  try {
    const fingerprints = rows.map((r) => r.fingerprint);
    const messages     = rows.map((r) => r.message);
    const stacks       = rows.map((r) => r.stack ?? null);
    const routes       = rows.map((r) => r.route ?? null);
    const metadatas    = rows.map((r) => JSON.stringify(r.metadata ?? {}));
    const counts       = rows.map((r) => Math.max(1, Math.floor(r.count)));
    const lastSeens    = rows.map((r) => r.last_seen.toISOString());

    await sql`
      INSERT INTO errors (fingerprint, message, stack, route, metadata, count, last_seen)
      SELECT * FROM UNNEST(
        ${fingerprints}::text[],
        ${messages}::text[],
        ${stacks}::text[],
        ${routes}::text[],
        ${metadatas}::jsonb[],
        ${counts}::integer[],
        ${lastSeens}::timestamptz[]
      )
      ON CONFLICT (fingerprint) DO UPDATE
      SET count = errors.count + EXCLUDED.count,
          last_seen = GREATEST(errors.last_seen, EXCLUDED.last_seen)
    `;
  } catch (err) {
    log.error('writeErrorBatch failed:', (err as Error)?.message || err);
  }
};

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
