// services/liveAssist/llm/modelMap.ts
// The hardcoded "default" model per provider — these get used unless the user
// explicitly picks a different one in the live-assist-filtered model menu.
// Also: the full list of models shown in that menu — mirrors the normal
// overlay's MODEL_PROVIDERS list so users can pick any model they already
// see elsewhere.

import type { LiveAssistProviderId } from './types.js';
import {
  OPENCODE_FREE_VISION_DEFAULT,
  isOpencodeVisionModel,
} from './opencodeVisionModels.js';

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
  // opencode: a FREE + vision model so the default works keyless (paid Zen/Go
  // need the account key). The user can explicitly pick any vision-capable
  // Zen/Go model from the dynamic catalog.
  opencode:   OPENCODE_FREE_VISION_DEFAULT,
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
  // No bounding-box-tuned free model exists; reuse the free vision default so
  // keyless grounding still runs (locating is best-effort on the free tier).
  opencode:   OPENCODE_FREE_VISION_DEFAULT,
};

/**
 * The full list of models a user can pick in live-assist mode. Vision-only:
 * the dispatcher attaches screen frames on visual turns, so non-vision models
 * are excluded entirely (keep in sync with frontend liveAssistProviders.ts).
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
  // opencode's list is DYNAMIC (vision-capable subset of the live Zen/Go
  // catalog, resolved per-user) — the static entry is just the keyless free
  // default floor; validation for opencode goes through isOpencodeVisionModel.
  opencode: [OPENCODE_FREE_VISION_DEFAULT],
};

export const isModelSupportedForProvider = (
  providerId: LiveAssistProviderId,
  modelId: string,
  username?: string,
): boolean => {
  // opencode models are dynamic + vision-filtered — validate against the user's
  // live catalog rather than a static list.
  if (providerId === 'opencode') return isOpencodeVisionModel(username, modelId);
  return (LIVE_ASSIST_AVAILABLE_MODELS[providerId] as readonly string[] | undefined)?.includes(modelId) ?? false;
};
