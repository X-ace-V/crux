// services/usage/usage.ts
// Business logic for recording and querying model usage

import { ulid } from 'ulid';
import {
  addUsageRecord,
  getAllUsageRecords,
  getUsageRecordsBySession,
  getUsageRecordsByModel,
  loadTotalUsage,
  type UsageRecord,
  type TokenBreakdown,
  type TotalUsageData,
} from './usageDatabase.js';

// ============================================
// Types
// ============================================

export interface ModelUsageSummary {
  model: string;
  provider: string;
  totalCost: number;
  totalTokens: number;
  inputTokens: number;
  outputTokens: number;
  reasoningTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  requestCount: number;
}

export interface UsageSummary {
  totalCost: number;
  totalTokens: number;
  inputTokens: number;
  outputTokens: number;
  reasoningTokens: number;
  requestCount: number;
  byModel: ModelUsageSummary[];
}

// ============================================
// Record Usage
// ============================================

export const recordUsage = (
  sessionId: string,
  messageId: string,
  model: string,
  provider: string,
  cost: number,
  tokens: TokenBreakdown
): void => {
  const record: UsageRecord = {
    id: ulid(),
    sessionId,
    messageId,
    model,
    provider,
    cost: cost || 0,
    tokens: {
      total: tokens?.total || 0,
      input: tokens?.input || 0,
      output: tokens?.output || 0,
      reasoning: tokens?.reasoning || 0,
      cache: {
        read: tokens?.cache?.read || 0,
        write: tokens?.cache?.write || 0,
      },
    },
    timestamp: new Date().toISOString(),
  };

  addUsageRecord(record);
};

// ============================================
// Aggregation Helpers
// ============================================

const aggregateRecords = (records: UsageRecord[]): UsageSummary => {
  const byModelMap = new Map<string, ModelUsageSummary>();

  let totalCost = 0;
  let totalTokens = 0;
  let inputTokens = 0;
  let outputTokens = 0;
  let reasoningTokens = 0;

  for (const r of records) {
    totalCost += r.cost;
    totalTokens += r.tokens.total;
    inputTokens += r.tokens.input;
    outputTokens += r.tokens.output;
    reasoningTokens += r.tokens.reasoning;

    // Per-model aggregation
    const key = r.model;
    const existing = byModelMap.get(key);

    if (existing) {
      existing.totalCost += r.cost;
      existing.totalTokens += r.tokens.total;
      existing.inputTokens += r.tokens.input;
      existing.outputTokens += r.tokens.output;
      existing.reasoningTokens += r.tokens.reasoning;
      existing.cacheReadTokens += r.tokens.cache.read;
      existing.cacheWriteTokens += r.tokens.cache.write;
      existing.requestCount += 1;
    } else {
      byModelMap.set(key, {
        model: r.model,
        provider: r.provider,
        totalCost: r.cost,
        totalTokens: r.tokens.total,
        inputTokens: r.tokens.input,
        outputTokens: r.tokens.output,
        reasoningTokens: r.tokens.reasoning,
        cacheReadTokens: r.tokens.cache.read,
        cacheWriteTokens: r.tokens.cache.write,
        requestCount: 1,
      });
    }
  }

  return {
    totalCost,
    totalTokens,
    inputTokens,
    outputTokens,
    reasoningTokens,
    requestCount: records.length,
    byModel: Array.from(byModelMap.values()),
  };
};

// ============================================
// Query Functions
// ============================================

/**
 * Get overall usage summary (total + per-model breakdown)
 */
export const getTotalUsage = (): UsageSummary => {
  const records = getAllUsageRecords();
  return aggregateRecords(records);
};

/**
 * Get stored total usage directly from total-usage.json (O(1) read, no re-aggregation)
 */
export const getStoredTotalUsage = (): TotalUsageData => {
  return loadTotalUsage();
};

/**
 * Get usage for a specific session (total + per-model within that session)
 */
export const getSessionUsage = (sessionId: string): UsageSummary => {
  const records = getUsageRecordsBySession(sessionId);
  return aggregateRecords(records);
};

/**
 * Get usage for a specific model across all sessions
 */
export const getModelUsage = (model: string): UsageSummary => {
  const records = getUsageRecordsByModel(model);
  return aggregateRecords(records);
};

/**
 * Get raw usage records for a session (for detailed/timeline view)
 */
export const getSessionUsageRecords = (sessionId: string): UsageRecord[] => {
  return getUsageRecordsBySession(sessionId);
};
