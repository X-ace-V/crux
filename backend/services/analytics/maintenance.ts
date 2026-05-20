// services/analytics/maintenance.ts
// Two recurring jobs run inside the backend process:
//
//   1. Cleanup — deletes events/http_requests older than RETENTION_DAYS so the
//      analytics DB doesn't grow forever. Runs once a day.
//
//   2. Daily aggregation — fills the metrics_daily table with yesterday's totals.
//      Lets the Overview/Cost dashboards load instantly (1 row per day) instead
//      of aggregating millions of events on every page view.
//
// Both run as setInterval inside the backend (no separate cron service needed).

import { getAnalyticsClient } from './client.js';
import { createLogger } from '../../utils/logger.js';

const log = createLogger('ANALYTICS');

const RETENTION_DAYS = 7;
const DAILY_INTERVAL_MS = 24 * 60 * 60 * 1000;
const STARTUP_DELAY_MS = 5 * 60 * 1000;  // wait 5 minutes after boot before first run

let cleanupTimer: NodeJS.Timeout | null = null;
let aggregationTimer: NodeJS.Timeout | null = null;

const runCleanup = async (): Promise<void> => {
  const sql = getAnalyticsClient();
  if (!sql) return;

  try {
    const eventsDeleted = await sql`
      DELETE FROM events WHERE ts < NOW() - (${RETENTION_DAYS} || ' days')::interval
      RETURNING 1
    `;
    const httpDeleted = await sql`
      DELETE FROM http_requests WHERE ts < NOW() - (${RETENTION_DAYS} || ' days')::interval
      RETURNING 1
    `;
    log.info(`Analytics cleanup: deleted ${eventsDeleted.length} events, ${httpDeleted.length} http_requests (>${RETENTION_DAYS}d)`);
  } catch (err) {
    log.error('Analytics cleanup failed:', (err as Error)?.message || err);
  }
};

const runDailyAggregation = async (): Promise<void> => {
  const sql = getAnalyticsClient();
  if (!sql) return;

  try {
    // Aggregate yesterday in UTC. Idempotent — UPSERT on date PK.
    await sql`
      INSERT INTO metrics_daily (
        date, dau, new_users, total_messages,
        total_tokens_in, total_tokens_out, total_cost_usd,
        total_errors, total_requests, computed_at
      )
      SELECT
        (NOW() - INTERVAL '1 day')::date AS date,
        COALESCE(COUNT(DISTINCT user_id) FILTER (WHERE type = 'chat.sent' AND user_id IS NOT NULL), 0)::int AS dau,
        COALESCE(COUNT(*) FILTER (WHERE type = 'user.signed_up'), 0)::int AS new_users,
        COALESCE(COUNT(*) FILTER (WHERE type = 'chat.sent'), 0)::int AS total_messages,
        COALESCE(SUM((payload->>'tokens_in')::bigint) FILTER (WHERE type = 'chat.completed'), 0)::bigint AS total_tokens_in,
        COALESCE(SUM((payload->>'tokens_out')::bigint) FILTER (WHERE type = 'chat.completed'), 0)::bigint AS total_tokens_out,
        COALESCE(SUM((payload->>'cost_usd')::numeric) FILTER (WHERE type = 'chat.completed'), 0) AS total_cost_usd,
        COALESCE((
          SELECT COUNT(*) FROM errors
          WHERE last_seen >= (NOW() - INTERVAL '1 day')::date
            AND last_seen <  (NOW())::date
        ), 0)::int AS total_errors,
        0 AS total_requests,
        NOW() AS computed_at
      FROM events
      WHERE ts >= (NOW() - INTERVAL '1 day')::date
        AND ts <  (NOW())::date
      ON CONFLICT (date) DO UPDATE SET
        dau              = EXCLUDED.dau,
        new_users        = EXCLUDED.new_users,
        total_messages   = EXCLUDED.total_messages,
        total_tokens_in  = EXCLUDED.total_tokens_in,
        total_tokens_out = EXCLUDED.total_tokens_out,
        total_cost_usd   = EXCLUDED.total_cost_usd,
        total_errors     = EXCLUDED.total_errors,
        computed_at      = EXCLUDED.computed_at
    `;

    // Also aggregate http_requests count (separate query because it's a different table)
    await sql`
      UPDATE metrics_daily
      SET total_requests = COALESCE((
        SELECT COUNT(*) FROM http_requests
        WHERE ts >= (NOW() - INTERVAL '1 day')::date
          AND ts <  (NOW())::date
      ), 0)
      WHERE date = (NOW() - INTERVAL '1 day')::date
    `;

    log.info('Analytics: daily aggregation complete for yesterday');
  } catch (err) {
    log.error('Analytics daily aggregation failed:', (err as Error)?.message || err);
  }
};

/**
 * Start both maintenance loops. Called once from server.ts on startup.
 * Both jobs run after STARTUP_DELAY_MS and then every 24h.
 */
export const startAnalyticsMaintenance = (): void => {
  if (!getAnalyticsClient()) return;  // analytics disabled - nothing to maintain

  cleanupTimer = setTimeout(() => {
    void runCleanup();
    cleanupTimer = setInterval(runCleanup, DAILY_INTERVAL_MS);
  }, STARTUP_DELAY_MS);

  aggregationTimer = setTimeout(() => {
    void runDailyAggregation();
    aggregationTimer = setInterval(runDailyAggregation, DAILY_INTERVAL_MS);
  }, STARTUP_DELAY_MS + 30_000);  // run aggregation 30s after cleanup so they don't collide
};

/**
 * Stop both maintenance loops. Called from gracefulShutdown in server.ts.
 */
export const stopAnalyticsMaintenance = (): void => {
  if (cleanupTimer) {
    clearTimeout(cleanupTimer);
    clearInterval(cleanupTimer);
    cleanupTimer = null;
  }
  if (aggregationTimer) {
    clearTimeout(aggregationTimer);
    clearInterval(aggregationTimer);
    aggregationTimer = null;
  }
};
