// services/liveAssist/llm/pricing.ts
// Per-1M-token rates, used to compute a rough running cost meter shown in the UI.
// Numbers are in USD and reflect publicly-listed pricing as of early 2026.
// Update opportunistically — drift here only affects the cost label, not behavior.

const PRICES_PER_M_TOKENS: Record<string, { input: number; output: number }> = {
  // Google Gemini
  'gemini-2.5-flash-lite': { input: 0.10, output: 0.40 },
  'gemini-2.5-flash':      { input: 0.30, output: 2.50 },
  'gemini-2.5-pro':        { input: 1.25, output: 10.00 },
  'gemini-3.5-flash':      { input: 1.50, output: 9.00 },
  'gemini-3.1-flash-lite': { input: 0.10, output: 0.40 },
  'gemini-3-flash-preview': { input: 0.50, output: 3.00 },

  // OpenAI
  'gpt-5.6-sol':           { input: 5.00, output: 30.00 },
  'gpt-5.6-terra':         { input: 2.50, output: 15.00 },
  'gpt-5.6-luna':          { input: 1.00, output: 6.00 },
  'gpt-5-nano-2025-08-07': { input: 0.15, output: 0.60 },
  'gpt-5-nano':            { input: 0.15, output: 0.60 },
  'gpt-5-mini':            { input: 0.40, output: 1.60 },
  'gpt-5':                 { input: 5.00, output: 15.00 },
  'gpt-5.3-codex':         { input: 5.00, output: 15.00 },
  'gpt-5.4-nano':          { input: 0.15, output: 0.60 },
  'gpt-5.4-mini':          { input: 0.40, output: 1.60 },
  'gpt-5.4':               { input: 5.00, output: 15.00 },
  'gpt-5.4-pro':           { input: 12.50, output: 50.00 },
  'gpt-5.5':               { input: 6.25, output: 18.75 },
  'gpt-5.5-pro':           { input: 18.75, output: 56.25 },

  // Anthropic
  'claude-haiku-4-5':   { input: 1.00, output: 5.00 },
  'claude-fable-5':     { input: 25.00, output: 125.00 },
  'claude-sonnet-5':    { input: 3.00, output: 15.00 },
  'claude-sonnet-4-5':  { input: 3.00, output: 15.00 },
  'claude-opus-4-7':    { input: 5.00, output: 25.00 },
  'claude-opus-4-8':    { input: 5.00, output: 25.00 },

  // xAI Grok
  'grok-4':                    { input: 3.00, output: 15.00 },
  'grok-4.5':                  { input: 2.00, output: 6.00 },
  'grok-4.3':                  { input: 1.25, output: 2.50 },
  'grok-build-0.1':            { input: 1.00, output: 2.00 },

  // OpenRouter (passthrough + ~5.5% margin baked in for safety)
  // GPT-5.6 -pro slugs are the same model + reasoning.mode=pro, so same per-token rate.
  'openai/gpt-5.6-sol':              { input: 5.30, output: 31.80 },
  'openai/gpt-5.6-sol-pro':          { input: 5.30, output: 31.80 },
  'openai/gpt-5.6-terra':            { input: 2.65, output: 15.90 },
  'openai/gpt-5.6-terra-pro':        { input: 2.65, output: 15.90 },
  'openai/gpt-5.6-luna':             { input: 1.06, output: 6.36 },
  'openai/gpt-5.6-luna-pro':         { input: 1.06, output: 6.36 },
  'openai/gpt-5-nano-2025-08-07':    { input: 0.16, output: 0.63 },
  'openai/gpt-5-nano':               { input: 0.16, output: 0.63 },
  'openai/gpt-5-mini':               { input: 0.42, output: 1.69 },
  'openai/gpt-5':                    { input: 5.30, output: 15.90 },
  'openai/gpt-5.3-codex':            { input: 5.30, output: 15.90 },
  'openai/gpt-5.4-nano':             { input: 0.16, output: 0.63 },
  'openai/gpt-5.4-mini':             { input: 0.42, output: 1.69 },
  'openai/gpt-5.4':                  { input: 5.30, output: 15.90 },
  'openai/gpt-5.4-pro':              { input: 13.20, output: 52.80 },
  'openai/gpt-5.5':                  { input: 6.60, output: 19.80 },
  'openai/gpt-5.5-pro':              { input: 19.80, output: 59.40 },
  'google/gemini-2.5-flash-lite':    { input: 0.11, output: 0.42 },
  'google/gemini-2.5-flash':         { input: 0.32, output: 2.65 },
  'google/gemini-3.5-flash':         { input: 1.59, output: 9.54 },
  'google/gemini-3.1-flash-lite':    { input: 0.11, output: 0.42 },
  'google/gemini-3-flash-preview':   { input: 0.53, output: 3.18 },
  'anthropic/claude-haiku-4.5':      { input: 1.06, output: 5.30 },
  'anthropic/claude-fable-5':        { input: 26.50, output: 132.50 },
  'anthropic/claude-sonnet-5':       { input: 3.18, output: 15.90 },
  'anthropic/claude-sonnet-4.5':     { input: 3.18, output: 15.90 },
  'anthropic/claude-opus-4.7':       { input: 5.30, output: 26.50 },
  'anthropic/claude-opus-4.8':       { input: 5.30, output: 26.50 },
  'anthropic/claude-opus-4.8-fast':  { input: 10.00, output: 50.00 },
  'anthropic/claude-opus-4.7-fast':  { input: 30.00, output: 150.00 },
  'moonshotai/kimi-k2.7-code':       { input: 0.75, output: 3.50 },
  'moonshotai/kimi-k2.6':            { input: 0.79, output: 4.92 },
  // MiniMax M3 regular list ($0.60/$2.40) + margin; OpenRouter is running a 50%-off
  // promo ($0.30/$1.20) as of mid-2026 — using full price keeps the meter safe when it ends.
  'minimax/minimax-m3':              { input: 0.63, output: 2.53 },
  'x-ai/grok-4.5':                   { input: 2.11, output: 6.34 },
  'x-ai/grok-4.3':                   { input: 1.32, output: 2.64 },
  'x-ai/grok-build-0.1':             { input: 1.06, output: 2.11 },
  'deepseek/deepseek-v4-pro':        { input: 0.46, output: 0.92 },
  'deepseek/deepseek-v4-flash':      { input: 0.15, output: 0.30 },
  'deepseek/deepseek-v3.2':          { input: 0.30, output: 0.45 },
};

const FALLBACK_PRICE = { input: 1.0, output: 5.0 }; // pessimistic - over-estimate is the safer wrong direction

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
