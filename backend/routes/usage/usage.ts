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

// GET /api/usage — overall usage summary (total + per-model breakdown)
export const getUsageSummaryRoute = async (
  _req: FastifyRequest,
  _reply: FastifyReply
) => {
  try {
    const summary = getTotalUsage();
    return { usage: summary };
  } catch (error) {
    console.error('[USAGE] Summary error:', error);
    return _reply.code(500).send({ error: 'Failed to get usage summary' });
  }
};

// GET /api/usage/total — stored total usage (fast O(1) read from total-usage.json)
export const getTotalUsageRoute = async (
  _req: FastifyRequest,
  _reply: FastifyReply
) => {
  try {
    const totals = getStoredTotalUsage();
    return { usage: totals };
  } catch (error) {
    console.error('[USAGE] Total usage error:', error);
    return _reply.code(500).send({ error: 'Failed to get total usage' });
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

  try {
    const summary = getSessionUsage(sessionId);
    const records = getSessionUsageRecords(sessionId);
    return { usage: summary, records };
  } catch (error) {
    console.error('[USAGE] Session usage error:', error);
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

  try {
    const summary = getModelUsage(model);
    return { usage: summary };
  } catch (error) {
    console.error('[USAGE] Model usage error:', error);
    return reply.code(500).send({ error: 'Failed to get model usage' });
  }
};

// DELETE /api/usage — clear all usage records
export const clearUsageRoute = async (
  _req: FastifyRequest,
  _reply: FastifyReply
) => {
  try {
    clearUsageRecords();
    return { success: true };
  } catch (error) {
    console.error('[USAGE] Clear error:', error);
    return _reply.code(500).send({ error: 'Failed to clear usage data' });
  }
};
