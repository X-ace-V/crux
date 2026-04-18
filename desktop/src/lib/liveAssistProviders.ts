// src/lib/liveAssistProviders.ts
// Renderer-side mirror of the backend's live-assist provider/model map.
// Single source of truth on the frontend for which 5 providers we support
// and which models a user can pick from the live-assist-filtered menu.

export type LiveAssistProviderId =
  | 'google'
  | 'anthropic'
  | 'openai'
  | 'xai'
  | 'openrouter';

export const LIVE_ASSIST_PROVIDER_IDS: readonly LiveAssistProviderId[] = [
  'google',
  'openrouter',
  'openai',
  'xai',
  'anthropic',
] as const;

export const isLiveAssistProvider = (id: string): id is LiveAssistProviderId =>
  (LIVE_ASSIST_PROVIDER_IDS as readonly string[]).includes(id);

/** Hardcoded default model the resolver picks when the user hasn't chosen one. */
export const LIVE_ASSIST_DEFAULT_MODEL: Record<LiveAssistProviderId, string> = {
  google:     'gemini-2.5-flash-lite',
  openai:     'gpt-5-nano-2025-08-07',
  openrouter: 'openai/gpt-5-nano-2025-08-07',
  xai:        'grok-4-fast-non-reasoning',
  anthropic:  'claude-haiku-4-5',
};

/** Curated multimodal model list shown in the live-assist-filtered menu. */
export const LIVE_ASSIST_AVAILABLE_MODELS: Record<LiveAssistProviderId, readonly string[]> = {
  google: [
    'gemini-2.5-flash-lite',
    'gemini-2.5-flash',
    'gemini-2.5-pro',
  ],
  openai: [
    'gpt-5-nano-2025-08-07',
    'gpt-5',
  ],
  openrouter: [
    'openai/gpt-5-nano-2025-08-07',
    'openai/gpt-5',
    'google/gemini-2.5-flash-lite',
    'google/gemini-2.5-flash',
    'anthropic/claude-haiku-4.5',
    'anthropic/claude-sonnet-4.5',
    'x-ai/grok-4-fast',
  ],
  xai: [
    'grok-4-fast-non-reasoning',
    'grok-4-fast-reasoning',
    'grok-4',
  ],
  anthropic: [
    'claude-haiku-4-5',
    'claude-sonnet-4-5',
  ],
};

export const PROVIDER_NAMES: Record<LiveAssistProviderId, string> = {
  google: 'Google',
  openai: 'OpenAI',
  anthropic: 'Anthropic',
  xai: 'Grok',
  openrouter: 'OpenRouter',
};
