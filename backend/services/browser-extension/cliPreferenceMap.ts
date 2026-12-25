// services/browser-extension/cliPreferenceMap.ts

interface ExtensionCliMapping {
  provider: string;
  defaultModel: string;
}

// An empty defaultModel means the provider's default (first PROVIDER_MODEL_MAP id, or for
// opencode the first live Free model), picked in resolveExtensionChat so it can't go stale here.
const CLI_PREFERENCE_TO_PROVIDER: Record<string, ExtensionCliMapping> = {
  claude:   { provider: 'anthropic', defaultModel: 'claude-sonnet-4-6' },
  codex:    { provider: 'openai',    defaultModel: '' },
  cursor:   { provider: 'openai',    defaultModel: '' },
  gemini:   { provider: 'google',    defaultModel: '' },
  grok:     { provider: 'xai',       defaultModel: '' },
  // OpenRouter's free router (tool calling, $0); the provider default (openrouter/fusion) is paid and tool-less.
  openrouter: { provider: 'openrouter', defaultModel: 'openrouter/free' },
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
