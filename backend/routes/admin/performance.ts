// routes/admin/performance.ts
// GET /admin/performance — endpoint latency stats from sampled http_requests.

import type { FastifyRequest, FastifyReply } from 'fastify';
import { getAnalyticsClient } from '../../services/analytics/client.js';

export const performanceRoute = async (
  req: FastifyRequest<{ Querystring: { hours?: string } }>,
  reply: FastifyReply,
) => {
  const sql = getAnalyticsClient();
  if (!sql) return reply.code(503).send({ error: 'Analytics not configured' });

  const hours = Math.min(parseInt(req.query.hours || '24', 10), 168); // max 7 days

  try {
    const [byEndpoint, errorRates, slowest] = await Promise.all([
      // Latency by endpoint — count, avg, p50, p95
      sql`
        SELECT
          path,
          COUNT(*)::int AS count,
          AVG(duration_ms)::int AS avg_ms,
          PERCENTILE_CONT(0.5)  WITHIN GROUP (ORDER BY duration_ms)::int AS p50_ms,
          PERCENTILE_CONT(0.95) WITHIN GROUP (ORDER BY duration_ms)::int AS p95_ms,
          PERCENTILE_CONT(0.99) WITHIN GROUP (ORDER BY duration_ms)::int AS p99_ms
        FROM http_requests
        WHERE ts >= NOW() - (${hours} || ' hours')::interval
        GROUP BY path
        ORDER BY count DESC
        LIMIT 50
      `,
      // 4xx/5xx counts by path
      sql`
        SELECT
          path,
          COUNT(*) FILTER (WHERE status >= 500)::int AS errors_5xx,
          COUNT(*) FILTER (WHERE status >= 400 AND status < 500)::int AS errors_4xx
        FROM http_requests
        WHERE ts >= NOW() - (${hours} || ' hours')::interval
          AND status >= 400
        GROUP BY path
        ORDER BY (COUNT(*) FILTER (WHERE status >= 500) + COUNT(*) FILTER (WHERE status >= 400 AND status < 500)) DESC
        LIMIT 20
      `,
      // Top 10 slowest individual requests
      sql`
        SELECT ts, method, path, status, duration_ms, user_id
        FROM http_requests
        WHERE ts >= NOW() - (${hours} || ' hours')::interval
        ORDER BY duration_ms DESC
        LIMIT 10
      `,
    ]);

    return {
      hours_window: hours,
      by_endpoint:  byEndpoint,
      error_rates:  errorRates,
      slowest:      slowest,
    };
  } catch (err) {
    return reply.code(500).send({ error: 'Query failed', detail: (err as Error)?.message });
  }
};
