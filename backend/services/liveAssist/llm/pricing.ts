// services/liveAssist/llm/pricing.ts
// Per-1M-token rates, used to compute a rough running cost meter shown in the UI.
// Numbers are in USD and reflect publicly-listed pricing as of early 2026.
// Update opportunistically — drift here only affects the cost label, not behavior.

const PRICES_PER_M_TOKENS: Record<string, { input: number; output: number }> = {
  // Google Gemini
  'gemini-2.5-flash-lite': { input: 0.10, output: 0.40 },
  'gemini-2.5-flash':      { input: 0.30, output: 2.50 },
  'gemini-2.5-pro':        { input: 1.25, output: 10.00 },

  // OpenAI
  'gpt-5-nano-2025-08-07': { input: 0.15, output: 0.60 },
  'gpt-5':                 { input: 5.00, output: 15.00 },

  // Anthropic
  'claude-haiku-4-5':   { input: 1.00, output: 5.00 },
  'claude-sonnet-4-5':  { input: 3.00, output: 15.00 },

  // xAI Grok
  'grok-4-fast-non-reasoning': { input: 0.20, output: 0.50 },
  'grok-4-fast-reasoning':     { input: 0.20, output: 0.50 },
  'grok-4':                    { input: 3.00, output: 15.00 },

  // OpenRouter (passthrough + ~5.5% margin baked in for safety)
  'openai/gpt-5-nano-2025-08-07':    { input: 0.16, output: 0.63 },
  'openai/gpt-5':                    { input: 5.30, output: 15.90 },
  'google/gemini-2.5-flash-lite':    { input: 0.11, output: 0.42 },
  'google/gemini-2.5-flash':         { input: 0.32, output: 2.65 },
  'anthropic/claude-haiku-4.5':      { input: 1.06, output: 5.30 },
  'anthropic/claude-sonnet-4.5':     { input: 3.18, output: 15.90 },
  'x-ai/grok-4-fast':                { input: 0.21, output: 0.53 },
};

const FALLBACK_PRICE = { input: 1.0, output: 5.0 }; // pessimistic — over-estimate is the safer wrong direction

export const estimateHintCostUsd = (
  modelId: string,
  inputTokens: number,
  outputTokens: number,
): number => {
  const rates = PRICES_PER_M_TOKENS[modelId] ?? FALLBACK_PRICE;
  const inUsd = (inputTokens / 1_000_000) * rates.input;
  const outUsd = (outputTokens / 1_000_000) * rates.output;
  return inUsd + outUsd;
};
