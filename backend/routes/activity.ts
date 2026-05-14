// routes/activity.ts
// Backs the GitHub-style activity heatmap in Settings → General.
// Returns per-day counts of the user's own messages over a rolling window,
// grouped by local-date substring of the ISO timestamp column.

import type { FastifyRequest, FastifyReply } from 'fastify';
import { getActiveUserDb } from '../services/storage/database.js';
import { createLogger } from '../utils/logger.js';

const log = createLogger('ACTIVITY');

const DEFAULT_DAYS = 371; // 53 full weeks - matches the heatmap grid
const MAX_DAYS = 365 * 3;

interface DailyRow {
  day: string;
  count: number;
}

export const getDailyActivityRoute = async (
  req: FastifyRequest<{ Querystring: { days?: string } }>,
  reply: FastifyReply,
) => {
  const username = (req as any).authUser?.slug;
  if (!username) return reply.code(401).send({ error: 'Authentication required' });

  const parsed = parseInt(req.query.days ?? '', 10);
  const days = Number.isFinite(parsed) && parsed > 0
    ? Math.min(parsed, MAX_DAYS)
    : DEFAULT_DAYS;

  try {
    const db = getActiveUserDb();
    const rows = db.prepare(
      `SELECT substr(timestamp, 1, 10) AS day, COUNT(*) AS count
       FROM messages
       WHERE role = 'user'
         AND timestamp >= datetime('now', ?)
       GROUP BY day
       ORDER BY day ASC`
    ).all(`-${days} days`) as DailyRow[];

    return { days, activity: rows };
  } catch (error) {
    log.error('GET /api/activity/daily failed:', error);
    return reply.code(500).send({ error: 'Failed to load activity' });
  }
};
