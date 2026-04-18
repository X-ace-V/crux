// services/liveAssist/llm/modelMap.ts
// The hardcoded "default" model per provider — these get used unless the user
// explicitly picks a different one in the live-assist-filtered model menu.
// Also: the curated multimodal model lists shown in that menu (so the user
// can pick a smarter / more expensive model if they really want).

import type { LiveAssistProviderId } from './types.js';

export const LIVE_ASSIST_DEFAULT_MODEL: Record<LiveAssistProviderId, string> = {
  google:     'gemini-2.5-flash-lite',
  openai:     'gpt-5-nano-2025-08-07',
  openrouter: 'openai/gpt-5-nano-2025-08-07',
  xai:        'grok-4-fast-non-reasoning',
  anthropic:  'claude-haiku-4-5',
};

/**
 * The full list of multimodal models a user can pick in live-assist mode.
 * These are deliberately a subset of the main-agent model list — only models
 * that support vision (for B3) and stream cheaply enough to make sense for
 * always-on use. The default for each provider should be FIRST in its array
 * so the menu shows it at the top.
 */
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

export const isModelSupportedForProvider = (
  providerId: LiveAssistProviderId,
  modelId: string,
): boolean => {
  return (LIVE_ASSIST_AVAILABLE_MODELS[providerId] as readonly string[] | undefined)?.includes(modelId) ?? false;
};
