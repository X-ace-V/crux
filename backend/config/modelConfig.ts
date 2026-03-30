// config/modelConfig.ts
// Model-specific configurations to prevent empty responses from thinking models
// Extend this file as you add more models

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

// Model configurations map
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

  // --- OpenAI ---
  'gpt-5.3-codex': { options: {} },
  'gpt-5.2': { options: {} },
  'gpt-5.2-pro': { options: {} },
  'gpt-5.2-codex': { options: {} },
  'gpt-5.1': { options: {} },
  'gpt-5.1-codex': { options: {} },
  'gpt-5.1-codex-max': { options: {} },
  'gpt-5.1-codex-mini': { options: {} },
  'gpt-5': { options: {} },
  'gpt-5-codex': { options: {} },
  'gpt-5-pro': { options: {} },

  // --- Grok ---
  'grok-4': { options: {} },
  'grok-code-fast-1': { options: {} },
  'grok-4-fast': { options: {} },
  'grok-4.1-fast': { options: {} },

  // --- Groq (model IDs must match OpenCode SDK's built-in registry) ---
  'meta-llama/llama-4-maverick-17b-128e-instruct': { options: {} },
  'meta-llama/llama-4-scout-17b-16e-instruct': { options: {} },
  'llama-3.3-70b-versatile': { options: {} },
  'llama-3.1-8b-instant': { options: {} },
  'deepseek-r1-distill-llama-70b': { options: {} },
  'gemma2-9b-it': { options: {} },
  'qwen-qwq-32b': { options: {} },

  // --- OpenRouter (model IDs use provider/model-name format) ---
  'openai/gpt-5.4-pro': { options: {} },
  'openai/gpt-5.4': { options: {} },
  'openai/gpt-5.3-chat': { options: {} },
  'openai/gpt-5.3-codex': { options: {} },
  'openai/gpt-5.2-codex': { options: {} },
  'openai/gpt-5.2-chat': { options: {} },
  'openai/gpt-5.2-pro': { options: {} },
  'openai/gpt-5.2': { options: {} },
  'openai/gpt-5.1-codex-max': { options: {} },
  'openai/gpt-5.1-chat': { options: {} },
  'openai/gpt-5.1': { options: {} },
  'openai/gpt-5-chat': { options: {} },
  'openai/gpt-5': { options: {} },
  'openai/gpt-oss-120b': { options: {} },
  'openai/gpt-oss-20b': { options: {} },
  'google/gemini-3.1-flash-lite-preview': { options: {} },
  'google/gemini-3.1-pro-preview': { options: {} },
  'google/gemini-3-flash-preview': { options: {} },
  'anthropic/claude-sonnet-4.6': { options: {} },
  'anthropic/claude-opus-4.6': { options: {} },
  'anthropic/claude-opus-4.5': { options: {} },
  'anthropic/claude-haiku-4.5': { options: {} },
  'anthropic/claude-sonnet-4.5': { options: {} },
  'x-ai/grok-4.1-fast': { options: {} },
  'x-ai/grok-4-fast': { options: {} },
  'x-ai/grok-code-fast-1': { options: {} },
  'x-ai/grok-4': { options: {} },
  'deepseek/deepseek-v3.2': { options: {} },
  'z-ai/glm-5-turbo': { options: {} },
  'z-ai/glm-5': { options: {} },
  'z-ai/glm-4.7': { options: {} },
  'moonshotai/kimi-k2.5': { options: {} },
  'qwen/qwen3.5-9b': { options: {} },
  'qwen/qwen3.5-35b-a3b': { options: {} },
  'qwen/qwen3.5-27b': { options: {} },
  'qwen/qwen3.5-122b-a10b': { options: {} },
  'qwen/qwen3.5-plus-02-15': { options: {} },
  'qwen/qwen3.5-397b-a17b': { options: {} },
  'minimax/minimax-m2.7': { options: {} },
  'minimax/minimax-m2.5': { options: {} },
};

// Provider → model ID list mapping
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

/**
 * Build provider configuration with model options
 * This gets merged into the OpenCode config
 */
export const buildProviderModelConfig = () => {
  const config: Record<string, { models: Record<string, any> }> = {};

  for (const [providerId, modelIds] of Object.entries(PROVIDER_MODEL_MAP)) {
    const models: Record<string, any> = {};
    for (const modelId of modelIds) {
      const mc = MODEL_CONFIGS[modelId];
      if (!mc) continue;
      // Only include models that have non-empty options (e.g. thinkingBudget).
      // Models with empty options should use the SDK's built-in definitions
      // to avoid overwriting tool_call, limit, and other metadata.
      const hasOptions = Object.keys(mc.options).length > 0;
      if (!hasOptions) continue;
      const { options, ...sdkFields } = mc;
      models[modelId] = { ...sdkFields, options };
    }
    // Only include providers that have at least one model with custom options
    if (Object.keys(models).length > 0) {
      config[providerId] = { models };
    }
  }

  return config;
};

/**
 * Get the default (last/cheapest) model for a provider
 */
export const getDefaultModelForProvider = (providerId: string): string | null => {
  const models = PROVIDER_MODEL_MAP[providerId];
  if (!models || models.length === 0) return null;
  return models[0];
};

/**
 * Resolve default provider + model from the user's configured API keys.
 * Returns undefined values if no keys are configured — callers must handle that.
 */
export const getDynamicDefaults = (
  getConfiguredProviders: () => { id: string }[],
): { provider: string | undefined; model: string | undefined } => {
  const keys = getConfiguredProviders();
  if (keys.length === 0) return { provider: undefined, model: undefined };

  const provider = keys[0].id;
  const model = getDefaultModelForProvider(provider) ?? undefined;
  return { provider, model };
};
