// routes/models.ts

import type { FastifyRequest, FastifyReply } from 'fastify';
import axios from 'axios';
import {
  getStoredProviders,
  isValidProvider,
  saveProviderKey,
  deleteProviderKey,
  getProviderKey,
} from '../services/storage/apiKeys.js';
import { listCatalogProviders, getCatalogProvider, getCatalogChatModels } from '../services/providers/opencodeCatalog.js';
import { providerLogoUrl } from '../services/providers/providerLogos.js';
import { authenticate } from '../services/session/opencode.js';
import { TOOL_KEY_IDS, BACKEND_ONLY_KEY_IDS } from '../config/modelConfig.js';
import { removeProviderFromAuthJson } from '../services/session/subscriptionAuth.js';
import { claimBootSession, stopSession, getAnySessionWithClient } from '../services/session/sessionManager.js';
import { performStart } from './sessions/startSession.js';
import { listLocalEndpoints } from '../services/storage/localEndpoints.js';
import { getProviderEffortLevels } from '../services/providers/modelsDevEffort.js';
import { getConnectedSubscriptionIds, isSubscriptionConnected, getSubscriptionModels } from '../services/storage/subscriptions.js';
import { safeReadJSON, safeWriteJSON } from '../services/storage/storage.js';
import { getUserPaths } from '../config.js';
import { globalState } from '../state.js';
import { createLogger } from '../utils/logger.js';
import path from 'path';

const log = createLogger('MODELS');

// ── opencode catalog cache (PER-USER) ──
// The opencode Zen/Go catalog can ONLY be read from a warm session
// (fetchOpencodeCatalog needs a running client). On a cold app start the
// provider list is fetched before the boot server is queryable, so opencode
// comes back empty and the picker loses Zen/Go + the selector icon until
// something re-fetches after warmup. We persist the last good catalog to disk
// and serve it whenever the live fetch can't run — so returning users get the
// full Zen/Go immediately, no race.
//
// Scoped PER-USER: the catalog the picker shows reflects that user's key state
// (keyed → full Zen/Go; keyless → free only). A shared/global cache would leak
// one user's full catalog to a keyless user on the same machine (and vice
// versa). Each user's cache self-corrects on their next warm fetch.
// Per-model capability badges for the picker. opencode mirrors first-party cloud
// providers (reasoning + vision only) — tools/audio are forced false so the menu
// never shows the agentic/chat badges that are reserved for local dynamic models.
type OpencodeModelCaps = { tools: boolean; vision: boolean; thinking: boolean; audio: boolean };
type OpencodeCatalog = Record<string, { models: string[]; free: string[]; caps?: Record<string, OpencodeModelCaps> }>;
const catalogMemCache = new Map<string, OpencodeCatalog>();
const catalogCachePath = (username: string): string =>
  path.join(getUserPaths(username).userDir, 'opencode-catalog.json');

const readCatalogCache = (username?: string): OpencodeCatalog | null => {
  if (!username) return null;
  const cached = catalogMemCache.get(username);
  if (cached) return cached;
  const disk = safeReadJSON<OpencodeCatalog | null>(catalogCachePath(username), null);
  if (disk && Object.keys(disk).length > 0) {
    catalogMemCache.set(username, disk);
    return disk;
  }
  return null;
};

const writeCatalogCache = (username: string | undefined, catalog: OpencodeCatalog): void => {
  if (!username) return;
  const json = JSON.stringify(catalog);
  if (JSON.stringify(catalogMemCache.get(username)) === json) return; // unchanged
  catalogMemCache.set(username, catalog);
  try { safeWriteJSON(catalogCachePath(username), catalog); }
  catch (err) { log.warn(`Could not persist opencode catalog cache: ${(err as Error)?.message || err}`); }
};

// ── Timing ──
const VALIDATION_TIMEOUT_MS = 10_000;

