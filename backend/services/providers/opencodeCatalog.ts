// services/providers/opencodeCatalog.ts
// Reads the models.dev provider catalog that the opencode binary caches on disk
// (models.json, ~2MB) — the authoritative list of EVERY provider
// opencode can route to: id, display name, and the env var its API key maps to.
// We surface it so users can connect any provider, not just the built-in featured
// set. opencode runs with our isolated XDG_CACHE_HOME, so it writes the catalog to
// the private path getOpencodeCatalogPath() returns here.

import fs from 'fs';
import { createLogger } from '../../utils/logger.js';
import { getOpencodeCatalogPath } from '../session/opencodeRuntime.js';

const log = createLogger('OPENCODE_CATALOG');

// Per-model metadata distilled from the models.dev entry. Everything the picker
// needs to badge a model and render its hover-card details comes from here, so
// nothing has to be hand-maintained per model.
export interface CatalogModel {
  id: string;
  name: string;
  description?: string;
  /** Extended-thinking / reasoning model. */
  reasoning: boolean;
  /** reasoning_options effort enum (e.g. ['low','medium','high','xhigh','max']). */
  effort: string[];
  /** Accepts image input (modalities.input includes 'image'). */
  vision: boolean;
  /** Accepts pdf input. */
  pdf: boolean;
  /** Accepts audio input. */
  audio: boolean;
  toolCall: boolean;
  contextLimit: number | null;
  outputLimit: number | null;
  /** Training-knowledge cutoff (e.g. '2026-01'). */
  knowledge?: string;
  releaseDate?: string;
  /** Per-1M-token pricing when the catalog carries it. */
  cost?: { input?: number; output?: number };
  /** Conversational model — takes text in and produces text out. Excludes
   *  embeddings, image generators, and TTS so the picker only lists chat models. */
  chat: boolean;
  /** models.dev flags this model as deprecated (status === 'deprecated'). */
  deprecated: boolean;
}

export interface CatalogProvider {
  id: string;
  name: string;
  /** Env var name(s) the provider's API key maps to (e.g. ['COHERE_API_KEY']). */
  env: string[];
  /** Model ids the provider exposes (the keys of its `models` map). */
  modelIds: string[];
  /** Full per-model metadata, keyed by model id. */
  models: Record<string, CatalogModel>;
}

const catalogPath = (): string => getOpencodeCatalogPath();

// Keyed on mtime so the ~2MB catalog is parsed once and re-read only when opencode
// refreshes it on disk.
let cache: { mtimeMs: number; byId: Map<string, CatalogProvider> } | null = null;

const asStringArray = (v: unknown): string[] =>
  Array.isArray(v) ? v.filter((e): e is string => typeof e === 'string') : [];

// Distill one models.dev model entry into the fields the picker/hover-card need.
const parseModel = (id: string, entry: unknown): CatalogModel => {
  const m = (entry ?? {}) as Record<string, any>;
  const input = asStringArray(m?.modalities?.input);
  const output = asStringArray(m?.modalities?.output);
  const effort = (Array.isArray(m?.reasoning_options) ? m.reasoning_options : [])
    .find((o: any) => o?.type === 'effort')?.values;
  const cost = m?.cost && typeof m.cost === 'object'
    ? { input: typeof m.cost.input === 'number' ? m.cost.input : undefined,
        output: typeof m.cost.output === 'number' ? m.cost.output : undefined }
    : undefined;
  // Conversational = text in AND text out. Excludes embeddings (output
  // 'embedding'), image generators (output 'image'), and TTS (output 'audio').
  // If the catalog omits modalities we assume chat rather than hide the model.
  const chat = (output.length === 0 || output.includes('text'))
    && (input.length === 0 || input.includes('text'));
  return {
    id,
    name: typeof m?.name === 'string' && m.name ? m.name : id,
    description: typeof m?.description === 'string' ? m.description : undefined,
    reasoning: !!m?.reasoning,
    effort: Array.isArray(effort) ? effort.filter((e: unknown): e is string => typeof e === 'string') : [],
    vision: input.includes('image'),
    pdf: input.includes('pdf'),
    audio: input.includes('audio'),
    toolCall: !!m?.tool_call,
    contextLimit: typeof m?.limit?.context === 'number' ? m.limit.context : null,
    outputLimit: typeof m?.limit?.output === 'number' ? m.limit.output : null,
    knowledge: typeof m?.knowledge === 'string' ? m.knowledge : undefined,
    releaseDate: typeof m?.release_date === 'string' ? m.release_date : undefined,
    cost,
    chat,
    deprecated: m?.status === 'deprecated',
  };
};

const load = (): Map<string, CatalogProvider> => {
  try {
    const stat = fs.statSync(catalogPath());
    if (cache && cache.mtimeMs === stat.mtimeMs) return cache.byId;
    const raw = JSON.parse(fs.readFileSync(catalogPath(), 'utf8')) as Record<string, unknown>;
    const byId = new Map<string, CatalogProvider>();
    for (const [id, entry] of Object.entries(raw ?? {})) {
      if (!id || typeof entry !== 'object' || entry === null) continue;
      const provider = entry as { name?: unknown; env?: unknown; models?: unknown };
      const rawModels = provider.models && typeof provider.models === 'object'
        ? (provider.models as Record<string, unknown>) : {};
      const models: Record<string, CatalogModel> = {};
      for (const [modelId, modelEntry] of Object.entries(rawModels)) {
        models[modelId] = parseModel(modelId, modelEntry);
      }
      byId.set(id, {
        id,
        name: typeof provider.name === 'string' && provider.name ? provider.name : id,
        env: Array.isArray(provider.env) ? provider.env.filter((e): e is string => typeof e === 'string') : [],
        modelIds: Object.keys(rawModels),
        models,
      });
    }
    cache = { mtimeMs: stat.mtimeMs, byId };
    return byId;
  } catch (err) {
    if ((err as NodeJS.ErrnoException)?.code !== 'ENOENT') {
      log.warn(`Could not read opencode catalog: ${(err as Error)?.message || err}`);
    }
    return new Map();
  }
};

/** Every provider opencode knows about, sorted by display name. */
export const listCatalogProviders = (): CatalogProvider[] =>
  [...load().values()].sort((a, b) => a.name.localeCompare(b.name));

export const getCatalogProvider = (id: string): CatalogProvider | null => load().get(id) ?? null;

/** True if the id is a provider opencode can route to. */
export const isCatalogProvider = (id: string): boolean => load().has(id);

/** The env var an arbitrary provider's API key should be injected as. */
export const catalogEnvVar = (id: string): string | null => load().get(id)?.env[0] ?? null;

/** Model ids a provider exposes — used to populate the chat model picker for
 *  long-tail providers connected via the catalog. */
export const getCatalogModelIds = (id: string): string[] => load().get(id)?.modelIds ?? [];

/** Full per-model metadata for a provider, restricted to models the picker can
 *  actually use: conversational (text in/out), agentic (tool_call — this app
 *  needs function calling; that also drops TTS/image/embedding models that reject
 *  chat), and not deprecated. Drives the picker's model list, capability badges,
 *  effort selector, and hover-card details from one source. */
export const getCatalogChatModels = (id: string): CatalogModel[] => {
  const provider = load().get(id);
  if (!provider) return [];
  return provider.modelIds
    .map((mid) => provider.models[mid])
    .filter((m): m is CatalogModel => !!m && m.chat && m.toolCall && !m.deprecated);
};

/** Single model's metadata, or null. */
export const getCatalogModel = (providerId: string, modelId: string): CatalogModel | null =>
  load().get(providerId)?.models[modelId] ?? null;
