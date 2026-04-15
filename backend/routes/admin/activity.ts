// routes/admin/activity.ts
// GET /admin/activity — filterable event firehose. Backs the "Activity" page.
// Filters: type, level, user_id, time range. All optional.

import type { FastifyRequest, FastifyReply } from 'fastify';
import { getAnalyticsClient } from '../../services/analytics/client.js';
import { summarizeEvent } from '../../services/analytics/eventSummarizer.js';

interface ActivityQuery {
  type?: string;
  level?: 'info' | 'warn' | 'error';
  user_id?: string;
  source?: 'main' | 'extension';   // chat surface filter
  since?: string;                   // ISO timestamp
  limit?: string;
}

export const activityRoute = async (
  req: FastifyRequest<{ Querystring: ActivityQuery }>,
  reply: FastifyReply,
) => {
  const sql = getAnalyticsClient();
  if (!sql) return reply.code(503).send({ error: 'Analytics not configured' });

  const limit = Math.min(parseInt(req.query.limit || '100', 10), 500);
  const type    = req.query.type    || null;
  const level   = req.query.level   || null;
  const userId  = req.query.user_id || null;
  const source  = req.query.source  || null;
  const since   = req.query.since   || null;

  try {
    // Single dynamic query — all filters optional via NULL coalescing.
    // The source filter looks at payload->>'source' which is set by both chat
    // routes (main app and extension). Other event types don't carry source.
    const rows = await sql`
      SELECT id, ts, type, level, user_id, session_id, request_id, payload
      FROM events
      WHERE (${type}::text   IS NULL OR type = ${type})
        AND (${level}::text  IS NULL OR level = ${level})
        AND (${userId}::text IS NULL OR user_id = ${userId})
        AND (${source}::text IS NULL OR payload->>'source' = ${source})
        AND (${since}::timestamptz IS NULL OR ts >= ${since}::timestamptz)
      ORDER BY ts DESC
      LIMIT ${limit}
    `;

    // Attach a human-readable summary to each event so the frontend never has
    // to render raw JSON. Single source of truth in eventSummarizer.ts.
    const events = rows.map((r) => ({
      ...r,
      summary: summarizeEvent({ type: r.type, level: r.level, payload: r.payload }),
    }));

    return { events, count: events.length };
  } catch (err) {
    return reply.code(500).send({ error: 'Query failed', detail: (err as Error)?.message });
  }
};
