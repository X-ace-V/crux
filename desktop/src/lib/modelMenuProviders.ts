// src/lib/modelMenuProviders.ts
// Shared builder for the model-menu provider lists used by BOTH the main chat
// (WelcomeInput) and the overlay (OverlayInputBox). Keeping this in one place is
// the point: the two had drifted, so the overlay never showed subscriptions or
// opencode groups even though the send path handles them.

import { MODEL_PROVIDERS, type ModelProvider } from '../components/chat/ModelSelectMenu';
import type { ProviderStatus } from '../types/workspace';

import OpenAIWhite from '../assets/openai-white.svg';
import OpenAIBlack from '../assets/openai-black.svg';
import GrokWhite from '../assets/grok-white.svg';
import GrokBlack from '../assets/grok-black.svg';
import GithubCopilotWhite from '../assets/github-copilot-white.svg';
import GithubCopilotBlack from '../assets/github-copilot-black.svg';
import OllamaWhite from '../assets/ollama-white.svg';
import OllamaBlack from '../assets/ollama-black.svg';
import OpencodeWhite from '../assets/opencode-white.svg';
import OpencodeBlack from '../assets/opencode-black.svg';

// Per-provider icons for subscription "(sub)" menu entries (dynamic models).
const SUB_PROVIDER_ICONS: Record<string, [dark: string, light: string]> = {
  openai: [OpenAIWhite, OpenAIBlack],
  xai: [GrokWhite, GrokBlack],
  'github-copilot': [GithubCopilotWhite, GithubCopilotBlack],
};

// Models opencode lists for a subscription but the consumer plan can't actually
// call — hidden from the picker so the user never picks a model that 400s.
// Verified: ChatGPT Plus (Codex) rejects the -pro and codex variants.
const SUB_UNSUPPORTED_MODELS: Record<string, RegExp> = {
  openai: /(-pro|codex)/i,
  // Grok: "multi-agent" models need beta access; "grok-imagine-*" are image/video
  // generation models (wrong endpoint for chat). Hide both from the chat picker.
  xai: /multi-agent|imagine/i,
};

// Static fallback model lists for sub providers NOT in the MODEL_PROVIDERS
// catalog (GitHub Copilot). Its live catalog is flaky (often returns []), so we
// fall back to this known list. (Real ids read from the Copilot catalog.)
const SUB_STATIC_MODELS: Record<string, string[]> = {
  'github-copilot': [
    'claude-sonnet-4.6', 'claude-sonnet-4.5', 'claude-sonnet-4',
    'claude-opus-4.8', 'claude-opus-4.7', 'claude-opus-4.6', 'claude-opus-4.5',
    'claude-haiku-4.5',
    'gpt-5.5', 'gpt-5.4', 'gpt-5.4-mini', 'gpt-5-mini', 'gpt-4.1',
    'gemini-3.1-pro-preview', 'gemini-3-flash-preview', 'gemini-2.5-pro', 'gemini-3.5-flash',
  ],
};

export interface ModelMenuProviders {
  /** Ids of every API-key provider (non-sub) — used for image-gen gating and
   *  "does the selected model have a key" checks. */
  cloudProviderIds: string[];
  /** Featured cloud providers (OpenAI/Anthropic/Google/xAI/OpenRouter) with their
   *  FULL models.dev catalog model list + capability badges, key-gated. Icons/name
   *  come from the bundled MODEL_PROVIDERS entry. Render these instead of filtering
   *  MODEL_PROVIDERS so every catalog model shows, not the old hardcoded subset. */
  cloudProviders: ModelProvider[];
  /** Dynamic menu entries: connected subscriptions ("(sub)"), saved local
   *  endpoints (Ollama), and the opencode Free/Zen/Go groups. */
  dynamicProviders: ModelProvider[];
}