// Free (cost-0) opencode Zen models, usable keyless. The live /config/providers
// catalog (cost.input===0 && cost.output===0) is authoritative when an opencode
// session is warm; this static list is the FALLBACK so the "opencode (Free)" group
// ALWAYS appears even when no opencode session is running (the live fetch needs a
// client — and the opencode group is the only menu group that does). opencode marks
// genuinely-free models with a `-free` suffix, plus the unsuffixed `big-pickle`.
// shortcut: snapshot of the live keyless list (opencode 1.19.6 after its models.dev refresh, 2026-12-25); it goes stale as Zen rotates free models and is only the offline/cold-start fallback, refresh it when it drifts.
const OPENCODE_FREE_FALLBACK = [
  'big-pickle',
  'deepseek-v4.1-flash-free',
  'iceman-free',
  'flint-v1.1-free',
  'mimo-v2.6-flash-free',
  'muse-ember-1.1-free',
  'hy4-flash-free',
  'nemotron-3.5-lightning-free',
  'nemotron-3.5-super-vl-free',
];

// The order every Free auto-pick reads (desktop preselect = freeModels[0], channels = [0]):
// deprecated models dropped (Zen answers "Model is unavailable" for them), then big-pickle,
// Zen's long-lived free model, first; the rest keep catalog order. big-pickle goes first
// because a fresh install's first opencode boot serves its built-in models.dev snapshot,
// where retired models still read "active" until the refresh lands.
export const orderFreeModels = (free: string[], deprecated: (id: string) => boolean): string[] => {
  const live = free.filter((id) => !deprecated(id));
  return live.includes('big-pickle') ? ['big-pickle', ...live.filter((id) => id !== 'big-pickle')] : live;
};

// models.dev (opencode's cached models.json) is the only source that flags retired Zen models.
const isDeprecatedOpencodeModel = (pid: string) => (id: string) => !!getCatalogProvider(pid)?.models[id]?.deprecated;
const opencodeFreeFallback = () => orderFreeModels(OPENCODE_FREE_FALLBACK, isDeprecatedOpencodeModel('opencode'));

const PROVIDER_NAMES: Record<string, string> = {
  openai: 'Open AI',
  anthropic: 'Anthropic',
  google: 'Google',
  xai: 'Grok',
  openrouter: 'OpenRouter',
  opencode: 'opencode (Zen)',
  'opencode-go': 'opencode (Go)',
  tavily: 'Tavily',
  deepgram: 'Deepgram',
};

// Provider validation endpoints — lightweight "list models" calls that cost nothing
const PROVIDER_VALIDATION: Record<string, {
  url: (key: string) => string;
  headers: (key: string) => Record<string, string>;
  method?: 'GET' | 'POST';
  body?: (key: string) => string;
}> = {
  google: {
    // Send the key via the x-goog-api-key header rather than `?key=` in the URL
    // so it can't leak into logs (the URL is logged elsewhere on error).
    url: () => 'https://generativelanguage.googleapis.com/v1beta/models',
    headers: (key) => ({ 'x-goog-api-key': key }),
  },
  openai: {
    url: () => 'https://api.openai.com/v1/models',
    headers: (key) => ({ 'Authorization': `Bearer ${key}` }),
  },
  anthropic: {
    url: () => 'https://api.anthropic.com/v1/models',
    headers: (key) => ({
      'x-api-key': key,
      'anthropic-version': '2023-06-01',
    }),
  },
  xai: {
    url: () => 'https://api.x.ai/v1/models',
    headers: (key) => ({ 'Authorization': `Bearer ${key}` }),
  },
  openrouter: {
    url: () => 'https://openrouter.ai/api/v1/auth/key',
    headers: (key) => ({ 'Authorization': `Bearer ${key}` }),
  },
  // opencode Zen/Go account key — /zen/v1/models lists the catalog for a valid
  // key (401 "Invalid API key" for a bad one). One key covers both providers.
  opencode: {
    url: () => 'https://opencode.ai/zen/v1/models',
    headers: (key) => ({ 'Authorization': `Bearer ${key}` }),
  },
  tavily: {
    url: () => 'https://api.tavily.com/search',
    headers: (key) => ({ 'Authorization': `Bearer ${key}`, 'Content-Type': 'application/json' }),
    method: 'POST',
    body: () => JSON.stringify({ query: 'test', max_results: 1 }),
  },
  deepgram: {
    // /v1/projects requires only the key — cheapest "is this key valid" probe.
    url: () => 'https://api.deepgram.com/v1/projects',
    headers: (key) => ({ 'Authorization': `Token ${key}` }),
  },
};

