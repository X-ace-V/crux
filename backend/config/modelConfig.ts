// config/modelConfig.ts
// Model-specific configurations to prevent empty responses from thinking models

export interface ModelOptions {
  thinkingBudget?: number;      // Gemini 2.5 models (token count)
  thinkingLevel?: string;       // Gemini 3 models ('low' | 'medium' | 'high')
  thinking?: {                  // Anthropic Claude models
    type: 'enabled' | 'disabled';
    budgetTokens?: number;
  };
  [key: string]: any;           // Allow other provider-specific options
}

export interface ModelConfig {
  options: ModelOptions;
  // SDK-level model metadata (for providers without built-in definitions)
  tool_call?: boolean;
  reasoning?: boolean;
  attachment?: boolean;
  temperature?: boolean;
  limit?: { context: number; output: number };
}

// Thinking/reasoning options removed — now controlled per-request via the
// `variant` field in session.prompt() (set by the frontend reasoning effort selector).
//
// Models NOT in the OpenCode SDK's built-in list MUST have an entry here,
// otherwise the SDK throws ProviderModelNotFoundError.
const MODEL_CONFIGS: Record<string, ModelConfig> = {
  // xAI Grok Build 0.1 — agentic coding model (May 2026), not yet in the SDK's
  // built-in list. 256K context, accepts text + image input. Listed for both the
  // native xAI provider and the OpenRouter passthrough.
  'grok-build-0.1': {
    options: {},
    tool_call: true,
    reasoning: true,
    attachment: true,
    temperature: true,
    limit: { context: 262144, output: 131072 },
  },
  'x-ai/grok-build-0.1': {
    options: {},
    tool_call: true,
    reasoning: true,
    attachment: true,
    temperature: true,
    limit: { context: 262144, output: 131072 },
  },
  // xAI Grok 4.20 multi-agent — parallel-agent variant (2M context). Effort maps to
  // agent count (low/med = 4, high/xhigh = 16). Listed native + OpenRouter.
  'grok-4.20-multi-agent': {
    options: {},
    tool_call: true,
    reasoning: true,
    attachment: true,
    temperature: true,
    limit: { context: 2097152, output: 65536 },
  },
  'x-ai/grok-4.20-multi-agent': {
    options: {},
    tool_call: true,
    reasoning: true,
    attachment: true,
    temperature: true,
    limit: { context: 2097152, output: 65536 },
  },
  // Moonshot Kimi K2 Thinking — dedicated reasoning model (256K context).
  'moonshotai/kimi-k2-thinking': {
    options: {},
    tool_call: true,
    reasoning: true,
    temperature: true,
    limit: { context: 262144, output: 32768 },
  },
  // Anthropic Fable 5 — flagship tier above Opus (most capable). 1M context,
  // 128K output. Brand-new, so not in the SDK's built-in list yet → needs an
  // entry. Adaptive-thinking only and rejects sampling params, so temperature
  // is disabled (same request surface as Opus 4.7/4.8).
  'claude-fable-5': {
    options: {},
    tool_call: true,
    reasoning: true,
    attachment: true,
    temperature: false,
    limit: { context: 1048576, output: 131072 },
  },
  'anthropic/claude-fable-5': {
    options: {},
    tool_call: true,
    reasoning: true,
    attachment: true,
    temperature: false,
    limit: { context: 1048576, output: 131072 },
  },
  // Anthropic Opus -fast — OpenRouter priority/throughput routing variants of the
  // base Opus models (same 1M-context capabilities), not in the SDK's built-in list.
  // Opus 4.7+ rejects non-default temperature, so temperature is disabled.
  'anthropic/claude-opus-4.8-fast': {
    options: {},
    tool_call: true,
    reasoning: true,
    attachment: true,
    temperature: false,
    limit: { context: 1048576, output: 65536 },
  },
  'anthropic/claude-opus-4.7-fast': {
    options: {},
    tool_call: true,
    reasoning: true,
    attachment: true,
    temperature: false,
    limit: { context: 1048576, output: 65536 },
  },
  // Qwen 3.7 / 3.6 family (Apr–May 2026). Mirrors the qwen3.5 entries below;
  // max tiers are 1M / text-focused, dense + flash/plus tiers are multimodal.
  'qwen/qwen3.7-max': {
    options: {},
    tool_call: true,
    reasoning: true,
    temperature: true,
    limit: { context: 1048576, output: 32768 },
  },
  'qwen/qwen3.6-max-preview': {
    options: {},
    tool_call: true,
    reasoning: true,
    temperature: true,
    limit: { context: 262144, output: 32768 },
  },
  'qwen/qwen3.6-plus': {
    options: {},
    tool_call: true,
    reasoning: true,
    temperature: true,
    limit: { context: 1048576, output: 32768 },
  },
  'qwen/qwen3.6-flash': {
    options: {},
    tool_call: true,
    reasoning: true,
    temperature: true,
    limit: { context: 1048576, output: 32768 },
  },
  'qwen/qwen3.6-27b': {
    options: {},
    tool_call: true,
    reasoning: true,
    temperature: true,
    limit: { context: 262144, output: 32768 },
  },
  'qwen/qwen3.6-35b-a3b': {
    options: {},
    tool_call: true,
    reasoning: true,
    temperature: true,
    limit: { context: 262144, output: 32768 },
  },
  'qwen/qwen3.5-9b': {
    options: {},
    tool_call: true,
    reasoning: true,
    temperature: true,
    limit: { context: 262144, output: 32768 },
  },
  'qwen/qwen3.5-27b': {
    options: {},
    tool_call: true,
    reasoning: true,
    temperature: true,
    limit: { context: 262144, output: 32768 },
  },
  'qwen/qwen3.5-35b-a3b': {
    options: {},
    tool_call: true,
    reasoning: true,
    temperature: true,
    limit: { context: 262144, output: 32768 },
  },
  'qwen/qwen3.5-122b-a10b': {
    options: {},
    tool_call: true,
    reasoning: true,
    temperature: true,
    limit: { context: 262144, output: 32768 },
  },
  'z-ai/glm-5v-turbo': {
    options: {},
    tool_call: true,
    reasoning: true,
    temperature: true,
    limit: { context: 202752, output: 131072 },
  },
};

