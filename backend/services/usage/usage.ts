// services/usage/usage.ts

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

// ── Types ──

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

// ── Helpers ──

const createUsageRecord = (
  sessionId: string,
  messageId: string,
  model: string,
  provider: string,
  cost: number,
  tokens: TokenBreakdown,
): UsageRecord => {
  return {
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
};

export const recordUsage = (
  sessionId: string,
  messageId: string,
  model: string,
  provider: string,
  cost: number,
  tokens: TokenBreakdown,
  userId?: string,
): void => {
  addUsageRecord(
    createUsageRecord(sessionId, messageId, model, provider, cost, tokens),
    userId,
  );
};

const aggregateRecords = (records: UsageRecord[]): UsageSummary => {
  const summariesByModel = new Map<string, ModelUsageSummary>();

  let totalCost = 0;
  let totalTokens = 0;
  let inputTokens = 0;
  let outputTokens = 0;
  let reasoningTokens = 0;

  for (const usageRecord of records) {
    totalCost += usageRecord.cost;
    totalTokens += usageRecord.tokens.total;
    inputTokens += usageRecord.tokens.input;
    outputTokens += usageRecord.tokens.output;
    reasoningTokens += usageRecord.tokens.reasoning;

    const existingModelSummary = summariesByModel.get(usageRecord.model);

    if (existingModelSummary) {
      existingModelSummary.totalCost += usageRecord.cost;
      existingModelSummary.totalTokens += usageRecord.tokens.total;
      existingModelSummary.inputTokens += usageRecord.tokens.input;
      existingModelSummary.outputTokens += usageRecord.tokens.output;
      existingModelSummary.reasoningTokens += usageRecord.tokens.reasoning;
      existingModelSummary.cacheReadTokens += usageRecord.tokens.cache.read;
      existingModelSummary.cacheWriteTokens += usageRecord.tokens.cache.write;
      existingModelSummary.requestCount += 1;
    } else {
      summariesByModel.set(usageRecord.model, {
        model: usageRecord.model,
        provider: usageRecord.provider,
        totalCost: usageRecord.cost,
        totalTokens: usageRecord.tokens.total,
        inputTokens: usageRecord.tokens.input,
        outputTokens: usageRecord.tokens.output,
        reasoningTokens: usageRecord.tokens.reasoning,
        cacheReadTokens: usageRecord.tokens.cache.read,
        cacheWriteTokens: usageRecord.tokens.cache.write,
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
    byModel: Array.from(summariesByModel.values()),
  };
};

// ── Query API ──

export const getTotalUsage = (userId?: string): UsageSummary => {
  return aggregateRecords(getAllUsageRecords(userId));
};

export const getStoredTotalUsage = (userId?: string): TotalUsageData => {
  return loadTotalUsage(userId);
};

export const getSessionUsage = (sessionId: string, userId?: string): UsageSummary => {
  return aggregateRecords(getUsageRecordsBySession(sessionId, userId));
};

export const getModelUsage = (model: string, userId?: string): UsageSummary => {
  return aggregateRecords(getUsageRecordsByModel(model, userId));
};

export const getSessionUsageRecords = (sessionId: string, userId?: string): UsageRecord[] => {
  return getUsageRecordsBySession(sessionId, userId);
};
