// services/browser-extension/cliPreferenceMap.ts

interface ExtensionCliMapping {
  provider: string;
  defaultModel: string;
}

const CLI_PREFERENCE_TO_PROVIDER: Record<string, ExtensionCliMapping> = {
  claude:   { provider: 'anthropic', defaultModel: 'claude-sonnet-4-6' },
  codex:    { provider: 'openai',    defaultModel: 'gpt-5.3-codex' },
  cursor:   { provider: 'openai',    defaultModel: 'gpt-5' },
  gemini:   { provider: 'google',    defaultModel: 'gemini-3.5-flash' },
  grok:     { provider: 'xai',       defaultModel: 'grok-4.5' },
  openrouter: { provider: 'openrouter', defaultModel: 'meta-llama/llama-4-scout:free' },
  // Keyless Free models: no fixed default, actRoute picks the first live Free model.
  opencode: { provider: 'opencode', defaultModel: '' },
};

const PROVIDER_TO_CLI_PREFERENCE: Record<string, string> = {
  anthropic: 'claude',
  openai:    'codex',
  google:    'gemini',
  xai:       'grok',
  openrouter: 'openrouter',
};

export const resolveCliPreference = (
  cliPreference?: string,
  model?: string,
): { provider: string; model: string } | null => {
  if (!cliPreference) return null;
  const mapping = CLI_PREFERENCE_TO_PROVIDER[cliPreference.toLowerCase()];
  if (!mapping) return null;
  return {
    provider: mapping.provider,
    model: model?.trim() || mapping.defaultModel,
  };
};

export const getCliNameForProvider = (providerId: string): string => {
  return PROVIDER_TO_CLI_PREFERENCE[providerId] || providerId;
};
