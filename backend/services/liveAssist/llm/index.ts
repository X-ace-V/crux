// services/liveAssist/llm/index.ts
// Entry point for the live-assist LLM layer. Picks the right adapter for a
// resolved provider, invokes streamHint, and yields a normalized HintChunk
// stream back to the session manager.

import type { HintChunk, HintRequest, LLMClient, LiveAssistProviderId } from './types.js';
import { GoogleAdapter } from './adapters/google.js';
import { AnthropicAdapter } from './adapters/anthropic.js';
import { OpenAICompatibleAdapter } from './adapters/openaiCompatible.js';

const adapterFor = (providerId: LiveAssistProviderId): LLMClient => {
  switch (providerId) {
    case 'google':     return new GoogleAdapter();
    case 'anthropic':  return new AnthropicAdapter();
    case 'openai':     return new OpenAICompatibleAdapter('openai');
    case 'xai':        return new OpenAICompatibleAdapter('xai');
    case 'openrouter': return new OpenAICompatibleAdapter('openrouter');
    case 'opencode':   return new OpenAICompatibleAdapter('opencode');
  }
};

export async function* streamHint(
  req: HintRequest,
  signal: AbortSignal,
): AsyncIterable<HintChunk> {
  const adapter = adapterFor(req.providerId);
  yield* adapter.streamHint(req, signal);
}

export type { HintChunk, HintRequest, LLMClient, LiveAssistProviderId, ResolvedProvider } from './types.js';
export { resolveProvider } from './providerResolver.js';
export { LIVE_ASSIST_DEFAULT_MODEL, LIVE_ASSIST_AVAILABLE_MODELS } from './modelMap.js';
export { estimateHintCostUsd, isFreeModel } from './pricing.js';
