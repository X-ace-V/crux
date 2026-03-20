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

  // --- DeepSeek ---
  'deepseek-chat': { options: {} },
  'deepseek-reasoner': { options: {} },

  // --- Moonshot ---
  'kimi-k2.5': { options: {} },
  'kimi-k2-thinking': { options: {} },

  // --- Z.AI ---
  'glm-5': { options: {} },
  'glm-4.7-flash': { options: {} },
  'glm-4.7': { options: {} },
  'glm-4.6': { options: {} },

  // --- Minimax ---
  'minimax-m2.5': { options: {} },
  'minimax-m2.1': { options: {} },
  'minimax-m2': { options: {} },

  // --- Grok ---
  'grok-4': { options: {} },
  'grok-code-fast-1': { options: {} },
  'grok-4-fast': { options: {} },
  'grok-4.1-fast': { options: {} },

  // --- Qwen ---
  'qwen3.5-397b-a17b': { options: {} },
  'qwen3-max-thinking': { options: {} },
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
  deepseek: ['deepseek-chat', 'deepseek-reasoner'],
  moonshot: ['kimi-k2.5', 'kimi-k2-thinking'],
  zai: ['glm-5', 'glm-4.7-flash', 'glm-4.7', 'glm-4.6'],
  minimax: ['minimax-m2.5', 'minimax-m2.1', 'minimax-m2'],
  grok: ['grok-4', 'grok-code-fast-1', 'grok-4-fast', 'grok-4.1-fast'],
  qwen: ['qwen3.5-397b-a17b', 'qwen3-max-thinking'],
};

/**
 * Build provider configuration with model options
 * This gets merged into the OpenCode config
 */
export const buildProviderModelConfig = () => {
  const config: Record<string, { models: Record<string, ModelConfig> }> = {};

  for (const [providerId, modelIds] of Object.entries(PROVIDER_MODEL_MAP)) {
    const models: Record<string, ModelConfig> = {};
    for (const modelId of modelIds) {
      if (MODEL_CONFIGS[modelId]) {
        models[modelId] = MODEL_CONFIGS[modelId];
      }
    }
    config[providerId] = { models };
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