// Returns null on success, or an error message string on failure.
async function validateProviderKey(providerId: string, apiKey: string): Promise<string | null> {
  const config = PROVIDER_VALIDATION[providerId];
  if (!config) {
    return null;
  }

  try {
    const url = config.url(apiKey);
    const headers = config.headers(apiKey);
    const method = config.method || 'GET';

    const res = await axios({
      method,
      url,
      headers,
      data: config.body ? config.body(apiKey) : undefined,
      timeout: VALIDATION_TIMEOUT_MS,
      validateStatus: () => true,
    });

    if (res.status >= 200 && res.status < 300) {
      return null;
    }

    const providerName = PROVIDER_NAMES[providerId] || providerId;

    if (res.status === 401 || res.status === 403) {
      return `Invalid API key for ${providerName}`;
    }
    if (res.status === 429) {
      return `${providerName} rate limit reached. Try again in a moment.`;
    }

    // Log only the status, never res.data: a provider that echoes the key in
    // its error body would otherwise leak the API key into logs.
    log.warn(`${providerName} key validation returned ${res.status}`);
    return `Invalid API key for ${providerName}`;
  } catch (err) {
    const errMsg = (err as Error).message || '';
    const providerName = PROVIDER_NAMES[providerId] || providerId;

    if (/timeout|ETIMEDOUT/i.test(errMsg)) {
      return `Could not verify key - ${providerName} took too long to respond. Try again.`;
    }
    if (/ECONNREFUSED|ENOTFOUND|network/i.test(errMsg)) {
      return `Could not reach ${providerName}. Check your internet connection.`;
    }

    log.warn(`${providerName} key validation error:`, errMsg);
    return `Could not verify key for ${providerName}. Try again.`;
  }
}

// A subscription only entitles a SUBSET of a provider's models (e.g. opencode
// reports ~8 openai models for a ChatGPT sub vs ~40 for an API key), and
// Copilot's catalog doesn't exist at all until authed. opencode's live
// /config/providers reflects exactly the entitled set once the token is present,
// so we read the model lists from there rather than the static map. One call
// returns every provider; we index it by id. Best-effort: {} if no server is up.
const fetchLiveModelsByProvider = async (): Promise<Record<string, string[]>> => {
  const session = getAnySessionWithClient();
  if (!session?.client) return {};
  try {
    const resp: any = await (session.client as any).config.providers();
    const data = resp?.data ?? resp;
    const list = Array.isArray(data?.providers) ? data.providers : (Array.isArray(data) ? data : []);
    const out: Record<string, string[]> = {};
    for (const p of list) {
      if (p?.id && p?.models) out[p.id] = Object.keys(p.models);
    }
    return out;
  } catch (err) {
    log.warn(`Could not fetch live provider models: ${(err as Error)?.message || err}`);
    return {};
  }
};

// opencode Zen/Go are opencode's first-party gateway, with DYNAMIC catalogs:
// keyless, /config/providers lists only the free (cost-0) Zen models; once a key
// is set the boot picks up OPENCODE_API_KEY and it expands to the full Zen catalog
// plus the opencode-go provider. We mirror that live list and flag free models by
// cost (input===0 && output===0) so the picker can split Free/Paid sections and
// offer the keyless free models even with no key saved.
const readOpencodeCatalog = async (username?: string): Promise<OpencodeCatalog> => {
  const session = getAnySessionWithClient();
  // No warm session (e.g. cold start) — serve the last good catalog from cache
  // so the picker still gets the full Zen/Go instead of losing it to the race.
  if (!session?.client) return readCatalogCache(username) ?? {};
  try {
    const resp: any = await (session.client as any).config.providers();
    const data = resp?.data ?? resp;
    const list = Array.isArray(data?.providers) ? data.providers : (Array.isArray(data) ? data : []);
    const out: OpencodeCatalog = {};
    for (const p of list) {
      if ((p?.id === 'opencode' || p?.id === 'opencode-go') && p?.models) {
        const models = Object.keys(p.models);
        const free = models.filter((mid) => {
          const c = p.models[mid]?.cost;
          return c && c.input === 0 && c.output === 0;
        });
        // Read ground-truth capabilities from the live catalog (SDK Model.capabilities).
        // Only emit an entry for models that reason or take image input — anything
        // else stays badge-less, matching how first-party cloud models render.
        const caps: Record<string, OpencodeModelCaps> = {};
        for (const mid of models) {
          const c = p.models[mid]?.capabilities;
          const thinking = !!c?.reasoning;
          const vision = !!c?.input?.image;
          if (thinking || vision) caps[mid] = { tools: false, vision, thinking, audio: false };
        }
        out[p.id] = { models, free, caps };
      }
    }
    // Persist the last good catalog so the next cold start serves it instantly.
    if (Object.keys(out).length > 0) writeCatalogCache(username, out);
    return out;
  } catch (err) {
    log.warn(`Could not fetch opencode catalog: ${(err as Error)?.message || err}`);
    return readCatalogCache(username) ?? {};
  }
};

