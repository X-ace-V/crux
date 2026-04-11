// types/usage.ts
// Shared type definitions for usage tracking (cost, token counts, summaries)

// ── Usage Record Types ──

// Estimated sub-distribution of input tokens. Values are scaled client-side so
// that the measured parts sum to the provider's actual input count (with any
// unattributed remainder landing in `sdkOverhead`).
export interface InputBreakdown {
  systemPrompt: number;
  conversationHistory: number;
  userMessage: number;
  images: number;
  agentInstructions: number;
  tools: number;
  sdkOverhead: number;
}

export interface TokenBreakdown {
  total: number;
  input: number;
  output: number;
  reasoning: number;
  cache: { read: number; write: number };
  inputBreakdown?: InputBreakdown;
}

// Dollar amounts attributed to each token category for a single request.
// Computed at record time from the SDK's per-model pricing table, then
// scaled so the parts sum to the provider-reported total `cost`.
export interface CostBreakdown {
  input: number;
  output: number;
  reasoning: number;
  cacheRead: number;
  cacheWrite: number;
}

export interface UsageRecord {
  id: string;
  sessionId: string;
  messageId: string;
  model: string;
  provider: string;
  cost: number;
  costBreakdown: CostBreakdown;
  tokens: TokenBreakdown;
  timestamp: string;
}

// ── Aggregated Usage Types ──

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
  inputBreakdown: InputBreakdown;
  costBreakdown: CostBreakdown;
}

export interface TotalUsageData {
  totalCost: number;
  totalTokens: number;
  inputTokens: number;
  outputTokens: number;
  reasoningTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  requestCount: number;
  inputBreakdown: InputBreakdown;
  costBreakdown: CostBreakdown;
  byModel: Record<string, ModelTotalUsage>;
}

export const createEmptyInputBreakdown = (): InputBreakdown => ({
  systemPrompt: 0,
  conversationHistory: 0,
  userMessage: 0,
  images: 0,
  agentInstructions: 0,
  tools: 0,
  sdkOverhead: 0,
});

export const createEmptyCostBreakdown = (): CostBreakdown => ({
  input: 0,
  output: 0,
  reasoning: 0,
  cacheRead: 0,
  cacheWrite: 0,
});
