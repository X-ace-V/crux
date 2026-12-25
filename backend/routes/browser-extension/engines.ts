// routes/browser-extension/engines.ts
import type { FastifyRequest, FastifyReply } from 'fastify';
import { PROVIDER_MODEL_MAP } from '../../config/modelConfig.js';
import { getAllProviderKeys } from '../../services/storage/apiKeys.js';
import { listLocalEndpoints } from '../../services/storage/localEndpoints.js';
import { getCliNameForProvider } from '../../services/browser-extension/cliPreferenceMap.js';
import { getOpencodeFreeModels } from '../models.js';
// GET /agent/engines — providers with stored API keys, local endpoints, then the keyless opencode Free models
export const enginesRoute = async (req: FastifyRequest, reply: FastifyReply) => {
  const username = (req as any).authUser?.slug;
  if (!username) {
    return { engines: [], error: 'Authentication required. Please log in.' };
  }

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

  // Saved local endpoints (Ollama etc.) need no API key — always listed.
  for (const endpoint of listLocalEndpoints(username)) {
    engines.push({
      id: endpoint.id,
      name: endpoint.name,
      providerId: endpoint.id,
      models: endpoint.models.map(model => ({
        id: model.id,
        name: model.id,
      })),
    });
  }

  // Last, so a saved key stays the default pick; with zero keys it is the only engine.
  const freeModels = await getOpencodeFreeModels(username);
  if (freeModels.length) {
    engines.push({
      id: 'opencode',
      name: 'opencode Free',
      providerId: 'opencode',
      models: freeModels.map((id) => ({ id, name: id })),
    });
  }

  return { engines };
};
