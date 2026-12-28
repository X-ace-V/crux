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

import { getProviderKey, getStoredProviders, hasProviderKey } from '../../storage/apiKeys.js';
import { readUserLiveAssistPrefs } from '../userPrefs.js';
import {
  LIVE_ASSIST_PROVIDER_PRIORITY,
  isLiveAssistProvider,
  type LiveAssistProviderId,
  type ResolvedProvider,
} from './types.js';
import { LIVE_ASSIST_DEFAULT_MODEL, isModelSupportedForProvider } from './modelMap.js';
import { defaultOpencodeFreeVisionModel, getOpencodeVisionModels } from './opencodeVisionModels.js';
import { LiveAssistError } from '../errors.js';

/**
 * Hint about which provider the user last picked in the normal-agent UI. This
 * is renderer-side state (CoworkContext.selectedModel.providerId) so it must
 * be passed in by the WS handler — there's no persisted backend mirror of it.
 * Optional: if absent we just skip rule 3 and fall through to the auto-pick.
 */
export interface ResolveContext {
  mainAgentProviderId?: string;
}

// opencode's default is the user's keyless free + vision model (dynamic);
// everyone else uses their static hardcoded default.
const defaultModelFor = (providerId: LiveAssistProviderId, userId: string): string =>
  providerId === 'opencode'
    ? defaultOpencodeFreeVisionModel(userId)
    : LIVE_ASSIST_DEFAULT_MODEL[providerId];

// The credential to send. opencode resolves to the account key when saved (paid
// Zen/Go) or '' when not (keyless free) — the adapter omits the auth header on ''.
const keyFor = (providerId: LiveAssistProviderId, userId: string): string =>
  providerId === 'opencode'
    ? (getProviderKey('opencode', userId) ?? '')
    : getProviderKey(providerId, userId)!;

// Keyed providers, in priority order. opencode appears here only when its
// account key is saved (paid Zen/Go) — keyless free is handled separately so it
// never auto-wins over a real key.
const supportedProvidersWithKeys = (userId: string): LiveAssistProviderId[] => {
  return LIVE_ASSIST_PROVIDER_PRIORITY.filter((id) => hasProviderKey(id, userId));
};

export const resolveProvider = (
  userId: string,
  ctx: ResolveContext = {},
): ResolvedProvider | LiveAssistError => {
  const prefs = readUserLiveAssistPrefs(userId);

  // 1. Explicit live-assist preference.
  if (prefs?.explicitProvider && isLiveAssistProvider(prefs.explicitProvider)) {
    const id = prefs.explicitProvider as LiveAssistProviderId;
    // opencode is ALWAYS usable: free models keyless, paid Zen/Go with the key.
    if (id === 'opencode') {
      const opencodeKey = keyFor('opencode', userId);
      const keyed = supportedProvidersWithKeys(userId);
      // Keyless, only a free pin counts: a paid Zen/Go pin left after the key was deleted would go out with no key.
      const explicitModel = !!(prefs.explicitModel && isModelSupportedForProvider('opencode', prefs.explicitModel, userId)
        && (opencodeKey || getOpencodeVisionModels(userId).free.includes(prefs.explicitModel)));
      // A keyless free pin saved before the user's keys (e.g. picked when free was all
      // they had) must not trap them on the free model once a real key exists, so a
      // saved key wins over it. A model picked from the menu after the keys were saved
      // is a deliberate choice and wins over the keys.
      const savedAt = (pid: string) => getStoredProviders(userId).find((p) => p.id === pid)?.savedAt ?? '';
      const pickedAfterKeys = explicitModel && keyed.every((pid) => savedAt(pid) < (prefs.savedAt ?? ''));
      if (opencodeKey || keyed.length === 0 || pickedAfterKeys) {
        const model = explicitModel ? prefs.explicitModel! : defaultOpencodeFreeVisionModel(userId);
        return { providerId: 'opencode', modelId: model, apiKey: opencodeKey, source: 'user-pref', modelExplicit: explicitModel };
      }
    }
    if (hasProviderKey(id, userId)) {
      const explicitModel = !!(prefs.explicitModel && isModelSupportedForProvider(id, prefs.explicitModel));
      const model = explicitModel ? prefs.explicitModel! : LIVE_ASSIST_DEFAULT_MODEL[id];
      return { providerId: id, modelId: model, apiKey: keyFor(id, userId), source: 'user-pref', modelExplicit: explicitModel };
    }
    // Pref points at a provider whose key was deleted — fall through. We
    // deliberately don't error: silently degrade is friendlier.
  }

  const available = supportedProvidersWithKeys(userId);

  // 2. Mirror main-agent provider choice if it's one of ours and configured.
  const mainAgentProvider = ctx.mainAgentProviderId;
  if (
    mainAgentProvider &&
    isLiveAssistProvider(mainAgentProvider) &&
    available.includes(mainAgentProvider as LiveAssistProviderId)
  ) {
    const id = mainAgentProvider as LiveAssistProviderId;
    return { providerId: id, modelId: defaultModelFor(id, userId), apiKey: keyFor(id, userId), source: 'main-agent-mirror' };
  }

  // 3 / 4. Cheapest-first auto-pick among keyed providers.
  if (available.length > 0) {
    const id = available[0];
    return {
      providerId: id,
      modelId: defaultModelFor(id, userId),
      apiKey: keyFor(id, userId),
      source: available.length === 1 ? 'only-key' : 'auto-cheapest',
    };
  }

  // 5. No keyed provider at all → keyless opencode FREE (vision). Zero setup,
  // so Live Assist always has something to run instead of erroring on NO_KEY.
  return {
    providerId: 'opencode',
    modelId: defaultOpencodeFreeVisionModel(userId),
    apiKey: '',
    source: 'free-fallback',
  };
};
