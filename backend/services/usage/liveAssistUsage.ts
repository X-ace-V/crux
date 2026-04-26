// services/usage/liveAssistUsage.ts
// Lifetime usage totals for Live Assist hints, kept in a separate per-user
// JSON file so they don't blend into the regular agent's usage analytics.
//
// Shape mirrors TotalUsageData from types/usage.ts so the existing usage
// chart components can render this data unchanged. Live Assist never emits
// reasoning or cache tokens and has no input sub-breakdown — those fields
// stay at zero by construction.

import { getUserPaths } from '../../config.js';
import { safeReadJSON, safeWriteJSON } from '../storage/storage.js';
import { createLogger } from '../../utils/logger.js';
import {
  createEmptyCostBreakdown,
  createEmptyInputBreakdown,
  type ModelTotalUsage,
  type TotalUsageData,
} from '../../types/usage.js';

const log = createLogger('LIVE-ASSIST-USAGE');

const getLiveAssistTotalUsagePath = (username?: string): string => {
  if (!username) throw new Error('[LiveAssistUsage] username is required for per-user storage');
  return getUserPaths(username).liveAssistTotalUsagePath;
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
  costBreakdown: createEmptyCostBreakdown(),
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
  costBreakdown: createEmptyCostBreakdown(),
});

const ensureShape = (totals: TotalUsageData): TotalUsageData => {
  if (!totals.inputBreakdown) totals.inputBreakdown = createEmptyInputBreakdown();
  if (!totals.costBreakdown) totals.costBreakdown = createEmptyCostBreakdown();
  if (!totals.byModel) totals.byModel = {};
  for (const model of Object.values(totals.byModel)) {
    if (!model.inputBreakdown) model.inputBreakdown = createEmptyInputBreakdown();
    if (!model.costBreakdown) model.costBreakdown = createEmptyCostBreakdown();
  }
  return totals;
};

export const loadLiveAssistTotalUsage = (username?: string): TotalUsageData => {
  return ensureShape(
    safeReadJSON<TotalUsageData>(getLiveAssistTotalUsagePath(username), createEmptyTotalUsage()),
  );
};

const saveLiveAssistTotalUsage = (totals: TotalUsageData, username?: string): void => {
  safeWriteJSON(getLiveAssistTotalUsagePath(username), totals);
};

export interface LiveAssistHintUsage {
  modelId: string;
  providerId: string;
  costUsd: number;
  inputTokens: number;
  outputTokens: number;
}

export const recordLiveAssistHint = (
  hint: LiveAssistHintUsage,
  username?: string,
): void => {
  const totals = loadLiveAssistTotalUsage(username);
  const totalTokens = hint.inputTokens + hint.outputTokens;

  totals.totalCost += hint.costUsd;
  totals.totalTokens += totalTokens;
  totals.inputTokens += hint.inputTokens;
  totals.outputTokens += hint.outputTokens;
  totals.requestCount += 1;
  totals.costBreakdown.input += hint.costUsd * (hint.inputTokens / Math.max(1, totalTokens));
  totals.costBreakdown.output += hint.costUsd * (hint.outputTokens / Math.max(1, totalTokens));

  let modelTotals = totals.byModel[hint.modelId];
  if (!modelTotals) {
    modelTotals = createEmptyModelTotals(hint.providerId);
    totals.byModel[hint.modelId] = modelTotals;
  }
  modelTotals.totalCost += hint.costUsd;
  modelTotals.totalTokens += totalTokens;
  modelTotals.inputTokens += hint.inputTokens;
  modelTotals.outputTokens += hint.outputTokens;
  modelTotals.requestCount += 1;
  modelTotals.costBreakdown.input += hint.costUsd * (hint.inputTokens / Math.max(1, totalTokens));
  modelTotals.costBreakdown.output += hint.costUsd * (hint.outputTokens / Math.max(1, totalTokens));

  saveLiveAssistTotalUsage(totals, username);
  log.debug(`Recorded: model=${hint.modelId}, cost=${hint.costUsd.toFixed(5)}, tokens=${totalTokens}`);
};

export const clearLiveAssistUsageRecords = (username?: string): void => {
  saveLiveAssistTotalUsage(createEmptyTotalUsage(), username);
  log.info('Live Assist usage cleared');
};
