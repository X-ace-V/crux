// services/storage/localEndpoints.ts
// Per-user persistence for local LLM endpoints (Ollama, LM Studio, ...).
// Each saved endpoint becomes an opencode provider — its `id` doubles as the
// provider id sent in chat requests and injected into OPENCODE_CONFIG_CONTENT.

import { getUserPaths } from '../../config.js';
import { safeReadJSON, safeWriteJSON } from './storage.js';
import { PROVIDER_MODEL_MAP } from '../../config/modelConfig.js';
import type { LocalEndpointKind, LocalModelInfo } from '../providers/localModels.js';
import { createLogger } from '../../utils/logger.js';

const log = createLogger('LOCAL_ENDPOINTS');

export interface LocalEndpoint {
  id: string;
  name: string;
  baseUrl: string;
  kind: LocalEndpointKind;
  models: LocalModelInfo[];
  savedAt: string;
  lastSeenAt?: string;
}

type LocalEndpointsData = Record<string, LocalEndpoint>;

const getLocalEndpointsPath = (username?: string): string => {
  if (!username) throw new Error('username is required for per-user storage');
  return getUserPaths(username).localEndpointsPath;
};

const loadEndpoints = (username?: string): LocalEndpointsData => {
  if (!username) return {};
  return safeReadJSON<LocalEndpointsData>(getLocalEndpointsPath(username), {});
};

const saveEndpoints = (data: LocalEndpointsData, username: string): void => {
  safeWriteJSON(getLocalEndpointsPath(username), data);
};

export const listLocalEndpoints = (username?: string): LocalEndpoint[] => {
  return Object.values(loadEndpoints(username));
};

export const getLocalEndpoint = (id: string, username?: string): LocalEndpoint | null => {
  return loadEndpoints(username)[id] ?? null;
};

/** True when the provider id in a chat request refers to a saved local endpoint. */
export const isLocalProvider = (providerId: string, username?: string): boolean => {
  return !!loadEndpoints(username)[providerId];
};

// Friendly ids when free ('ollama' beats 'local-127-0-0-1-11434' in a model
// picker), but never one that shadows a cloud provider id. Computed lazily —
// modelConfig imports this module back, so touching PROVIDER_MODEL_MAP at
// module-eval time would hit the circular-import TDZ.
const reservedProviderIds = (): Set<string> => new Set(Object.keys(PROVIDER_MODEL_MAP));

const DEFAULT_ID_BY_KIND: Record<LocalEndpointKind, string> = {
  ollama: 'ollama',
  lmstudio: 'lmstudio',
  llamacpp: 'llamacpp',
  'openai-compatible': 'local',
};

const generateEndpointId = (kind: LocalEndpointKind, baseUrl: string, existing: LocalEndpointsData): string => {
  const reserved = reservedProviderIds();
  const preferred = DEFAULT_ID_BY_KIND[kind];
  if (!existing[preferred] && !reserved.has(preferred)) return preferred;

  let hostSlug: string;
  try {
    const parsed = new URL(baseUrl);
    hostSlug = `${parsed.hostname}-${parsed.port}`.replace(/[^a-zA-Z0-9-]/g, '-');
  } catch {
    hostSlug = baseUrl.replace(/[^a-zA-Z0-9-]/g, '-');
  }
  let candidate = `${preferred}-${hostSlug}`;
  let counter = 2;
  while (existing[candidate] || reserved.has(candidate)) {
    candidate = `${preferred}-${hostSlug}-${counter++}`;
  }
  return candidate;
};

const DEFAULT_NAME_BY_KIND: Record<LocalEndpointKind, string> = {
  ollama: 'Ollama (Local)',
  lmstudio: 'LM Studio (Local)',
  llamacpp: 'llama.cpp (Local)',
  'openai-compatible': 'Local Model Server',
};

export const addLocalEndpoint = (
  username: string,
  endpoint: { baseUrl: string; kind: LocalEndpointKind; models: LocalModelInfo[]; name?: string },
): LocalEndpoint => {
  const data = loadEndpoints(username);

  // Re-adding the same base URL updates in place — scan + manual entry of the
  // same server must not create duplicate providers.
  const existing = Object.values(data).find((entry) => entry.baseUrl === endpoint.baseUrl);
  if (existing) {
    existing.kind = endpoint.kind;
    existing.models = endpoint.models;
    existing.lastSeenAt = new Date().toISOString();
    if (endpoint.name) existing.name = endpoint.name;
    saveEndpoints(data, username);
    log.info(`Updated local endpoint ${existing.id} (${existing.baseUrl}, ${existing.models.length} models)`);
    return existing;
  }

  const id = generateEndpointId(endpoint.kind, endpoint.baseUrl, data);
  const saved: LocalEndpoint = {
    id,
    name: endpoint.name || DEFAULT_NAME_BY_KIND[endpoint.kind],
    baseUrl: endpoint.baseUrl,
    kind: endpoint.kind,
    models: endpoint.models,
    savedAt: new Date().toISOString(),
    lastSeenAt: new Date().toISOString(),
  };
  data[id] = saved;
  saveEndpoints(data, username);
  log.info(`Added local endpoint ${id} (${saved.baseUrl}, ${saved.models.length} models)`);
  return saved;
};

export const updateLocalEndpointModels = (
  id: string,
  models: LocalModelInfo[],
  username: string,
): LocalEndpoint | null => {
  const data = loadEndpoints(username);
  const endpoint = data[id];
  if (!endpoint) return null;
  endpoint.models = models;
  endpoint.lastSeenAt = new Date().toISOString();
  saveEndpoints(data, username);
  return endpoint;
};

export const deleteLocalEndpoint = (id: string, username: string): boolean => {
  const data = loadEndpoints(username);
  if (!data[id]) return false;
  delete data[id];
  saveEndpoints(data, username);
  log.info(`Deleted local endpoint ${id}`);
  return true;
};
