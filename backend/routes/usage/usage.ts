// routes/usage/usage.ts
// API endpoints for the local model usage view

import type { FastifyRequest, FastifyReply } from 'fastify';
import {
  getStoredTotalUsage,
  getModelUsage,
} from '../../services/usage/usage.js';
import { clearUsageRecords } from '../../services/usage/usageDatabase.js';
import {
  loadLiveAssistTotalUsage,
  clearLiveAssistUsageRecords,
} from '../../services/usage/liveAssistUsage.js';
import { createLogger } from '../../utils/logger.js';

const log = createLogger('USAGE');

// GET /api/usage — overall usage summary (alias of /api/usage/total).
export const getUsageSummaryRoute = async (
  req: FastifyRequest,
  reply: FastifyReply
) => {
  try {
    const username = (req as any).authUser?.slug;
    const totals = getStoredTotalUsage(username);
    return { usage: totals };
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
    const usage = getModelUsage(model, username);
    if (!usage) return reply.code(404).send({ error: 'Model not found' });
    return { usage };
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

// GET /api/usage/live-assist/total — lifetime live-assist totals
export const getLiveAssistTotalUsageRoute = async (
  req: FastifyRequest,
  reply: FastifyReply
) => {
  try {
    const username = (req as any).authUser?.slug;
    const totals = loadLiveAssistTotalUsage(username);
    return { usage: totals };
  } catch (error) {
    log.error('Live-assist total usage error:', error);
    return reply.code(500).send({ error: 'Failed to get live-assist usage' });
  }
};

// DELETE /api/usage/live-assist — clear live-assist usage records
export const clearLiveAssistUsageRoute = async (
  req: FastifyRequest,
  reply: FastifyReply
) => {
  try {
    const username = (req as any).authUser?.slug;
    clearLiveAssistUsageRecords(username);
    return { success: true };
  } catch (error) {
    log.error('Clear live-assist usage error:', error);
    return reply.code(500).send({ error: 'Failed to clear live-assist usage' });
  }
};
