// routes/admin/users.ts
// GET /admin/users/stats        — DAU/MAU time series + signups per day (for charts)
// GET /admin/users              — top active users
// GET /admin/users/:id/activity — single user's event timeline (for support debugging)

import type { FastifyRequest, FastifyReply } from 'fastify';
import { getAnalyticsClient } from '../../services/analytics/client.js';
import { summarizeEvent } from '../../services/analytics/eventSummarizer.js';

export const userStatsRoute = async (_req: FastifyRequest, reply: FastifyReply) => {
  const sql = getAnalyticsClient();
  if (!sql) return reply.code(503).send({ error: 'Analytics not configured' });

  try {
    const [dauSeries, newUsersSeries, mau, totalMessages] = await Promise.all([
      // DAU time series — last 30 days
      sql`
        SELECT ts::date AS day, COUNT(DISTINCT user_id)::int AS dau
        FROM events
        WHERE type = 'chat.sent'
          AND ts >= NOW() - INTERVAL '30 days'
          AND user_id IS NOT NULL
        GROUP BY day
        ORDER BY day
      `,
      // New signups per day — last 30 days
      sql`
        SELECT ts::date AS day, COUNT(*)::int AS signups
        FROM events
        WHERE type = 'user.signed_up'
          AND ts >= NOW() - INTERVAL '30 days'
        GROUP BY day
        ORDER BY day
      `,
      // MAU — distinct users active in last 30 days
      sql`
        SELECT COUNT(DISTINCT user_id)::int AS count
        FROM events
        WHERE type = 'chat.sent'
          AND ts >= NOW() - INTERVAL '30 days'
          AND user_id IS NOT NULL
      `,
      // Total user messages in last 30 days — denominator for avg messages/user
      sql`
        SELECT COUNT(*)::int AS count
        FROM events
        WHERE type = 'chat.sent'
          AND ts >= NOW() - INTERVAL '30 days'
          AND user_id IS NOT NULL
      `,
    ]);

    return {
      dau_series:       dauSeries,
      signups_series:   newUsersSeries,
      mau:              mau[0]?.count ?? 0,
      total_messages:   totalMessages[0]?.count ?? 0,
    };
  } catch (err) {
    return reply.code(500).send({ error: 'Query failed', detail: (err as Error)?.message });
  }
};

export const topUsersRoute = async (
  req: FastifyRequest<{ Querystring: { limit?: string; days?: string } }>,
  reply: FastifyReply,
) => {
  const sql = getAnalyticsClient();
  if (!sql) return reply.code(503).send({ error: 'Analytics not configured' });

  const limit = Math.min(parseInt(req.query.limit || '50', 10), 200);
  const days  = Math.min(parseInt(req.query.days  || '7',  10), 90);

  try {
    const rows = await sql`
      SELECT
        user_id,
        COUNT(*) FILTER (WHERE type = 'chat.sent')::int       AS messages,
        COUNT(*) FILTER (WHERE type = 'session.created')::int AS sessions,
        COUNT(*) FILTER (WHERE type = 'tool.called')::int     AS tool_calls,
        COALESCE(SUM((payload->>'cost_usd')::numeric) FILTER (WHERE type = 'chat.completed'), 0)::float AS cost_usd,
        MAX(ts) AS last_active
      FROM events
      WHERE user_id IS NOT NULL
        AND ts >= NOW() - (${days} || ' days')::interval
      GROUP BY user_id
      ORDER BY messages DESC, last_active DESC
      LIMIT ${limit}
    `;

    return { users: rows, count: rows.length };
  } catch (err) {
    return reply.code(500).send({ error: 'Query failed', detail: (err as Error)?.message });
  }
};

export const userActivityRoute = async (
  req: FastifyRequest<{ Params: { id: string }; Querystring: { limit?: string } }>,
  reply: FastifyReply,
) => {
  const sql = getAnalyticsClient();
  if (!sql) return reply.code(503).send({ error: 'Analytics not configured' });

  const { id } = req.params;
  const limit = Math.min(parseInt(req.query.limit || '100', 10), 500);

  try {
    const rows = await sql`
      SELECT id, ts, type, level, session_id, payload
      FROM events
      WHERE user_id = ${id}
      ORDER BY ts DESC
      LIMIT ${limit}
    `;

    const events = rows.map((r) => ({
      ...r,
      summary: summarizeEvent({ type: r.type, level: r.level, payload: r.payload }),
    }));

    return { user_id: id, events, count: events.length };
  } catch (err) {
    return reply.code(500).send({ error: 'Query failed', detail: (err as Error)?.message });
  }
};
