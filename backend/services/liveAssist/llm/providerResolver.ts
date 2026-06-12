// services/liveAssist/llm/providerResolver.ts
// The 5-step resolver that picks (providerId, modelId, source) on every trigger.
//
// Order:
//   1. User has zero keys among our 5 supported providers → NO_KEY error
//      (the renderer pre-flight already blocks the WS open in this case;
//       we still defend in depth here so a key revocation mid-session
//       fails clean).
//   2. User explicitly picked a (provider, model?) in live-assist prefs
//      and that provider's key is present → use it. If the user didn't
//      also pick a model, use our hardcoded default for that provider.
//   3. User picked a provider in normal-agent mode (settings profile) and
//      it's one of our 5 and has a key → use it with our hardcoded model
//      for that provider. (We never inherit their normal-mode model — that
//      may be a heavy reasoning model that's wrong for live use.)
//   4. User has multiple supported keys → pick by LIVE_ASSIST_PROVIDER_PRIORITY
//      (cheapest first), use our hardcoded model for it.
//   5. User has exactly one supported key → use it with our hardcoded model.
//
// All filesystem / settings-profile reads here are O(1) and synchronous via
// the existing storage layer's 10s in-memory cache, so we can safely call
// resolveProvider() on every trigger fire without I/O cost.

import { getProviderKey, hasProviderKey } from '../../storage/apiKeys.js';
import { readUserLiveAssistPrefs } from '../userPrefs.js';
import {
  LIVE_ASSIST_PROVIDER_PRIORITY,
  isLiveAssistProvider,
  type LiveAssistProviderId,
  type ResolvedProvider,
} from './types.js';
import { LIVE_ASSIST_DEFAULT_MODEL, isModelSupportedForProvider } from './modelMap.js';
import { LiveAssistError, makeError } from '../errors.js';

/**
 * Hint about which provider the user last picked in the normal-agent UI. This
 * is renderer-side state (CoworkContext.selectedModel.providerId) so it must
 * be passed in by the WS handler — there's no persisted backend mirror of it.
 * Optional: if absent we just skip rule 3 and fall through to the auto-pick.
 */
export interface ResolveContext {
  mainAgentProviderId?: string;
}

const defaultModelFor = (providerId: LiveAssistProviderId): string =>
  LIVE_ASSIST_DEFAULT_MODEL[providerId];

const supportedProvidersWithKeys = (userId: string): LiveAssistProviderId[] => {
  return LIVE_ASSIST_PROVIDER_PRIORITY.filter((id) => hasProviderKey(id, userId));
};

export const resolveProvider = (
  userId: string,
  ctx: ResolveContext = {},
): ResolvedProvider | LiveAssistError => {
  const available = supportedProvidersWithKeys(userId);
  if (available.length === 0) {
    return makeError(
      'NO_KEY',
      'No API key configured for any Live Assist provider.',
    );
  }

  // 2. Explicit live-assist preference
  const prefs = readUserLiveAssistPrefs(userId);
  if (prefs?.explicitProvider && isLiveAssistProvider(prefs.explicitProvider)) {
    const id = prefs.explicitProvider as LiveAssistProviderId;
    if (available.includes(id)) {
      const explicitModel = !!(prefs.explicitModel && isModelSupportedForProvider(id, prefs.explicitModel));
      const model = explicitModel ? prefs.explicitModel! : defaultModelFor(id);
      const key = getProviderKey(id, userId)!;
      return { providerId: id, modelId: model, apiKey: key, source: 'user-pref', modelExplicit: explicitModel };
    }
    // Pref points at a provider whose key was deleted — fall through to
    // step 3+. We deliberately don't error: silently degrade is friendlier.
  }

  // 3. Mirror main-agent provider choice if it's one of ours
  const mainAgentProvider = ctx.mainAgentProviderId;
  if (
    mainAgentProvider &&
    isLiveAssistProvider(mainAgentProvider) &&
    available.includes(mainAgentProvider as LiveAssistProviderId)
  ) {
    const id = mainAgentProvider as LiveAssistProviderId;
    const key = getProviderKey(id, userId)!;
    return {
      providerId: id,
      modelId: defaultModelFor(id),
      apiKey: key,
      source: 'main-agent-mirror',
    };
  }

  // 4 / 5. Cheapest-first auto-pick
  const id = available[0];
  const key = getProviderKey(id, userId)!;
  return {
    providerId: id,
    modelId: defaultModelFor(id),
    apiKey: key,
    source: available.length === 1 ? 'only-key' : 'auto-cheapest',
  };
};