// The catalog every caller sees (picker + channels): deprecated models removed, Free in auto-pick order.
const fetchOpencodeCatalog = async (username?: string): Promise<OpencodeCatalog> => {
  const raw = await readOpencodeCatalog(username);
  const out: OpencodeCatalog = {};
  for (const [pid, e] of Object.entries(raw)) {
    const deprecated = isDeprecatedOpencodeModel(pid);
    out[pid] = { ...e, models: e.models.filter((id) => !deprecated(id)), free: orderFreeModels(e.free, deprecated) };
  }
  return out;
};

// The keyless opencode Free models, same rule the picker uses: the live catalog's
// cost-0 models, else the static fallback. Channels default to the first one when
// no chat key is saved, exactly like the desktop's fresh-install preselect.
export const getOpencodeFreeModels = async (username?: string | null): Promise<string[]> => {
  const free = (await fetchOpencodeCatalog(username ?? undefined)).opencode?.free;
  return free?.length ? free : opencodeFreeFallback();
};

// Rich per-model metadata sent to the picker for the hover-card details panel.
export interface ModelDetail {
  name: string;
  description?: string;
  reasoning: boolean;
  effort: string[];
  vision: boolean;
  pdf: boolean;
  toolCall: boolean;
  contextLimit: number | null;
  outputLimit: number | null;
  knowledge?: string;
  releaseDate?: string;
  cost?: { input?: number; output?: number };
}

// Build the picker payload for a provider straight from the on-disk models.dev
// catalog: chat-model ids + capability badges + effort levels + hover-card
// details. One source of truth, so newly-released models self-describe with zero
// hand-maintenance. Returns null when the catalog has no chat models for the id.
const buildCatalogPayload = (providerId: string): {
  models: string[];
  modelCapabilities: Record<string, OpencodeModelCaps>;
  modelEffortLevels: Record<string, string[]>;
  modelDetails: Record<string, ModelDetail>;
} | null => {
  const models = getCatalogChatModels(providerId);
  if (!models.length) return null;
  const modelCapabilities: Record<string, OpencodeModelCaps> = {};
  const modelEffortLevels: Record<string, string[]> = {};
  const modelDetails: Record<string, ModelDetail> = {};
  for (const m of models) {
    // Mirror the first-party cloud convention: tools/audio are suppressed (every
    // cloud chat model supports tools, so no badge), only reasoning + vision badge.
    if (m.reasoning || m.vision) {
      modelCapabilities[m.id] = { tools: false, vision: m.vision, thinking: m.reasoning, audio: false };
    }
    if (m.effort.length) modelEffortLevels[m.id] = m.effort;
    modelDetails[m.id] = {
      name: m.name, description: m.description, reasoning: m.reasoning, effort: m.effort,
      vision: m.vision, pdf: m.pdf, toolCall: m.toolCall,
      contextLimit: m.contextLimit, outputLimit: m.outputLimit,
      knowledge: m.knowledge, releaseDate: m.releaseDate, cost: m.cost,
    };
  }
  return { models: models.map((m) => m.id), modelCapabilities, modelEffortLevels, modelDetails };
};

