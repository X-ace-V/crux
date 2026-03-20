// services/usage/usageDatabase.ts
// Standalone JSON file storage for usage analytics

import { getUserPaths } from '../../config.js';
import { safeReadJSON, safeWriteJSON } from '../storage/storage.js';
import { createLogger } from '../../utils/logger.js';

const log = createLogger('USAGE');

// ============================================
// Types
// ============================================

export interface TokenBreakdown {
  total: number;
  input: number;
  output: number;
  reasoning: number;
  cache: { read: number; write: number };
}

export interface UsageRecord {
  id: string;
  sessionId: string;
  messageId: string;
  model: string;
  provider: string;
  cost: number;
  tokens: TokenBreakdown;
  timestamp: string;
}

interface UsageData {
  records: UsageRecord[];
}

export interface ModelTotalUsage {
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

export interface TotalUsageData {
  totalCost: number;
  totalTokens: number;
  inputTokens: number;
  outputTokens: number;
  reasoningTokens: number;
  requestCount: number;
  byModel: Record<string, ModelTotalUsage>;
}

// ============================================
// Path Resolution
// ============================================

const getUsagePath = (username?: string): string => {
  if (!username) throw new Error('[UsageDB] username is required for per-user storage');
  return getUserPaths(username).usagePath;
};

const getTotalUsagePath = (username?: string): string => {
  if (!username) throw new Error('[UsageDB] username is required for per-user storage');
  return getUserPaths(username).totalUsagePath;
};

// ============================================
// File I/O
// ============================================

const loadUsageData = (userId?: string): UsageData => {
  return safeReadJSON<UsageData>(getUsagePath(userId), { records: [] });
};

const saveUsageData = (data: UsageData, userId?: string): void => {
  safeWriteJSON(getUsagePath(userId), data);
};

// ============================================
// Total Usage File I/O
// ============================================

const defaultTotalUsage = (): TotalUsageData => ({
  totalCost: 0,
  totalTokens: 0,
  inputTokens: 0,
  outputTokens: 0,
  reasoningTokens: 0,
  requestCount: 0,
  byModel: {},
});

export const loadTotalUsage = (userId?: string): TotalUsageData => {
  return safeReadJSON<TotalUsageData>(getTotalUsagePath(userId), defaultTotalUsage());
};

const saveTotalUsage = (data: TotalUsageData, userId?: string): void => {
  safeWriteJSON(getTotalUsagePath(userId), data);
};

const updateTotalUsage = (record: UsageRecord, userId?: string): void => {
  const totals = loadTotalUsage(userId);

  totals.totalCost += record.cost;
  totals.totalTokens += record.tokens.total;
  totals.inputTokens += record.tokens.input;
  totals.outputTokens += record.tokens.output;
  totals.reasoningTokens += record.tokens.reasoning;
  totals.requestCount += 1;

  const model = totals.byModel[record.model];
  if (model) {
    model.totalCost += record.cost;
    model.totalTokens += record.tokens.total;
    model.inputTokens += record.tokens.input;
    model.outputTokens += record.tokens.output;
    model.reasoningTokens += record.tokens.reasoning;
    model.cacheReadTokens += record.tokens.cache.read;
    model.cacheWriteTokens += record.tokens.cache.write;
    model.requestCount += 1;
  } else {
    totals.byModel[record.model] = {
      provider: record.provider,
      totalCost: record.cost,
      totalTokens: record.tokens.total,
      inputTokens: record.tokens.input,
      outputTokens: record.tokens.output,
      reasoningTokens: record.tokens.reasoning,
      cacheReadTokens: record.tokens.cache.read,
      cacheWriteTokens: record.tokens.cache.write,
      requestCount: 1,
    };
  }

  saveTotalUsage(totals, userId);
};

// ============================================
// CRUD Operations
// ============================================

export const addUsageRecord = (record: UsageRecord, userId?: string): void => {
  const data = loadUsageData(userId);
  data.records.push(record);
  saveUsageData(data, userId);
  updateTotalUsage(record, userId);
  log.debug(`Recorded: model=${record.model}, cost=${record.cost}, tokens=${record.tokens.total}`);
};

export const getAllUsageRecords = (userId?: string): UsageRecord[] => {
  const data = loadUsageData(userId);
  return data.records;
};

export const getUsageRecordsBySession = (sessionId: string, userId?: string): UsageRecord[] => {
  const data = loadUsageData(userId);
  return data.records.filter((r) => r.sessionId === sessionId);
};

export const getUsageRecordsByModel = (model: string, userId?: string): UsageRecord[] => {
  const data = loadUsageData(userId);
  return data.records.filter((r) => r.model === model);
};

export const clearUsageRecords = (userId?: string): void => {
  saveUsageData({ records: [] }, userId);
  saveTotalUsage(defaultTotalUsage(), userId);
  log.info('All usage records cleared');
};
