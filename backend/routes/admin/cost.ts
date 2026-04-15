// routes/admin/cost.ts
// GET /admin/cost — cost trends pulled from chat.completed events.
//
// Note on terminology: a single user message can produce multiple model turns
// when the agent uses tools (each tool call → model continuation = one
// chat.completed event). So we expose BOTH numbers separately:
//   - messages_sent (chat.sent count) — what the user actually typed
//   - model_turns   (chat.completed count) — what we billed for
// The frontend labels them clearly so users aren't confused.

import type { FastifyRequest, FastifyReply } from 'fastify';
import { getAnalyticsClient } from '../../services/analytics/client.js';

export const costRoute = async (
  req: FastifyRequest<{ Querystring: { days?: string } }>,
  reply: FastifyReply,
) => {
  const sql = getAnalyticsClient();
  if (!sql) return reply.code(503).send({ error: 'Analytics not configured' });

  const days = Math.min(parseInt(req.query.days || '30', 10), 90);

  try {
    const [dailyTrend, byModel, byUser, totals, bySource] = await Promise.all([
      // Daily cost trend — joined with chat.sent counts so the dashboard can show both
      sql`
        SELECT
          ts::date AS day,
          COALESCE(SUM((payload->>'cost_usd')::numeric) FILTER (WHERE type = 'chat.completed'), 0)::float AS cost_usd,
          COALESCE(SUM((payload->>'tokens_in')::int)   FILTER (WHERE type = 'chat.completed'), 0)::int   AS tokens_in,
          COALESCE(SUM((payload->>'tokens_out')::int)  FILTER (WHERE type = 'chat.completed'), 0)::int   AS tokens_out,
          COUNT(*) FILTER (WHERE type = 'chat.sent')::int      AS messages_sent,
          COUNT(*) FILTER (WHERE type = 'chat.completed')::int AS model_turns
        FROM events
        WHERE type IN ('chat.sent', 'chat.completed')
          AND ts >= NOW() - (${days} || ' days')::interval
        GROUP BY day
        ORDER BY day
      `,
      // Cost by model — friendly name applied client-side
      sql`
        SELECT
          payload->>'model' AS model,
          COALESCE(SUM((payload->>'cost_usd')::numeric), 0)::float AS cost_usd,
          COUNT(*)::int                                            AS model_turns,
          COALESCE(SUM((payload->>'tokens_in')::int), 0)::int      AS tokens_in,
          COALESCE(SUM((payload->>'tokens_out')::int), 0)::int     AS tokens_out
        FROM events
        WHERE type = 'chat.completed'
          AND ts >= NOW() - (${days} || ' days')::interval
          AND payload ? 'model'
        GROUP BY model
        ORDER BY cost_usd DESC
      `,
      // Top users by cost — also include their messages_sent count for honest labels
      sql`
        SELECT
          user_id,
          COALESCE(SUM((payload->>'cost_usd')::numeric) FILTER (WHERE type = 'chat.completed'), 0)::float AS cost_usd,
          COUNT(*) FILTER (WHERE type = 'chat.sent')::int      AS messages_sent,
          COUNT(*) FILTER (WHERE type = 'chat.completed')::int AS model_turns
        FROM events
        WHERE type IN ('chat.sent', 'chat.completed')
          AND ts >= NOW() - (${days} || ' days')::interval
          AND user_id IS NOT NULL
        GROUP BY user_id
        ORDER BY cost_usd DESC
        LIMIT 20
      `,
      // Window totals — both metrics
      sql`
        SELECT
          COALESCE(SUM((payload->>'cost_usd')::numeric) FILTER (WHERE type = 'chat.completed'), 0)::float AS total_cost_usd,
          COUNT(*) FILTER (WHERE type = 'chat.sent')::int       AS total_messages_sent,
          COUNT(*) FILTER (WHERE type = 'chat.completed')::int  AS total_model_turns,
          COUNT(DISTINCT user_id)::int                          AS distinct_users
        FROM events
        WHERE type IN ('chat.sent', 'chat.completed')
          AND ts >= NOW() - (${days} || ' days')::interval
      `,
      // Per-surface split — answers "how much did the extension cost vs the desktop?"
      sql`
        SELECT
          COALESCE(payload->>'source', 'main') AS source,
          COALESCE(SUM((payload->>'cost_usd')::numeric) FILTER (WHERE type = 'chat.completed'), 0)::float AS cost_usd,
          COUNT(*) FILTER (WHERE type = 'chat.sent')::int      AS messages_sent,
          COUNT(*) FILTER (WHERE type = 'chat.completed')::int AS model_turns
        FROM events
        WHERE type IN ('chat.sent', 'chat.completed')
          AND ts >= NOW() - (${days} || ' days')::interval
        GROUP BY COALESCE(payload->>'source', 'main')
        ORDER BY cost_usd DESC
      `,
    ]);

    return {
      days_window: days,
      totals: totals[0] || {
        total_cost_usd: 0,
        total_messages_sent: 0,
        total_model_turns: 0,
        distinct_users: 0,
      },
      daily_trend: dailyTrend,
      by_model:    byModel,
      by_user:     byUser,
      by_source:   bySource,
    };
  } catch (err) {
    return reply.code(500).send({ error: 'Query failed', detail: (err as Error)?.message });
  }
};