export const PROVIDER_MODEL_MAP: Record<string, string[]> = {
  google: [
    'gemini-3.5-flash',
    'gemini-3.1-pro-preview', 'gemini-3-flash-preview', 'gemini-3.1-flash-lite',
    'gemini-2.5-pro', 'gemini-2.5-flash',
  ],
  anthropic: [
    'claude-fable-5',
    'claude-opus-4-8',
    'claude-opus-4-7',
    'claude-opus-4-6', 'claude-sonnet-4-6',
    'claude-opus-4-5', 'claude-sonnet-4-5', 'claude-haiku-4-5',
    'claude-opus-4-1',
    'claude-sonnet-4-0', 'claude-opus-4-0',
  ],
  openai: [
    'gpt-5.5', 'gpt-5.5-pro',
    'gpt-5.4', 'gpt-5.4-pro', 'gpt-5.4-mini', 'gpt-5.4-nano',
    'gpt-5.3-codex',
    'gpt-5', 'gpt-5-mini', 'gpt-5-nano',
  ],
  xai: [
    'grok-4.3', 'grok-build-0.1',
    'grok-4.20', 'grok-4.20-multi-agent',
    'grok-4', 'grok-3-mini',
  ],
  openrouter: [
    'openai/gpt-5.5-pro', 'openai/gpt-5.5',
    'openai/gpt-5.4-pro', 'openai/gpt-5.4', 'openai/gpt-5.4-mini', 'openai/gpt-5.4-nano',
    'openai/gpt-5.3-codex', 'openai/gpt-5.3-chat',
    'openai/gpt-5.2-chat',
    'openai/gpt-5', 'openai/gpt-5-mini', 'openai/gpt-5-nano',
    'google/gemini-3.5-flash',
    'google/gemini-3.1-flash-lite', 'google/gemini-3.1-pro-preview', 'google/gemini-3-flash-preview',
    'anthropic/claude-fable-5',
    'anthropic/claude-opus-4.8', 'anthropic/claude-opus-4.8-fast',
    'anthropic/claude-opus-4.7', 'anthropic/claude-opus-4.7-fast',
    'anthropic/claude-sonnet-4.6', 'anthropic/claude-opus-4.6', 'anthropic/claude-opus-4.5',
    'anthropic/claude-haiku-4.5', 'anthropic/claude-sonnet-4.5',
    'x-ai/grok-4.3', 'x-ai/grok-build-0.1', 'x-ai/grok-4.20', 'x-ai/grok-4.20-multi-agent', 'x-ai/grok-4',
    'deepseek/deepseek-v4-pro', 'deepseek/deepseek-v4-flash', 'deepseek/deepseek-v3.2',
    'z-ai/glm-5.1', 'z-ai/glm-5v-turbo', 'z-ai/glm-5-turbo', 'z-ai/glm-5', 'z-ai/glm-4.7',
    'moonshotai/kimi-k2.6', 'moonshotai/kimi-k2.5', 'moonshotai/kimi-k2-thinking',
    'qwen/qwen3.7-max', 'qwen/qwen3.6-max-preview', 'qwen/qwen3.6-plus', 'qwen/qwen3.6-flash',
    'qwen/qwen3.6-27b', 'qwen/qwen3.6-35b-a3b',
    'qwen/qwen3.5-9b', 'qwen/qwen3.5-35b-a3b', 'qwen/qwen3.5-27b',
    'qwen/qwen3.5-122b-a10b', 'qwen/qwen3.5-plus-02-15', 'qwen/qwen3.5-397b-a17b',
    'minimax/minimax-m3', 'minimax/minimax-m2.7', 'minimax/minimax-m2.5',
  ],
};

// Output lands under the `provider` key in OPENCODE_CONFIG_CONTENT — the SDK merges it with built-in definitions.
// Always includes every provider from PROVIDER_MODEL_MAP so the SDK recognizes them as allowed connectors.
export const buildProviderModelConfig = () => {
  const config: Record<string, { models: Record<string, any> }> = {};

  for (const [providerId, modelIds] of Object.entries(PROVIDER_MODEL_MAP)) {
    const models: Record<string, any> = {};
    for (const modelId of modelIds) {
      const configEntry = MODEL_CONFIGS[modelId];
      if (!configEntry) continue;
      const { options, ...sdkFields } = configEntry;
      models[modelId] = { ...sdkFields, options };
    }
    config[providerId] = { models };
  }

  return config;
};

export const getDefaultModelForProvider = (providerId: string): string | null => {
  const models = PROVIDER_MODEL_MAP[providerId];
  if (!models || models.length === 0) return null;
  return models[0];
};

// Returns undefined for both fields when no API keys are configured — callers must handle that.
export const getDynamicDefaults = (
  getConfiguredProviders: () => { id: string }[],
): { provider: string | undefined; model: string | undefined } => {
  const keys = getConfiguredProviders();
  if (keys.length === 0) return { provider: undefined, model: undefined };

  const provider = keys[0].id;
  const model = getDefaultModelForProvider(provider) ?? undefined;
  return { provider, model };
};
