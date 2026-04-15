// routes/admin/errors.ts
// GET /admin/errors                     — list deduped errors
// GET /admin/errors/:fingerprint        — single error detail + recent occurrences
// POST /admin/errors/:fingerprint/resolve — mark resolved

import type { FastifyRequest, FastifyReply } from 'fastify';
import { getAnalyticsClient } from '../../services/analytics/client.js';

export const listErrorsRoute = async (
  req: FastifyRequest<{ Querystring: { status?: 'open' | 'resolved' | 'all'; limit?: string } }>,
  reply: FastifyReply,
) => {
  const sql = getAnalyticsClient();
  if (!sql) return reply.code(503).send({ error: 'Analytics not configured' });

  const status = req.query.status || 'open';
  const limit = Math.min(parseInt(req.query.limit || '50', 10), 200);

  try {
    const rows = await (status === 'all'
      ? sql`
          SELECT fingerprint, message, route, first_seen, last_seen, count, affected_users, resolved
          FROM errors
          ORDER BY last_seen DESC
          LIMIT ${limit}
        `
      : status === 'resolved'
      ? sql`
          SELECT fingerprint, message, route, first_seen, last_seen, count, affected_users, resolved
          FROM errors
          WHERE resolved = TRUE
          ORDER BY last_seen DESC
          LIMIT ${limit}
        `
      : sql`
          SELECT fingerprint, message, route, first_seen, last_seen, count, affected_users, resolved
          FROM errors
          WHERE resolved = FALSE
          ORDER BY last_seen DESC
          LIMIT ${limit}
        `
    );

    return { errors: rows, count: rows.length };
  } catch (err) {
    return reply.code(500).send({ error: 'Query failed', detail: (err as Error)?.message });
  }
};

export const getErrorDetailRoute = async (
  req: FastifyRequest<{ Params: { fingerprint: string } }>,
  reply: FastifyReply,
) => {
  const sql = getAnalyticsClient();
  if (!sql) return reply.code(503).send({ error: 'Analytics not configured' });

  const { fingerprint } = req.params;

  try {
    const [errorRows, recentEvents] = await Promise.all([
      sql`
        SELECT fingerprint, message, stack, route, first_seen, last_seen, count, affected_users, resolved, metadata
        FROM errors
        WHERE fingerprint = ${fingerprint}
        LIMIT 1
      `,
      sql`
        SELECT id, ts, user_id, session_id, request_id, payload
        FROM events
        WHERE type = 'error.captured'
          AND payload->>'fingerprint' = ${fingerprint}
        ORDER BY ts DESC
        LIMIT 50
      `,
    ]);

    if (errorRows.length === 0) {
      return reply.code(404).send({ error: 'Error not found' });
    }

    return { error: errorRows[0], recent_occurrences: recentEvents };
  } catch (err) {
    return reply.code(500).send({ error: 'Query failed', detail: (err as Error)?.message });
  }
};

export const resolveErrorRoute = async (
  req: FastifyRequest<{ Params: { fingerprint: string } }>,
  reply: FastifyReply,
) => {
  const sql = getAnalyticsClient();
  if (!sql) return reply.code(503).send({ error: 'Analytics not configured' });

  const { fingerprint } = req.params;

  try {
    await sql`
      UPDATE errors
      SET resolved = TRUE, resolved_at = NOW()
      WHERE fingerprint = ${fingerprint}
    `;
    return { success: true, fingerprint };
  } catch (err) {
    return reply.code(500).send({ error: 'Update failed', detail: (err as Error)?.message });
  }
};
