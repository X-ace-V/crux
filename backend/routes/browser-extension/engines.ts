// routes/browser-extension/engines.ts
import type { FastifyRequest, FastifyReply } from 'fastify';
import { PROVIDER_MODEL_MAP } from '../../config/modelConfig.js';
import { getAllProviderKeys } from '../../services/storage/apiKeys.js';
import { getCliNameForProvider } from '../../services/browser-extension/cliPreferenceMap.js';
/**
 * GET /agent/engines
 * Returns available AI engines/models for the browser extension.
 * Only includes providers that have stored API keys.
 */
export const enginesRoute = async (req: FastifyRequest, reply: FastifyReply) => {
  const username = (req as any).authUser?.slug;
  if (!username) {
    return { engines: [], error: 'Authentication required. Please log in.' };
  }

  // Get all providers with stored keys for this user
  const storedKeys = getAllProviderKeys(username);
  const configuredProviders = new Set(storedKeys.map(k => k.id));

  const engines: any[] = [];

  for (const [providerId, modelIds] of Object.entries(PROVIDER_MODEL_MAP)) {
    if (!configuredProviders.has(providerId)) continue;

    const cliName = getCliNameForProvider(providerId);

    engines.push({
      id: cliName,
      name: cliName,
      providerId,
      models: modelIds.map(modelId => ({
        id: modelId,
        name: modelId,
      })),
    });
  }

  return { engines };
};
