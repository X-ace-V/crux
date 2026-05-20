// routes/admin/overview.ts
// GET /admin/overview — at-a-glance numbers for the dashboard's home page.
//
// Returns today's totals AND yesterday's for trend comparison, plus a 7-day
// sparkline series for each key metric. The frontend renders sparkline + trend
// arrow inside each StatCard, so we batch-fetch everything in one round trip.

import type { FastifyRequest, FastifyReply } from 'fastify';
import { getAnalyticsClient } from '../../services/analytics/client.js';

export const overviewRoute = async (_req: FastifyRequest, reply: FastifyReply) => {
  const sql = getAnalyticsClient();
  if (!sql) {
    return reply.code(503).send({ error: 'Analytics not configured' });
  }

  try {
    // ─── Today's totals ───
    const [dauToday, newUsersToday, messagesToday, errorsToday, costToday] = await Promise.all([
      sql`SELECT COUNT(DISTINCT user_id)::int AS n FROM events
          WHERE type = 'chat.sent' AND ts >= CURRENT_DATE AND user_id IS NOT NULL`,
      sql`SELECT COUNT(*)::int AS n FROM events
          WHERE type = 'user.signed_up' AND ts >= CURRENT_DATE`,
      sql`SELECT COUNT(*)::int AS n FROM events
          WHERE type = 'chat.sent' AND ts >= CURRENT_DATE AND user_id IS NOT NULL`,
      sql`SELECT COUNT(*)::int AS n FROM errors
          WHERE last_seen >= CURRENT_DATE`,
      sql`SELECT COALESCE(SUM((payload->>'cost_usd')::numeric), 0)::float AS n
          FROM events WHERE type = 'chat.completed' AND ts >= CURRENT_DATE AND user_id IS NOT NULL`,
    ]);

    // ─── Yesterday's totals (for trend arrows) ───
    const [dauYesterday, newUsersYesterday, messagesYesterday, errorsYesterday, costYesterday] = await Promise.all([
      sql`SELECT COUNT(DISTINCT user_id)::int AS n FROM events
          WHERE type = 'chat.sent'
            AND ts >= CURRENT_DATE - INTERVAL '1 day'
            AND ts <  CURRENT_DATE
            AND user_id IS NOT NULL`,
      sql`SELECT COUNT(*)::int AS n FROM events
          WHERE type = 'user.signed_up'
            AND ts >= CURRENT_DATE - INTERVAL '1 day'
            AND ts <  CURRENT_DATE`,
      sql`SELECT COUNT(*)::int AS n FROM events
          WHERE type = 'chat.sent'
            AND ts >= CURRENT_DATE - INTERVAL '1 day'
            AND ts <  CURRENT_DATE
            AND user_id IS NOT NULL`,
      sql`SELECT COUNT(*)::int AS n FROM errors
          WHERE last_seen >= CURRENT_DATE - INTERVAL '1 day'
            AND last_seen <  CURRENT_DATE`,
      sql`SELECT COALESCE(SUM((payload->>'cost_usd')::numeric), 0)::float AS n
          FROM events WHERE type = 'chat.completed'
            AND ts >= CURRENT_DATE - INTERVAL '1 day'
            AND ts <  CURRENT_DATE
            AND user_id IS NOT NULL`,
    ]);

    // ─── 7-day sparkline series (one row per day, last 7 days) ───
    // generate_series fills in days that have zero events so the sparkline is continuous.
    const sparklineRows = await sql`
      WITH days AS (
        SELECT generate_series(
          (CURRENT_DATE - INTERVAL '6 days')::date,
          CURRENT_DATE::date,
          INTERVAL '1 day'
        )::date AS day
      )
      SELECT
        d.day,
        COALESCE((SELECT COUNT(DISTINCT user_id)::int FROM events
          WHERE type = 'chat.sent' AND ts::date = d.day AND user_id IS NOT NULL), 0) AS dau,
        COALESCE((SELECT COUNT(*)::int FROM events
          WHERE type = 'chat.sent' AND ts::date = d.day AND user_id IS NOT NULL), 0) AS messages,
        COALESCE((SELECT COUNT(*)::int FROM errors
          WHERE last_seen::date = d.day), 0) AS errors,
        COALESCE((SELECT SUM((payload->>'cost_usd')::numeric)::float FROM events
          WHERE type = 'chat.completed' AND ts::date = d.day AND user_id IS NOT NULL), 0) AS cost
      FROM days d
      ORDER BY d.day
    `;

    // ─── Recent unresolved errors ───
    const recentErrors = await sql`
      SELECT fingerprint, message, route, last_seen, count, affected_users
      FROM errors
      WHERE resolved = FALSE
      ORDER BY last_seen DESC
      LIMIT 5
    `;

    return {
      today: {
        dau:        dauToday[0]?.n        ?? 0,
        new_users:  newUsersToday[0]?.n   ?? 0,
        messages:   messagesToday[0]?.n   ?? 0,
        errors:     errorsToday[0]?.n     ?? 0,
        cost:       costToday[0]?.n       ?? 0,
      },
      yesterday: {
        dau:        dauYesterday[0]?.n        ?? 0,
        new_users:  newUsersYesterday[0]?.n   ?? 0,
        messages:   messagesYesterday[0]?.n   ?? 0,
        errors:     errorsYesterday[0]?.n     ?? 0,
        cost:       costYesterday[0]?.n       ?? 0,
      },
      sparkline: sparklineRows,        // [{day, dau, messages, errors, cost}, ...]
      recent_errors: recentErrors,
      server_uptime_s: Math.round(process.uptime()),
      generated_at: new Date().toISOString(),
    };
  } catch (err) {
    return reply.code(500).send({ error: 'Query failed', detail: (err as Error)?.message });
  }
};
