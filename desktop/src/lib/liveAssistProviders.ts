// src/lib/liveAssistProviders.ts
// Renderer-side mirror of the backend's live-assist provider/model map.
// Single source of truth on the frontend for which 5 providers we support
// and which models a user can pick from the live-assist-filtered menu.
// The model lists mirror the normal overlay's MODEL_PROVIDERS so the picker
// looks the same as the rest of the app.

export type LiveAssistProviderId =
  | 'google'
  | 'anthropic'
  | 'openai'
  | 'xai'
  | 'openrouter'
  // opencode Zen/Go gateway. Free models run keyless; one provider id backs the
  // Free/Zen/Go menu groups (the model id routes within zen/v1). Mirrors backend.
  | 'opencode';

export const LIVE_ASSIST_PROVIDER_IDS: readonly LiveAssistProviderId[] = [
  'google',
  'openrouter',
  'openai',
  'xai',
  'anthropic',
  'opencode',
] as const;

export const isLiveAssistProvider = (id: string): id is LiveAssistProviderId =>
  (LIVE_ASSIST_PROVIDER_IDS as readonly string[]).includes(id);

/**
 * Hardcoded default model the resolver picks when the user hasn't chosen one.
 * MUST mirror the backend modelMap.ts. Each default is also FIRST in its
 * AVAILABLE_MODELS list so the user can explicitly re-select it from the menu
 * to revert after picking a custom model.
 */
export const LIVE_ASSIST_DEFAULT_MODEL: Record<LiveAssistProviderId, string> = {
  // gemini-2.5-flash-lite is deprecated (shuts down Oct 16, 2026); its stable
  // successor gemini-3.1-flash-lite is the cheap default now.
  google:     'gemini-3.1-flash-lite',
  openai:     'gpt-5-nano-2025-08-07',
  // Mirror Google direct so cost/latency are identical regardless of which
  // key the user happens to have configured.
  openrouter: 'google/gemini-3.1-flash-lite',
  // grok-4-fast-non-reasoning was retired May 15, 2026 (redirects to grok-4.3),
  // so grok-4.3 is now the xAI default — it has vision for screen-frame turns.
  xai:        'grok-4.3',
  anthropic:  'claude-haiku-4-5',
  // Keyless free + vision default (paid Zen/Go need the account key).
  opencode:   'mimo-v2.5-free',
};

/** Full model list shown in the live-assist menu. Each provider's DEFAULT
 *  is FIRST in the array so the menu surfaces it at the top — picking it
 *  explicitly re-records the user-pref pointing back at the default.
 *  Vision-only: live assist attaches screen frames, so non-vision models are
 *  excluded entirely (keep in sync with backend modelMap.ts). */
export const LIVE_ASSIST_AVAILABLE_MODELS: Record<LiveAssistProviderId, readonly string[]> = {
  // `-pro` variants are Responses-API-only on OpenAI (not Chat Completions),
  // so they're excluded — they'd 400 on dispatch.
  openai: [
    'gpt-5-nano-2025-08-07',
    'gpt-5.6-sol', 'gpt-5.6-terra', 'gpt-5.6-luna',
    'gpt-5.5',
    'gpt-5.4', 'gpt-5.4-mini', 'gpt-5.4-nano',
    'gpt-5.3-codex',
    'gpt-5', 'gpt-5-mini', 'gpt-5-nano',
  ],
  anthropic: [
    'claude-haiku-4-5',
    'claude-fable-5',
    'claude-opus-4-8',
    'claude-sonnet-5',
    'claude-opus-4-7',
    'claude-opus-4-6', 'claude-sonnet-4-6',
    'claude-opus-4-5', 'claude-sonnet-4-5',
    'claude-opus-4-1',
    'claude-sonnet-4-0', 'claude-opus-4-0',
  ],
  google: [
    'gemini-3.1-flash-lite',
    'gemini-3.5-flash',
    'gemini-3.1-pro-preview', 'gemini-3-flash-preview',
  ],
  xai: [
    'grok-4.3',
    'grok-4.5',
    'grok-build-0.1',
    'grok-4.20', 'grok-4.20-multi-agent',
    'grok-4',
  ],
  openrouter: [
    'google/gemini-3.1-flash-lite',
    'openai/gpt-5-nano-2025-08-07',
    'openai/gpt-5.6-sol', 'openai/gpt-5.6-sol-pro',
    'openai/gpt-5.6-terra', 'openai/gpt-5.6-terra-pro',
    'openai/gpt-5.6-luna', 'openai/gpt-5.6-luna-pro',
    'openai/gpt-5.5-pro', 'openai/gpt-5.5',
    'openai/gpt-5.4-pro', 'openai/gpt-5.4', 'openai/gpt-5.4-mini', 'openai/gpt-5.4-nano',
    'openai/gpt-5.3-codex', 'openai/gpt-5.3-chat',
    'openai/gpt-5.2-chat',
    'openai/gpt-5', 'openai/gpt-5-mini', 'openai/gpt-5-nano',
    'google/gemini-3.5-flash',
    'google/gemini-3.1-pro-preview',
    'google/gemini-3-flash-preview',
    'anthropic/claude-fable-5',
    'anthropic/claude-opus-4.8', 'anthropic/claude-opus-4.8-fast',
    'anthropic/claude-sonnet-5',
    'anthropic/claude-opus-4.7', 'anthropic/claude-opus-4.7-fast',
    'anthropic/claude-sonnet-4.6', 'anthropic/claude-opus-4.6', 'anthropic/claude-opus-4.5',
    'anthropic/claude-haiku-4.5', 'anthropic/claude-sonnet-4.5',
    'x-ai/grok-4.5', 'x-ai/grok-4.3', 'x-ai/grok-build-0.1', 'x-ai/grok-4.20', 'x-ai/grok-4.20-multi-agent', 'x-ai/grok-4',
    'z-ai/glm-5v-turbo',
    'moonshotai/kimi-k2.7-code', 'moonshotai/kimi-k2.6', 'moonshotai/kimi-k2.5',
    'qwen/qwen3.6-plus', 'qwen/qwen3.6-flash',
    'qwen/qwen3.6-27b', 'qwen/qwen3.6-35b-a3b',
    'qwen/qwen3.5-9b', 'qwen/qwen3.5-35b-a3b', 'qwen/qwen3.5-27b',
    'qwen/qwen3.5-122b-a10b', 'qwen/qwen3.5-plus-02-15', 'qwen/qwen3.5-397b-a17b',
    'minimax/minimax-m3',
  ],
  // opencode's list is DYNAMIC — the picker builds Free/Zen/Go groups from the
  // live catalog's vision-capable models (see OverlayInputBox). This is just the
  // keyless free floor so the type is satisfied.
  opencode: ['mimo-v2.5-free'],
};

export const PROVIDER_NAMES: Record<LiveAssistProviderId, string> = {
  google: 'Google',
  openai: 'Open AI',
  anthropic: 'Anthropic',
  xai: 'Grok',
  openrouter: 'OpenRouter',
  opencode: 'opencode',
};
