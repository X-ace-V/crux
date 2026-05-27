// routes/dev.ts
// Development-only escape hatches for poking at background pipelines without
// restarting the backend. Routes registered here MUST be no-ops in production.

import type { FastifyRequest, FastifyReply } from 'fastify';
import { NODE_ENV } from '../config/env.js';
import { catchUpPendingSummaries } from '../services/ai/dailySummary.js';
import { triggerImmediateSweep } from '../services/ai/summarySweeper.js';
import { createLogger } from '../utils/logger.js';

const log = createLogger('DEV_ROUTES');

const isProductionEnvironment = (): boolean => NODE_ENV === 'production';

// POST /api/dev/flush-summaries
// Forces an immediate run of catchUpPendingSummaries for the authenticated
// user's DB context (already entered by the onRequest hook). Used while
// validating background session summaries without waiting for the sweeper.
export const flushSummariesRoute = async (
  req: FastifyRequest,
  reply: FastifyReply,
) => {
  if (isProductionEnvironment()) {
    return reply.code(404).send({ error: 'Not found' });
  }

  const username = (req as any).authUser?.slug;
  if (!username) {
    return reply.code(401).send({ error: 'Authentication required' });
  }

  try {
    log.info(`Manual summary flush requested for user ${username}`);
    await catchUpPendingSummaries();
    // Also sweep across all user dirs in case the operator wants the global
    // backlog cleared from a single curl, not just the authenticated user's.
    await triggerImmediateSweep();
    return { success: true };
  } catch (error) {
    log.error('Manual summary flush failed:', error);
    return reply.code(500).send({ error: 'Flush failed' });
  }
};
