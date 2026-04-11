// services/usage/usage.ts

import { ulid } from 'ulid';
import {
  addUsageRecord,
  loadTotalUsage,
  type UsageRecord,
  type TokenBreakdown,
  type TotalUsageData,
  type ModelTotalUsage,
} from './usageDatabase.js';

import {
  createEmptyCostBreakdown,
  type CostBreakdown,
  type InputBreakdown,
} from '../../types/usage.js';

// ── Helpers ──

const normalizeInputBreakdown = (b?: InputBreakdown): InputBreakdown => ({
  systemPrompt: b?.systemPrompt || 0,
  conversationHistory: b?.conversationHistory || 0,
  userMessage: b?.userMessage || 0,
  images: b?.images || 0,
  agentInstructions: b?.agentInstructions || 0,
  tools: b?.tools || 0,
  sdkOverhead: b?.sdkOverhead || 0,
});

const normalizeCostBreakdown = (c?: CostBreakdown): CostBreakdown => ({
  input: c?.input || 0,
  output: c?.output || 0,
  reasoning: c?.reasoning || 0,
  cacheRead: c?.cacheRead || 0,
  cacheWrite: c?.cacheWrite || 0,
});

const createUsageRecord = (
  sessionId: string,
  messageId: string,
  model: string,
  provider: string,
  cost: number,
  tokens: TokenBreakdown,
  costBreakdown?: CostBreakdown,
): UsageRecord => {
  return {
    id: ulid(),
    sessionId,
    messageId,
    model,
    provider,
    cost: cost || 0,
    costBreakdown: normalizeCostBreakdown(costBreakdown),
    tokens: {
      total: tokens?.total || 0,
      input: tokens?.input || 0,
      output: tokens?.output || 0,
      reasoning: tokens?.reasoning || 0,
      cache: {
        read: tokens?.cache?.read || 0,
        write: tokens?.cache?.write || 0,
      },
      inputBreakdown: normalizeInputBreakdown(tokens?.inputBreakdown),
    },
    timestamp: new Date().toISOString(),
  };
};

export const recordUsage = (
  sessionId: string,
  messageId: string,
  model: string,
  provider: string,
  cost: number,
  tokens: TokenBreakdown,
  costBreakdown?: CostBreakdown,
  userId?: string,
): void => {
  addUsageRecord(
    createUsageRecord(sessionId, messageId, model, provider, cost, tokens, costBreakdown),
    userId,
  );
};

export { createEmptyCostBreakdown };

// ── Query API ──
// All reads now come from the pre-aggregated totals file. Per-session records
// are no longer written (old files are left orphaned on disk).

export const getStoredTotalUsage = (userId?: string): TotalUsageData => {
  return loadTotalUsage(userId);
};

export const getModelUsage = (model: string, userId?: string): ModelTotalUsage | null => {
  const totals = loadTotalUsage(userId);
  return totals.byModel[model] || null;
};
