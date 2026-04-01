// services/usage/usageDatabase.ts

import { getUserPaths } from '../../config.js';
import { safeReadJSON, safeWriteJSON } from '../storage/storage.js';
import { createLogger } from '../../utils/logger.js';

const log = createLogger('USAGE');

// ── Types ──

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

// ── Helpers ──

const createEmptyUsageData = (): UsageData => ({ records: [] });

const getUsagePath = (username?: string): string => {
  if (!username) throw new Error('[UsageDB] username is required for per-user storage');
  return getUserPaths(username).usagePath;
};

const getTotalUsagePath = (username?: string): string => {
  if (!username) throw new Error('[UsageDB] username is required for per-user storage');
  return getUserPaths(username).totalUsagePath;
};

const loadUsageData = (username?: string): UsageData => {
  return safeReadJSON<UsageData>(getUsagePath(username), createEmptyUsageData());
};

const saveUsageData = (usageData: UsageData, username?: string): void => {
  safeWriteJSON(getUsagePath(username), usageData);
};

const createEmptyTotalUsage = (): TotalUsageData => ({
  totalCost: 0,
  totalTokens: 0,
  inputTokens: 0,
  outputTokens: 0,
  reasoningTokens: 0,
  requestCount: 0,
  byModel: {},
});

const updateModelTotals = (totals: TotalUsageData, usageRecord: UsageRecord): void => {
  const existingModelTotals = totals.byModel[usageRecord.model];

  if (existingModelTotals) {
    existingModelTotals.totalCost += usageRecord.cost;
    existingModelTotals.totalTokens += usageRecord.tokens.total;
    existingModelTotals.inputTokens += usageRecord.tokens.input;
    existingModelTotals.outputTokens += usageRecord.tokens.output;
    existingModelTotals.reasoningTokens += usageRecord.tokens.reasoning;
    existingModelTotals.cacheReadTokens += usageRecord.tokens.cache.read;
    existingModelTotals.cacheWriteTokens += usageRecord.tokens.cache.write;
    existingModelTotals.requestCount += 1;
    return;
  }

  totals.byModel[usageRecord.model] = {
    provider: usageRecord.provider,
    totalCost: usageRecord.cost,
    totalTokens: usageRecord.tokens.total,
    inputTokens: usageRecord.tokens.input,
    outputTokens: usageRecord.tokens.output,
    reasoningTokens: usageRecord.tokens.reasoning,
    cacheReadTokens: usageRecord.tokens.cache.read,
    cacheWriteTokens: usageRecord.tokens.cache.write,
    requestCount: 1,
  };
};

export const loadTotalUsage = (username?: string): TotalUsageData => {
  return safeReadJSON<TotalUsageData>(getTotalUsagePath(username), createEmptyTotalUsage());
};

const saveTotalUsage = (totalUsageData: TotalUsageData, username?: string): void => {
  safeWriteJSON(getTotalUsagePath(username), totalUsageData);
};

const updateTotalUsage = (usageRecord: UsageRecord, username?: string): void => {
  const totalUsage = loadTotalUsage(username);

  totalUsage.totalCost += usageRecord.cost;
  totalUsage.totalTokens += usageRecord.tokens.total;
  totalUsage.inputTokens += usageRecord.tokens.input;
  totalUsage.outputTokens += usageRecord.tokens.output;
  totalUsage.reasoningTokens += usageRecord.tokens.reasoning;
  totalUsage.requestCount += 1;

  updateModelTotals(totalUsage, usageRecord);

  saveTotalUsage(totalUsage, username);
};

// ── Public API ──

export const addUsageRecord = (usageRecord: UsageRecord, username?: string): void => {
  const usageData = loadUsageData(username);
  usageData.records.push(usageRecord);
  saveUsageData(usageData, username);
  updateTotalUsage(usageRecord, username);
  log.debug(`Recorded: model=${usageRecord.model}, cost=${usageRecord.cost}, tokens=${usageRecord.tokens.total}`);
};

export const getAllUsageRecords = (username?: string): UsageRecord[] => {
  return loadUsageData(username).records;
};

export const getUsageRecordsBySession = (sessionId: string, username?: string): UsageRecord[] => {
  return loadUsageData(username).records.filter((usageRecord) => usageRecord.sessionId === sessionId);
};

export const getUsageRecordsByModel = (model: string, username?: string): UsageRecord[] => {
  return loadUsageData(username).records.filter((usageRecord) => usageRecord.model === model);
};

export const clearUsageRecords = (username?: string): void => {
  saveUsageData(createEmptyUsageData(), username);
  saveTotalUsage(createEmptyTotalUsage(), username);
  log.info('All usage records cleared');
};
