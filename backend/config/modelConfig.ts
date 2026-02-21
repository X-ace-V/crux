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

// Model configurations map - add new models here
const MODEL_CONFIGS: Record<string, ModelConfig> = {
  // Gemini 2.5 models use thinkingBudget (number)
  'gemini-2.5-flash': {
    options: { thinkingBudget: 8192 }
  },
  // Add more models as needed:
  // 'gemini-2.5-pro': { options: { thinkingBudget: 16384 } },
  // 'gemini-3-flash': { options: { thinkingLevel: 'medium' } },
  // 'claude-sonnet-4-5': { options: { thinking: { type: 'enabled', budgetTokens: 16000 } } },
};

/**
 * Build provider configuration with model options
 * This gets merged into the OpenCode config
 */
export const buildProviderModelConfig = () => {
  return {
    google: {
      models: {
        'gemini-2.5-flash': MODEL_CONFIGS['gemini-2.5-flash'],
        // Add more Google models here as needed
      }
    },
    // Add more providers here as needed:
    // anthropic: { models: { ... } },
    // openai: { models: { ... } },
  };
};