// Builds both halves of the picker from the raw providers list. Subscriptions are
// shown as dynamic "(sub)" rows (they have hasKey=false, so they're excluded from
// the API-key cloud rows). opencode surfaces as up to three groups. Local Ollama
// endpoints are off-cloud only. The send path remaps `opencode-free` → `opencode`.
export const buildModelMenuProviders = (
  availableProviders: ProviderStatus[] | null | undefined,
  runtime: 'local' | 'cloud',
): ModelMenuProviders => {
  const avail = availableProviders ?? [];

  const cloudProviderIds = avail
    .filter((p) => p.hasKey && !p.hasSubscription && !(runtime === 'cloud' && p.isLocal))
    .map((p) => p.id);

  // Featured cloud providers, enriched from the backend's models.dev catalog. The
  // model list + per-model capabilities now come from the backend (key-gated), so
  // the picker shows the FULL catalog per provider instead of the old hardcoded
  // arrays. Bundled MODEL_PROVIDERS supplies the icon/name and a cold-start model
  // fallback (used only if the catalog payload hasn't arrived yet).
  const featuredIds = new Set(MODEL_PROVIDERS.map((mp) => mp.id));
  const cloudProviders: ModelProvider[] = avail
    .filter((p) => p.hasKey && !p.hasSubscription && !p.isLocal && featuredIds.has(p.id))
    .map((p) => {
      const meta = MODEL_PROVIDERS.find((mp) => mp.id === p.id)!;
      return {
        id: p.id,
        name: meta.name,
        darkIcon: meta.darkIcon,
        lightIcon: meta.lightIcon,
        models: p.models?.length ? p.models : (meta.models ?? []),
        capabilities: p.modelCapabilities,
      };
    });

  // Subscriptions (work on cloud too) + local endpoints (off-cloud only). The
  // backend's connect-time model capture can return [], so subs fall back to the
  // static catalog to stay selectable regardless of capture timing.
  const subsLocal: ModelProvider[] = avail
    .filter((p) => {
      if (p.hasSubscription) return true;
      if (p.isLocal) return runtime !== 'cloud';
      return false;
    })
    .map((p) => {
      const subIcon = p.hasSubscription ? SUB_PROVIDER_ICONS[p.id] : undefined;
      const staticModels = MODEL_PROVIDERS.find((mp) => mp.id === p.id)?.models ?? SUB_STATIC_MODELS[p.id] ?? [];
      const rawModels = (p.models?.length ? p.models : (p.hasSubscription ? staticModels : (p.models ?? [])));
      const unsupported = p.hasSubscription ? SUB_UNSUPPORTED_MODELS[p.id] : undefined;
      const models = unsupported ? rawModels.filter((m) => !unsupported.test(m)) : rawModels;
      return {
        id: p.id,
        name: p.hasSubscription ? `${p.name} (sub)` : p.name,
        darkIcon: subIcon ? subIcon[0] : OllamaWhite,
        lightIcon: subIcon ? subIcon[1] : OllamaBlack,
        models,
        capabilities: p.modelCapabilities,
      };
    })
    // Drop entries with no models (e.g. a Copilot sub whose catalog is empty and
    // isn't in the static list) so they can't be picked emptily.
    .filter((p) => (p.models?.length ?? 0) > 0);

  // opencode Zen/Go — up to three groups: "Free" (always, keyless cost-0 models),
  // "Zen" (only with a saved account key — paid models are unusable without it),
  // and "Go" (when the Go provider is present and keyed). Free sends as the real `opencode`.
  // Cloud-gated (same treatment as the Ollama block above): opencode Zen/Go/Free
  // execute via the LOCAL opencode runtime, which the hosted server never provisions
  // — so on a cloud session these groups would offer a selection that can never
  // respond. Skip building them entirely off-local so the picker can't surface them.
  const opencodeGroups: ModelProvider[] = [];
  if (runtime !== 'cloud') {
    const zen = avail.find((p) => p.id === 'opencode');
    const go = avail.find((p) => p.id === 'opencode-go');
    if (zen) {
      const free = zen.freeModels ?? [];
      if (free.length) {
        opencodeGroups.push({ id: 'opencode-free', name: 'opencode (Free)', darkIcon: OpencodeBlack, lightIcon: OpencodeWhite, models: free, capabilities: zen.modelCapabilities });
      }
      const paid = (zen.models ?? []).filter((m) => !free.includes(m));
      if (zen.hasKey && paid.length > 0) {
        // Sort free models first so the Free/Paid section headers stay contiguous.
        const sorted = [...(zen.models ?? [])].sort((a, b) => (free.includes(b) ? 1 : 0) - (free.includes(a) ? 1 : 0));
        opencodeGroups.push({ id: 'opencode', name: 'opencode (Zen)', darkIcon: OpencodeBlack, lightIcon: OpencodeWhite, models: sorted, freeModels: free, capabilities: zen.modelCapabilities });
      }
    }
    if (go && go.hasKey && (go.models?.length ?? 0) > 0) {
      opencodeGroups.push({ id: 'opencode-go', name: 'opencode (Go)', darkIcon: OpencodeBlack, lightIcon: OpencodeWhite, models: go.models, capabilities: go.modelCapabilities });
    }
  }

  // Long-tail providers connected via the "Connect a provider" catalog: they
  // aren't in the static MODEL_PROVIDERS list, so surface them as dynamic rows
  // with their catalog model list (sent straight to opencode, which routes them).
  const longTail: ModelProvider[] = avail
    .filter((p) =>
      p.hasKey && !p.hasSubscription && !p.isLocal &&
      !featuredIds.has(p.id) && p.id !== 'opencode' && p.id !== 'opencode-go' &&
      (p.models?.length ?? 0) > 0,
    )
    .map((p) => ({
      id: p.id,
      name: p.name,
      // Single-colour models.dev logo; the picker shows it on a chip. Falls back
      // to the opencode glyph when a provider has no logo.
      darkIcon: p.logo ?? OpencodeWhite,
      lightIcon: p.logo ?? OpencodeBlack,
      remoteLogo: !!p.logo,
      models: p.models ?? [],
      capabilities: p.modelCapabilities,
    }));

  return { cloudProviderIds, cloudProviders, dynamicProviders: [...subsLocal, ...opencodeGroups, ...longTail] };
};
