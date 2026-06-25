// routes/models.ts

import type { FastifyRequest, FastifyReply } from 'fastify';
import axios from 'axios';
import {
  getStoredProviders,
  isValidProvider,
  saveProviderKey,
  deleteProviderKey,
} from '../services/storage/apiKeys.js';
import { authenticate } from '../services/session/opencode.js';
import { claimBootSession, stopSession, getAnySessionWithClient } from '../services/session/sessionManager.js';
import { listLocalEndpoints } from '../services/storage/localEndpoints.js';
import { getConnectedSubscriptionIds, isSubscriptionConnected, getSubscriptionModels } from '../services/storage/subscriptions.js';
import { globalState } from '../state.js';
import { createLogger } from '../utils/logger.js';

const log = createLogger('MODELS');

// ── Timing ──
const VALIDATION_TIMEOUT_MS = 10_000;

const PROVIDER_NAMES: Record<string, string> = {
  openai: 'Open AI',
  anthropic: 'Anthropic',
  google: 'Google',
  xai: 'Grok',
  openrouter: 'OpenRouter',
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
    url: (key) => `https://generativelanguage.googleapis.com/v1beta/models?key=${key}`,
    headers: () => ({}),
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

    log.warn(`${providerName} key validation returned ${res.status}:`, res.data);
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
    getStoredProviders(username).map(async (provider) => {
      const hasSubscription = connectedSubs.has(provider.id);
      return {
        ...provider,
        name: PROVIDER_NAMES[provider.id] || provider.id,
        hasSubscription,
        ...(hasSubscription && { models: await subModels(provider.id) }),
      };
    }),
  );

  // github-copilot is OAuth-only (not an API-key provider), so it surfaces solely
  // when a subscription is connected, with its entitled models.
  if (connectedSubs.has('github-copilot')) {
    providers.push({
      id: 'github-copilot',
      name: 'GitHub Copilot',
      hasKey: false,
      hasSubscription: true,
      models: await subModels('github-copilot'),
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

  return reply.send({ providers: [...providers, ...localProviders] });
};

interface SaveKeyParams {
  id: string;
}

interface SaveKeyBody {
  apiKey: string;
}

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
    if (sessionState.client) {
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
  const bootSession = claimBootSession();
  if (bootSession) {
    try {
      await stopSession(bootSession.sessionId);
      log.info(`Invalidated pre-warmed boot server after ${id} key save so it respawns with the new key`);
    } catch (err) {
      log.error(`Failed to invalidate boot server after ${id} key save:`, err);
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

  return reply.send({ success: true });
};
