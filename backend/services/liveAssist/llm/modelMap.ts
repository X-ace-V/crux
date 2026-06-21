// services/liveAssist/llm/modelMap.ts
// The hardcoded "default" model per provider — these get used unless the user
// explicitly picks a different one in the live-assist-filtered model menu.
// Also: the full list of models shown in that menu — mirrors the normal
// overlay's MODEL_PROVIDERS list so users can pick any model they already
// see elsewhere.

import type { LiveAssistProviderId } from './types.js';

// Hardcoded defaults — used whenever the user hasn't explicitly picked a
// model in the live-assist menu. These are the cheapest multimodal options
// per provider, picked for low cost + low latency under always-on use.
// Each value MUST also exist in LIVE_ASSIST_AVAILABLE_MODELS below so the
// user can explicitly re-select the default to revert from a custom pick.
export const LIVE_ASSIST_DEFAULT_MODEL: Record<LiveAssistProviderId, string> = {
  // gemini-2.5-flash-lite is deprecated (shuts down Oct 16, 2026); its stable
  // successor gemini-3.1-flash-lite is the cheap default now.
  google:     'gemini-3.1-flash-lite',
  openai:     'gpt-5-nano-2025-08-07',
  // Mirror Google direct — OpenRouter routes the same Gemini model with a
  // tiny markup; same accuracy, same latency, no surprise cost jump.
  openrouter: 'google/gemini-3.1-flash-lite',
  // grok-4-fast-non-reasoning was retired May 15, 2026 (redirects to grok-4.3),
  // so grok-4.3 is now the xAI default — it has vision for screen-frame turns.
  xai:        'grok-4.3',
  anthropic:  'claude-haiku-4-5',
};

/**
 * Default model for annotation grounding/verification calls — locating UI
 * elements on a screenshot needs stronger spatial reasoning than the cheap
 * conversational defaults have, and Gemini flash models are actually trained
 * for bounding-box grounding. ONLY applies when the user has not explicitly
 * picked a model (ResolvedProvider.modelExplicit) — an explicit pick is used
 * for grounding as-is, the user's choice wins.
 */
export const LIVE_ASSIST_GROUNDING_MODEL: Record<LiveAssistProviderId, string> = {
  google:     'gemini-3-flash-preview',
  openrouter: 'google/gemini-3-flash-preview',
  openai:     'gpt-5-mini',
  xai:        'grok-4.3',
  anthropic:  'claude-haiku-4-5',
};

/**
 * The full list of models a user can pick in live-assist mode. This mirrors
 * the normal overlay's MODEL_PROVIDERS (see frontend ModelSelectMenu.tsx)
 * so the live-assist picker shows the same options as the rest of the app.
 * Vision-capable models produce the best experience because the
 * dispatcher attaches screen frames on visual turns, but text-only models are
 * allowed — the adapter simply omits the frame payload when the request is
 * text-only.
 */
export const LIVE_ASSIST_AVAILABLE_MODELS: Record<LiveAssistProviderId, readonly string[]> = {
  // The default model (LIVE_ASSIST_DEFAULT_MODEL) is FIRST in each list so it
  // appears at the top of the picker. Users explicitly pick the default to
  // revert from a custom model — picking the same id as the default just
  // re-records the explicit pref.
  // `-pro` variants are not Chat Completions models (Responses-API only), so
  // they're excluded here; they'd 400 with "not a chat model" on dispatch.
  openai: [
    'gpt-5-nano-2025-08-07',
    'gpt-5.5',
    'gpt-5.4', 'gpt-5.4-mini', 'gpt-5.4-nano',
    'gpt-5.3-codex',
    'gpt-5', 'gpt-5-mini', 'gpt-5-nano',
  ],
  anthropic: [
    'claude-haiku-4-5',
    'claude-opus-4-8',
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
    'grok-build-0.1',
    'grok-4.20', 'grok-4.20-multi-agent',
    'grok-4', 'grok-3-mini',
  ],
  openrouter: [
    'openrouter/fusion',
    'google/gemini-3.1-flash-lite',
    'openai/gpt-5-nano-2025-08-07',
    'openai/gpt-5.5-pro', 'openai/gpt-5.5',
    'openai/gpt-5.4-pro', 'openai/gpt-5.4', 'openai/gpt-5.4-mini', 'openai/gpt-5.4-nano',
    'openai/gpt-5.3-codex', 'openai/gpt-5.3-chat',
    'openai/gpt-5.2-chat',
    'openai/gpt-5', 'openai/gpt-5-mini', 'openai/gpt-5-nano',
    'google/gemini-3.5-flash',
    'google/gemini-3.1-pro-preview',
    'google/gemini-3-flash-preview',
    'anthropic/claude-opus-4.8', 'anthropic/claude-opus-4.8-fast',
    'anthropic/claude-opus-4.7', 'anthropic/claude-opus-4.7-fast',
    'anthropic/claude-sonnet-4.6', 'anthropic/claude-opus-4.6', 'anthropic/claude-opus-4.5',
    'anthropic/claude-haiku-4.5', 'anthropic/claude-sonnet-4.5',
    'x-ai/grok-4.3', 'x-ai/grok-build-0.1', 'x-ai/grok-4.20', 'x-ai/grok-4.20-multi-agent', 'x-ai/grok-4',
    'deepseek/deepseek-v4-pro', 'deepseek/deepseek-v4-flash', 'deepseek/deepseek-v3.2',
    'z-ai/glm-5.2', 'z-ai/glm-5.1', 'z-ai/glm-5v-turbo', 'z-ai/glm-5-turbo', 'z-ai/glm-5', 'z-ai/glm-4.7',
    'moonshotai/kimi-k2.7-code', 'moonshotai/kimi-k2.6', 'moonshotai/kimi-k2.5', 'moonshotai/kimi-k2-thinking',
    'qwen/qwen3.7-max', 'qwen/qwen3.6-max-preview', 'qwen/qwen3.6-plus', 'qwen/qwen3.6-flash',
    'qwen/qwen3.6-27b', 'qwen/qwen3.6-35b-a3b',
    'qwen/qwen3.5-9b', 'qwen/qwen3.5-35b-a3b', 'qwen/qwen3.5-27b',
    'qwen/qwen3.5-122b-a10b', 'qwen/qwen3.5-plus-02-15', 'qwen/qwen3.5-397b-a17b',
    'minimax/minimax-m3', 'minimax/minimax-m2.7', 'minimax/minimax-m2.5',
  ],
};

export const isModelSupportedForProvider = (
  providerId: LiveAssistProviderId,
  modelId: string,
): boolean => {
  return (LIVE_ASSIST_AVAILABLE_MODELS[providerId] as readonly string[] | undefined)?.includes(modelId) ?? false;
};
