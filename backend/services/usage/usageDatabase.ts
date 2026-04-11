// services/usage/usageDatabase.ts
//
// Storage is now totals-only. Per-session raw usage records used to be
// written to usagePath but that file is no longer touched — any existing
// usage.json on disk is left orphaned for backwards inspection.

import { getUserPaths } from '../../config.js';
import { safeReadJSON, safeWriteJSON } from '../storage/storage.js';
import { createLogger } from '../../utils/logger.js';

const log = createLogger('USAGE');

import {
  createEmptyInputBreakdown,
  type InputBreakdown,
  type TokenBreakdown,
  type UsageRecord,
  type ModelTotalUsage,
  type TotalUsageData,
} from '../../types/usage.js';

export type { TokenBreakdown, UsageRecord, ModelTotalUsage, TotalUsageData };

const getTotalUsagePath = (username?: string): string => {
  if (!username) throw new Error('[UsageDB] username is required for per-user storage');
  return getUserPaths(username).totalUsagePath;
};

const createEmptyTotalUsage = (): TotalUsageData => ({
  totalCost: 0,
  totalTokens: 0,
  inputTokens: 0,
  outputTokens: 0,
  reasoningTokens: 0,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
  requestCount: 0,
  inputBreakdown: createEmptyInputBreakdown(),
  byModel: {},
});

const createEmptyModelTotals = (provider: string): ModelTotalUsage => ({
  provider,
  totalCost: 0,
  totalTokens: 0,
  inputTokens: 0,
  outputTokens: 0,
  reasoningTokens: 0,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
  requestCount: 0,
  inputBreakdown: createEmptyInputBreakdown(),
});

const addInputBreakdown = (target: InputBreakdown, source?: InputBreakdown): void => {
  if (!source) return;
  target.systemPrompt += source.systemPrompt || 0;
  target.conversationHistory += source.conversationHistory || 0;
  target.userMessage += source.userMessage || 0;
  target.images += source.images || 0;
  target.agentInstructions += source.agentInstructions || 0;
  target.tools += source.tools || 0;
  target.sdkOverhead += source.sdkOverhead || 0;
};

// Ensures totals loaded from an older totals.json file have the new shape.
const ensureShape = (totals: TotalUsageData): TotalUsageData => {
  if (!totals.inputBreakdown) totals.inputBreakdown = createEmptyInputBreakdown();
  if (totals.cacheReadTokens == null) totals.cacheReadTokens = 0;
  if (totals.cacheWriteTokens == null) totals.cacheWriteTokens = 0;
  if (!totals.byModel) totals.byModel = {};
  for (const model of Object.values(totals.byModel)) {
    if (!model.inputBreakdown) model.inputBreakdown = createEmptyInputBreakdown();
  }
  return totals;
};

export const loadTotalUsage = (username?: string): TotalUsageData => {
  return ensureShape(safeReadJSON<TotalUsageData>(getTotalUsagePath(username), createEmptyTotalUsage()));
};

const saveTotalUsage = (totalUsageData: TotalUsageData, username?: string): void => {
  safeWriteJSON(getTotalUsagePath(username), totalUsageData);
};

const updateModelTotals = (totals: TotalUsageData, usageRecord: UsageRecord): void => {
  let modelTotals = totals.byModel[usageRecord.model];
  if (!modelTotals) {
    modelTotals = createEmptyModelTotals(usageRecord.provider);
    totals.byModel[usageRecord.model] = modelTotals;
  }

  modelTotals.totalCost += usageRecord.cost;
  modelTotals.totalTokens += usageRecord.tokens.total;
  modelTotals.inputTokens += usageRecord.tokens.input;
  modelTotals.outputTokens += usageRecord.tokens.output;
  modelTotals.reasoningTokens += usageRecord.tokens.reasoning;
  modelTotals.cacheReadTokens += usageRecord.tokens.cache.read;
  modelTotals.cacheWriteTokens += usageRecord.tokens.cache.write;
  modelTotals.requestCount += 1;
  addInputBreakdown(modelTotals.inputBreakdown, usageRecord.tokens.inputBreakdown);
};

const updateTotalUsage = (usageRecord: UsageRecord, username?: string): void => {
  const totalUsage = loadTotalUsage(username);

  totalUsage.totalCost += usageRecord.cost;
  totalUsage.totalTokens += usageRecord.tokens.total;
  totalUsage.inputTokens += usageRecord.tokens.input;
  totalUsage.outputTokens += usageRecord.tokens.output;
  totalUsage.reasoningTokens += usageRecord.tokens.reasoning;
  totalUsage.cacheReadTokens += usageRecord.tokens.cache.read;
  totalUsage.cacheWriteTokens += usageRecord.tokens.cache.write;
  totalUsage.requestCount += 1;
  addInputBreakdown(totalUsage.inputBreakdown, usageRecord.tokens.inputBreakdown);

  updateModelTotals(totalUsage, usageRecord);

  saveTotalUsage(totalUsage, username);
};

// ── Public API ──

export const addUsageRecord = (usageRecord: UsageRecord, username?: string): void => {
  updateTotalUsage(usageRecord, username);
  log.debug(`Recorded: model=${usageRecord.model}, cost=${usageRecord.cost}, tokens=${usageRecord.tokens.total}`);
};

export const clearUsageRecords = (username?: string): void => {
  saveTotalUsage(createEmptyTotalUsage(), username);
  log.info('All usage records cleared');
};
