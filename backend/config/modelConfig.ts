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

// Only models that need custom options to override SDK defaults.
// Models not listed here use the SDK's built-in definitions unchanged.
const MODEL_CONFIGS: Record<string, ModelConfig> = {
  // --- Google Gemini ---
  'gemini-2.5-flash': { options: { thinkingBudget: 0 } },
  'gemini-2.5-pro': { options: { thinkingBudget: 16384 } },
  'gemini-3-flash-preview': { options: { thinkingLevel: 'medium' } },
  'gemini-3-pro-preview': { options: { thinkingLevel: 'medium' } },
  'gemini-3.1-pro-preview': { options: { thinkingLevel: 'medium' } },

  // --- Anthropic Claude ---
  'claude-opus-4-6': { options: { thinking: { type: 'enabled', budgetTokens: 32000 } } },
  'claude-sonnet-4-6': { options: { thinking: { type: 'enabled', budgetTokens: 16000 } } },
  'claude-opus-4.5': { options: { thinking: { type: 'enabled', budgetTokens: 32000 } } },
  'claude-sonnet-4-5': { options: { thinking: { type: 'enabled', budgetTokens: 16000 } } },
  'claude-haiku-4-5': { options: { thinking: { type: 'enabled', budgetTokens: 8000 } } },
  'claude-opus-4-1': { options: { thinking: { type: 'enabled', budgetTokens: 32000 } } },
  'claude-opus-4': { options: { thinking: { type: 'enabled', budgetTokens: 32000 } } },
  'claude-sonnet-4': { options: { thinking: { type: 'enabled', budgetTokens: 16000 } } },
};

export const PROVIDER_MODEL_MAP: Record<string, string[]> = {
  google: [
    'gemini-3.1-pro-preview', 'gemini-3-pro-preview', 'gemini-3-flash-preview',
    'gemini-2.5-pro', 'gemini-2.5-flash',
  ],
  anthropic: [
    'claude-opus-4-6', 'claude-sonnet-4-6', 'claude-opus-4.5',
    'claude-sonnet-4-5', 'claude-haiku-4-5', 'claude-opus-4-1',
    'claude-opus-4', 'claude-sonnet-4',
  ],
  openai: [
    'gpt-5.3-codex', 'gpt-5.2', 'gpt-5.2-pro', 'gpt-5.2-codex',
    'gpt-5.1', 'gpt-5.1-codex', 'gpt-5.1-codex-max', 'gpt-5.1-codex-mini',
    'gpt-5', 'gpt-5-codex', 'gpt-5-pro',
  ],
  grok: ['grok-4', 'grok-code-fast-1', 'grok-4-fast', 'grok-4.1-fast'],
  groq: [
    'meta-llama/llama-4-maverick-17b-128e-instruct',
    'meta-llama/llama-4-scout-17b-16e-instruct',
    'llama-3.3-70b-versatile', 'llama-3.1-8b-instant',
    'deepseek-r1-distill-llama-70b', 'gemma2-9b-it',
    'qwen-qwq-32b', 'openai/gpt-oss-120b', 'openai/gpt-oss-20b',
  ],
  openrouter: [
    'openai/gpt-5.4-pro', 'openai/gpt-5.4', 'openai/gpt-5.3-chat', 'openai/gpt-5.3-codex',
    'openai/gpt-5.2-codex', 'openai/gpt-5.2-chat', 'openai/gpt-5.2-pro', 'openai/gpt-5.2',
    'openai/gpt-5.1-codex-max', 'openai/gpt-5.1-chat', 'openai/gpt-5.1',
    'openai/gpt-5-chat', 'openai/gpt-5', 'openai/gpt-oss-120b', 'openai/gpt-oss-20b',
    'google/gemini-3.1-flash-lite-preview', 'google/gemini-3.1-pro-preview', 'google/gemini-3-flash-preview',
    'anthropic/claude-sonnet-4.6', 'anthropic/claude-opus-4.6', 'anthropic/claude-opus-4.5',
    'anthropic/claude-haiku-4.5', 'anthropic/claude-sonnet-4.5',
    'x-ai/grok-4.1-fast', 'x-ai/grok-4-fast', 'x-ai/grok-code-fast-1', 'x-ai/grok-4',
    'deepseek/deepseek-v3.2',
    'z-ai/glm-5-turbo', 'z-ai/glm-5', 'z-ai/glm-4.7',
    'moonshotai/kimi-k2.5',
    'qwen/qwen3.5-9b', 'qwen/qwen3.5-35b-a3b', 'qwen/qwen3.5-27b',
    'qwen/qwen3.5-122b-a10b', 'qwen/qwen3.5-plus-02-15', 'qwen/qwen3.5-397b-a17b',
    'minimax/minimax-m2.7', 'minimax/minimax-m2.5',
  ],
};

// Output lands under the `provider` key in OPENCODE_CONFIG_CONTENT — the SDK merges it with built-in definitions.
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
    if (Object.keys(models).length > 0) {
      config[providerId] = { models };
    }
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
