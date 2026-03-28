// services/browser-extension/cliPreferenceMap.ts
// Maps extension cliPreference values to backend provider IDs

interface CliMapping {
  provider: string;
  defaultModel: string;
}

const CLI_PREFERENCE_MAP: Record<string, CliMapping> = {
  claude:   { provider: 'anthropic', defaultModel: 'claude-sonnet-4-6' },
  codex:    { provider: 'openai',    defaultModel: 'gpt-5.1' },
  cursor:   { provider: 'openai',    defaultModel: 'gpt-5.1' },
  gemini:   { provider: 'google',    defaultModel: 'gemini-2.5-flash' },
  grok:     { provider: 'grok',      defaultModel: 'grok-4' },
  groq:     { provider: 'groq',      defaultModel: 'llama-3.3-70b-versatile' },
  openrouter: { provider: 'openrouter', defaultModel: 'meta-llama/llama-4-scout:free' },
};

// Reverse map: provider → cliPreference name (for /agent/engines)
const PROVIDER_TO_CLI: Record<string, string> = {
  anthropic: 'claude',
  openai:    'codex',
  google:    'gemini',
  grok:      'grok',
  groq:      'groq',
  openrouter: 'openrouter',
};

/**
 * Resolve cliPreference + model to backend provider + model.
 * Falls back to the CLI's default model if none specified.
 */
export const resolveCliPreference = (
  cliPreference?: string,
  model?: string,
): { provider: string; model: string } | null => {
  if (!cliPreference) return null;
  const mapping = CLI_PREFERENCE_MAP[cliPreference.toLowerCase()];
  if (!mapping) return null;
  return {
    provider: mapping.provider,
    model: model?.trim() || mapping.defaultModel,
  };
};

/**
 * Get the extension CLI name for a backend provider ID.
 */
export const getCliNameForProvider = (providerId: string): string => {
  return PROVIDER_TO_CLI[providerId] || providerId;
};
