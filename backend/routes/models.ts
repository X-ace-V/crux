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
import { globalState } from '../state.js';
import { createLogger } from '../utils/logger.js';

const log = createLogger('MODELS');

const PROVIDER_NAMES: Record<string, string> = {
  openai: 'Open AI',
  anthropic: 'Anthropic',
  google: 'Google',
  deepseek: 'Deepseek',
  moonshot: 'Moonshot AI',
  zai: 'Z.AI',
  minimax: 'Minimax',
  grok: 'Grok',
  qwen: 'Qwen',
  groq: 'Groq',
  openrouter: 'OpenRouter',
  tavily: 'Tavily',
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
  deepseek: {
    url: () => 'https://api.deepseek.com/v1/models',
    headers: (key) => ({ 'Authorization': `Bearer ${key}` }),
  },
  moonshot: {
    url: () => 'https://api.moonshot.cn/v1/models',
    headers: (key) => ({ 'Authorization': `Bearer ${key}` }),
  },
  zai: {
    url: () => 'https://open.bigmodel.cn/api/paas/v4/models',
    headers: (key) => ({ 'Authorization': `Bearer ${key}` }),
  },
  minimax: {
    url: () => 'https://api.minimax.chat/v1/models',
    headers: (key) => ({ 'Authorization': `Bearer ${key}` }),
  },
  grok: {
    url: () => 'https://api.x.ai/v1/models',
    headers: (key) => ({ 'Authorization': `Bearer ${key}` }),
  },
  qwen: {
    url: () => 'https://dashscope.aliyuncs.com/compatible-mode/v1/models',
    headers: (key) => ({ 'Authorization': `Bearer ${key}` }),
  },
  groq: {
    url: () => 'https://api.groq.com/openai/v1/models',
    headers: (key) => ({ 'Authorization': `Bearer ${key}` }),
  },
  openrouter: {
    url: () => 'https://openrouter.ai/api/v1/models',
    headers: (key) => ({ 'Authorization': `Bearer ${key}` }),
  },
  tavily: {
    url: () => 'https://api.tavily.com/search',
    headers: (key) => ({ 'Authorization': `Bearer ${key}`, 'Content-Type': 'application/json' }),
    method: 'POST',
    body: () => JSON.stringify({ query: 'test', max_results: 1 }),
  },
};

/**
 * Validate an API key by making a real HTTP call to the provider's models endpoint.
 * Returns null on success, or an error message string on failure.
 */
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
      timeout: 10000,
      validateStatus: () => true,
    });

    if (res.status >= 200 && res.status < 300) {
      return null;
    }

    if (res.status === 401 || res.status === 403) {
      return `Invalid API key for ${PROVIDER_NAMES[providerId] || providerId}`;
    }

    const body = typeof res.data === 'string' ? res.data : JSON.stringify(res.data || '');
    return `${PROVIDER_NAMES[providerId] || providerId} returned ${res.status}: ${body.slice(0, 200)}`;
  } catch (err) {
    return `Failed to reach ${PROVIDER_NAMES[providerId] || providerId}: ${(err as Error).message}`;
  }
}

export const getProvidersRoute = async (_req: FastifyRequest, reply: FastifyReply) => {
  const username = (_req as any).authUser?.slug;
  const providers = getStoredProviders(username).map((p) => ({
    ...p,
    name: PROVIDER_NAMES[p.id] || p.id,
  }));

  return reply.send({ providers });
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

  // Validate by making a real API call to the provider
  const validationError = await validateProviderKey(id, apiKey.trim());
  if (validationError) {
    return reply.code(400).send({ error: validationError });
  }

  // Key is valid — save it and register with OpenCode on ALL running sessions
  const username = (req as any).authUser?.slug;
  saveProviderKey(id, apiKey.trim(), username);

  for (const [, ss] of globalState.sessions) {
    if (ss.client) {
      try {
        await authenticate(ss, id, apiKey.trim());
        log.info(`Authenticated ${id} on session ${ss.sessionId}`);
      } catch (err) {
        log.error(`authenticate() failed for ${id} on session ${ss.sessionId}:`, err);
      }
    }
  }

  const providers = getStoredProviders(username);
  const provider = providers.find((p) => p.id === id);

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
