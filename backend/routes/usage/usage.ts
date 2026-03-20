// routes/usage/usage.ts
// API endpoints for model usage analytics

import type { FastifyRequest, FastifyReply } from 'fastify';
import {
  getTotalUsage,
  getStoredTotalUsage,
  getSessionUsage,
  getModelUsage,
  getSessionUsageRecords,
} from '../../services/usage/usage.js';
import { clearUsageRecords } from '../../services/usage/usageDatabase.js';
import { createLogger } from '../../utils/logger.js';

const log = createLogger('USAGE');

// GET /api/usage — overall usage summary (total + per-model breakdown)
export const getUsageSummaryRoute = async (
  req: FastifyRequest,
  reply: FastifyReply
) => {
  try {
    const username = (req as any).authUser?.slug;
    const summary = getTotalUsage(username);
    return { usage: summary };
  } catch (error) {
    log.error('Summary error:', error);
    return reply.code(500).send({ error: 'Failed to get usage summary' });
  }
};

// GET /api/usage/total — stored total usage (fast O(1) read)
export const getTotalUsageRoute = async (
  req: FastifyRequest,
  reply: FastifyReply
) => {
  try {
    const username = (req as any).authUser?.slug;
    const totals = getStoredTotalUsage(username);
    return { usage: totals };
  } catch (error) {
    log.error('Total usage error:', error);
    return reply.code(500).send({ error: 'Failed to get total usage' });
  }
};

// GET /api/usage/sessions/:sessionId — usage for a specific session
interface SessionUsageParams {
  sessionId: string;
}

export const getSessionUsageRoute = async (
  req: FastifyRequest<{ Params: SessionUsageParams }>,
  reply: FastifyReply
) => {
  const { sessionId } = req.params;
  const username = (req as any).authUser?.slug;

  try {
    const summary = getSessionUsage(sessionId, username);
    const records = getSessionUsageRecords(sessionId, username);
    return { usage: summary, records };
  } catch (error) {
    log.error('Session usage error:', error);
    return reply.code(500).send({ error: 'Failed to get session usage' });
  }
};

// GET /api/usage/models/:model — usage for a specific model
interface ModelUsageParams {
  model: string;
}

export const getModelUsageRoute = async (
  req: FastifyRequest<{ Params: ModelUsageParams }>,
  reply: FastifyReply
) => {
  const { model } = req.params;
  const username = (req as any).authUser?.slug;

  try {
    const summary = getModelUsage(model, username);
    return { usage: summary };
  } catch (error) {
    log.error('Model usage error:', error);
    return reply.code(500).send({ error: 'Failed to get model usage' });
  }
};

// DELETE /api/usage — clear all usage records
export const clearUsageRoute = async (
  req: FastifyRequest,
  reply: FastifyReply
) => {
  try {
    const username = (req as any).authUser?.slug;
    clearUsageRecords(username);
    return { success: true };
  } catch (error) {
    log.error('Clear error:', error);
    return reply.code(500).send({ error: 'Failed to clear usage data' });
  }
};