export const getProvidersRoute = async (_req: FastifyRequest, reply: FastifyReply) => {
  const username = (_req as any).authUser?.slug;
  // A connected OAuth subscription authorizes a provider just like an API key, so
  // the picker should treat openai/xai as configured even with no key saved.
  const connectedSubs = new Set(getConnectedSubscriptionIds(username));

  // Entitled models for a connected sub: prefer the list captured + stored at
  // connect time (reliable, no live server needed). Only if that's somehow empty
  // do we fall back to a live /config/providers fetch (needs a running session).
  let liveModels: Record<string, string[]> | null = null;
  const subModels = async (id: string): Promise<string[]> => {
    const stored = getSubscriptionModels(id, username);
    if (stored.length) return stored;
    if (liveModels === null) liveModels = await fetchLiveModelsByProvider();
    return liveModels[id] ?? [];
  };

  // hasKey stays true ONLY for a real API key — overloading it would make the
  // API-key card show a phantom masked key when only a subscription is connected.
  // A connected subscription is surfaced via the separate hasSubscription flag;
  // when present, we attach the entitled model list so the picker can show the
  // "(sub)" variant with exactly the models that work on the plan.
  const providers: any[] = await Promise.all(
    getStoredProviders(username)
      // opencode is surfaced separately below (as opencode Zen + Go with dynamic
      // models + a free/paid split), so exclude it from the plain API-key list.
      .filter((provider) => provider.id !== 'opencode')
      .map(async (provider) => {
      const hasSubscription = connectedSubs.has(provider.id);
      // Surface the FULL models.dev catalog for any keyed provider — featured
      // (openai/anthropic/google/xai/openrouter) and long-tail alike — with
      // per-model capability badges, effort levels, and hover-card details. Gated
      // on hasKey so keyless providers stay out of the picker. A connected
      // subscription overrides the model list with the plan's entitled subset.
      const catalog = provider.hasKey ? buildCatalogPayload(provider.id) : null;
      return {
        ...provider,
        name: PROVIDER_NAMES[provider.id] || getCatalogProvider(provider.id)?.name || provider.id,
        logo: providerLogoUrl(provider.id),
        ...(catalog ?? {}),
        hasSubscription,
        ...(hasSubscription && { models: await subModels(provider.id) }),
      };
    }),
  );

  // github-copilot is OAuth-only (not an API-key provider), so it surfaces solely
  // when a subscription is connected, with its entitled models.
  if (connectedSubs.has('github-copilot')) {
    const copilotModels = await subModels('github-copilot');
    providers.push({
      id: 'github-copilot',
      name: 'GitHub Copilot',
      hasKey: false,
      hasSubscription: true,
      models: copilotModels,
      modelEffortLevels: getProviderEffortLevels('github-copilot', copilotModels),
    });
  }

  // Saved local endpoints (Ollama etc.) surface as keyless providers — hasKey
  // true so model pickers treat them as configured, isLocal + models so the
  // frontend can render their dynamic model lists.
  const localProviders = listLocalEndpoints(username).map((endpoint) => ({
    id: endpoint.id,
    name: endpoint.name,
    hasKey: true,
    savedAt: endpoint.savedAt,
    isLocal: true,
    models: endpoint.models.map((model) => model.id),
    // Detected per-model capabilities — lets pickers badge what each local
    // model can actually do instead of implying full parity.
    modelCapabilities: Object.fromEntries(endpoint.models.map((model) => [
      model.id,
      { tools: model.toolCall, vision: model.vision, thinking: model.thinking, audio: model.audio },
    ])),
  }));

  // opencode Zen/Go — first-party gateway. Always surface whatever the live boot
  // catalog reports (free cost-0 models are listed + usable keyless; the full
  // catalog + the opencode-go provider appear once a key is saved). freeModels
  // lets the picker show a "Free" section and an always-available free group.
  const opencodeCatalog = await fetchOpencodeCatalog(username);
  // .some(id===) alone is wrong: getStoredProviders lists ALL valid providers
  // (each with a hasKey flag), so opencode is always present — must check hasKey,
  // else the Keys card shows a phantom masked key + "Connected" with nothing saved.
  const hasOpencodeKey = getStoredProviders(username).some((p) => p.id === 'opencode' && p.hasKey);
  const opencodeProviders: any[] = [];
  for (const pid of ['opencode', 'opencode-go'] as const) {
    const entry = opencodeCatalog[pid];
    if (!entry || entry.models.length === 0) continue;
    // Without a saved opencode key the paid (Zen) models are unusable, so don't
    // return them at all — only the free, keyless models. With a key, send the full catalog.
    const models = hasOpencodeKey ? entry.models : entry.free;
    if (models.length === 0) continue;
    opencodeProviders.push({
      id: pid,
      name: PROVIDER_NAMES[pid] || pid,
      hasKey: hasOpencodeKey,
      models,
      freeModels: entry.free,
      modelCapabilities: entry.caps ?? {},
      modelEffortLevels: getProviderEffortLevels(pid, models),
    });
  }

  // The free group must ALWAYS be reachable (zero-setup keyless models). If the
  // live catalog had no `opencode` entry — no session warm, or the fetch failed —
  // synthesize one from the static free list so the picker can still render it.
  if (!opencodeProviders.some((p) => p.id === 'opencode')) {
    opencodeProviders.unshift({
      id: 'opencode',
      name: PROVIDER_NAMES.opencode,
      hasKey: hasOpencodeKey,
      models: opencodeFreeFallback(),
      freeModels: opencodeFreeFallback(),
    });
  }

  return reply.send({ providers: [...providers, ...localProviders, ...opencodeProviders] });
};

