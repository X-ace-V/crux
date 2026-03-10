// services/usage/usageDatabase.ts
// Standalone JSON file storage for usage analytics (like projectRegistry, custom MCPs)

import { USAGE_PATH, TOTAL_USAGE_PATH } from '../../config.js';
import { safeReadJSON, safeWriteJSON } from '../storage/storage.js';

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
// File I/O
// ============================================

const loadUsageData = (): UsageData => {
  return safeReadJSON<UsageData>(USAGE_PATH, { records: [] });
};

const saveUsageData = (data: UsageData): void => {
  safeWriteJSON(USAGE_PATH, data);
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

export const loadTotalUsage = (): TotalUsageData => {
  return safeReadJSON<TotalUsageData>(TOTAL_USAGE_PATH, defaultTotalUsage());
};

const saveTotalUsage = (data: TotalUsageData): void => {
  safeWriteJSON(TOTAL_USAGE_PATH, data);
};

const updateTotalUsage = (record: UsageRecord): void => {
  const totals = loadTotalUsage();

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

  saveTotalUsage(totals);
};

// ============================================
// CRUD Operations
// ============================================

export const addUsageRecord = (record: UsageRecord): void => {
  const data = loadUsageData();
  data.records.push(record);
  saveUsageData(data);
  updateTotalUsage(record);
  console.log(`[UsageDB] Recorded usage: model=${record.model}, cost=${record.cost}, tokens=${record.tokens.total}`);
};

export const getAllUsageRecords = (): UsageRecord[] => {
  const data = loadUsageData();
  return data.records;
};

export const getUsageRecordsBySession = (sessionId: string): UsageRecord[] => {
  const data = loadUsageData();
  return data.records.filter((r) => r.sessionId === sessionId);
};

export const getUsageRecordsByModel = (model: string): UsageRecord[] => {
  const data = loadUsageData();
  return data.records.filter((r) => r.model === model);
};

export const clearUsageRecords = (): void => {
  saveUsageData({ records: [] });
  saveTotalUsage(defaultTotalUsage());
  console.log('[UsageDB] All usage records cleared');
};