interface SaveKeyParams {
  id: string;
}

interface SaveKeyBody {
  apiKey: string;
}

// Providers already surfaced as built-in rows in the Keys UI — the "Connect a
// provider" picker marks these `featured` so the frontend can skip them.
const FEATURED_PROVIDER_IDS = new Set([
  'openai', 'anthropic', 'google', 'xai', 'openrouter', 'opencode', 'opencode-go', 'tavily', 'deepgram',
]);

// The full opencode provider catalog (models.dev) for the "Connect a provider"
// picker: every provider opencode can route to, with display name + whether the
// user already has a key + whether it's a built-in featured row.
export const getProviderCatalogRoute = async (req: FastifyRequest, reply: FastifyReply) => {
  const username = (req as any).authUser?.slug;
  const providers = listCatalogProviders().map((provider) => ({
    id: provider.id,
    name: provider.name,
    hasKey: !!getProviderKey(provider.id, username),
    featured: FEATURED_PROVIDER_IDS.has(provider.id),
    logo: providerLogoUrl(provider.id),
  }));
  return reply.send({ providers });
};

export const saveProviderKeyRoute = async (
  req: FastifyRequest<{ Params: SaveKeyParams; Body: SaveKeyBody }>,
  reply: FastifyReply
) => {
  const { id } = req.params;
  const { apiKey } = req.body;

  if (!isValidProvider(id)) {
    return reply.code(400).send({ error: `Invalid provider: "${id}"` });
  }

  if (!apiKey || typeof apiKey !== 'string' || !apiKey.trim()) {
    return reply.code(400).send({ error: 'API key is required' });
  }

  // A connected subscription owns this provider's credential slot — refuse the
  // key so the two can't fight. The UI also disables the field, this is defense.
  const slug = (req as any).authUser?.slug;
  if (isSubscriptionConnected(id, slug)) {
    return reply.code(409).send({
      error: `${PROVIDER_NAMES[id] || id} is connected via subscription. Disconnect it first to use an API key.`,
    });
  }

  const validationError = await validateProviderKey(id, apiKey.trim());
  if (validationError) {
    return reply.code(400).send({ error: validationError });
  }

  // Key is valid — save it and register with OpenCode on ALL running sessions
  const username = (req as any).authUser?.slug;
  saveProviderKey(id, apiKey.trim(), username);

  for (const [, sessionState] of globalState.sessions) {
    if (sessionState.client && !TOOL_KEY_IDS.has(id)) {
      try {
        await authenticate(sessionState, id, apiKey.trim());
        log.info(`Authenticated ${id} on session ${sessionState.sessionId}`);
      } catch (err) {
        log.error(`authenticate() failed for ${id} on session ${sessionState.sessionId}:`, err);
      }
    }
  }

  // The pre-warmed boot server froze its provider env vars at spawn time, so a
  // key saved now can't reach it: an empty OPENROUTER_API_KEY (baked when no
  // OpenRouter key existed) shadows the runtime auth.set above, and a running
  // process's env can't be changed. Tear down the UNADOPTED boot server only —
  // it holds no user data — so the next chat spawns a fresh server that picks up
  // the new key. claimBootSession atomically removes it from the adoptable pool
  // (returns nothing once a chat has adopted it), so active sessions are never
  // touched and keep their data; they already got the best-effort auth.set above.
  const bootSession = BACKEND_ONLY_KEY_IDS.has(id) ? undefined : claimBootSession();
  if (bootSession) {
    try {
      await stopSession(bootSession.sessionId);
      log.info(`Invalidated pre-warmed boot server after ${id} key save so it respawns with the new key`);
    } catch (err) {
      log.error(`Failed to invalidate boot server after ${id} key save:`, err);
    }
  }

  // opencode's model list comes from the LIVE catalog (fetchOpencodeCatalog needs
  // a running session). The boot was just torn down, so re-warm it now — with the
  // key in env its /config/providers expands to the full Zen + Go catalog, and
  // getProvidersRoute can surface it immediately instead of only after the next
  // chat. Other providers use the static map and need no live server, so skip.
  if (id === 'opencode') {
    const userId = (req as any).authUser?.id as string | undefined;
    if (userId && username) {
      try { await performStart(userId, username); }
      catch (err) { log.error(`re-warm boot after opencode key save failed: ${(err as Error)?.message || err}`); }
    }
  }

  const providers = getStoredProviders(username);
  const provider = providers.find((provider) => provider.id === id);

  return reply.send({
    success: true,
    provider: {
      ...provider,
      name: PROVIDER_NAMES[id] || id,
    },
  });
};

export const deleteProviderKeyRoute = async (
  req: FastifyRequest<{ Params: SaveKeyParams }>,
  reply: FastifyReply
) => {
  const { id } = req.params;

  if (!isValidProvider(id)) {
    return reply.code(400).send({ error: `Invalid provider: "${id}"` });
  }

  const username = (req as any).authUser?.slug;
  const deleted = deleteProviderKey(id, username);

  if (!deleted) {
    return reply.code(404).send({ error: `No key found for "${id}"` });
  }

  // Crux's own store is now clear, but opencode persisted the same key into its
  // auth.json (saveProviderKeyRoute calls auth.set, which writes there). Without
  // removing it the boot would keep reading the credential from disk after the
  // user "deleted" it. Drop the on-disk api-key entry too (OAuth tokens untouched).
  removeProviderFromAuthJson(id);

  // The pre-warmed boot server froze OPENCODE_API_KEY (and the others) into its
  // env at spawn, so it'd keep using the deleted key until it respawns. Tear down
  // the UNADOPTED boot only — active chats keep their env — so the next spawn runs
  // key-free. (Mirrors saveProviderKeyRoute's invalidation.)
  const bootSession = BACKEND_ONLY_KEY_IDS.has(id) ? undefined : claimBootSession();
  if (bootSession) {
    try {
      await stopSession(bootSession.sessionId);
      log.info(`Invalidated pre-warmed boot server after ${id} key delete so it respawns key-free`);
    } catch (err) {
      log.error(`Failed to invalidate boot server after ${id} key delete:`, err);
    }
  }

  // opencode's catalog is live (needs a running session). Re-warm now — key-free,
  // /config/providers collapses back to the free-only Zen catalog — so the picker
  // reflects the keyless state immediately (and the "Free" group stays populated
  // from the live list, not just the static fallback).
  if (id === 'opencode') {
    const userId = (req as any).authUser?.id as string | undefined;
    if (userId && username) {
      try { await performStart(userId, username); }
      catch (err) { log.error(`re-warm boot after opencode key delete failed: ${(err as Error)?.message || err}`); }
    }
  }

  return reply.send({ success: true });
};
