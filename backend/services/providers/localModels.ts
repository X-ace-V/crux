// services/providers/localModels.ts
// Local LLM endpoint discovery and probing (Ollama, LM Studio, llama.cpp, vLLM).
// Probes /v1/models first — every modern local server speaks the OpenAI shape —
// and falls back to Ollama's native /api/tags for bare Ollama installs.

import axios from 'axios';
import { createLogger } from '../../utils/logger.js';

const log = createLogger('LOCAL_MODELS');

export type LocalEndpointKind = 'ollama' | 'lmstudio' | 'llamacpp' | 'openai-compatible';

export interface LocalModelInfo {
  id: string;
  contextLength?: number;
  toolCall: boolean;
  vision: boolean;
  thinking: boolean;
  audio: boolean;
}

export interface ProbedEndpoint {
  baseUrl: string;
  kind: LocalEndpointKind;
  models: LocalModelInfo[];
}

// ── Scan targets ──
// 11434/11435 Ollama, 1234 LM Studio, 8080 llama.cpp, 8000-8010 vLLM/SGLang/TGI.
const OLLAMA_PORT = 11434;
const SCAN_PORTS = [
  OLLAMA_PORT, 11435, 1234, 8080,
  8000, 8001, 8002, 8003, 8004, 8005, 8006, 8007, 8008, 8009, 8010,
];
const SCAN_HOSTS = ['127.0.0.1'];

// ── Timing ──
const SCAN_PROBE_TIMEOUT_MS = 1500;
const VALIDATE_TIMEOUT_MS = 5000;
const OLLAMA_SHOW_TIMEOUT_MS = 2500;

// Context-length introspection is per-model HTTP round-trips — bound it so an
// instance hosting dozens of models doesn't stall endpoint registration.
const MAX_CONTEXT_LOOKUPS = 16;

// Server may restart with a different context size; advertise a safe floor
// when introspection fails rather than an optimistic ceiling.
export const LOCAL_MODEL_DEFAULT_CONTEXT = 32768;
export const LOCAL_MODEL_DEFAULT_OUTPUT = 8192;

// ── Model classification ──

// Non-chat artifacts that /v1/models and /api/tags list alongside chat models.
const NON_CHAT_MODEL_PATTERN = /embed|embedding|bge-|whisper|tts-|dall-e|rerank|clip|llama-guard|shieldgemma|-safety/i;

// Name-based fallback for servers that can't report capabilities (LM Studio,
// llama.cpp, pre-0.6.4 Ollama). Ollama itself reports ground truth via
// /api/show `capabilities` — always preferred over this list.
const TOOL_CAPABLE_PATTERN = /llama-?3\.[123]|llama-?4|qwen|mistral|mixtral|magistral|devstral|command-?r|hermes|gpt-oss|deepseek|granite|phi-?4|nemotron|functionary|firefunction|kimi|glm-?4|minimax/i;

const isChatModel = (modelId: string): boolean => !NON_CHAT_MODEL_PATTERN.test(modelId);

const supportsTools = (modelId: string): boolean => TOOL_CAPABLE_PATTERN.test(modelId);

// ── URL normalization ──

// Users paste whatever their client uses — full chat URLs, /v1, /api/tags.
// Reduce all of them to the bare scheme://host:port base.
const STRIPPABLE_SUFFIXES = [
  '/v1/chat/completions', '/chat/completions',
  '/v1/models', '/models',
  '/v1/messages', '/responses',
  '/api/chat', '/api/tags', '/api/generate', '/api/version',
  '/v1',
];

export const normalizeBaseUrl = (rawUrl: string): string => {
  let url = rawUrl.trim();
  if (!/^https?:\/\//i.test(url)) url = `http://${url}`;
  url = url.replace(/\/+$/, '');
  for (const suffix of STRIPPABLE_SUFFIXES) {
    if (url.toLowerCase().endsWith(suffix)) {
      url = url.slice(0, -suffix.length).replace(/\/+$/, '');
      break;
    }
  }
  return url;
};

// ── Probes ──

const fetchJson = async (url: string, timeoutMs: number): Promise<any | null> => {
  try {
    const res = await axios.get(url, { timeout: timeoutMs, validateStatus: () => true });
    if (res.status >= 200 && res.status < 300) return res.data;
    return null;
  } catch {
    return null;
  }
};

const listOpenAiModels = async (baseUrl: string, timeoutMs: number): Promise<Array<{ id: string; contextLength?: number }> | null> => {
  const data = await fetchJson(`${baseUrl}/v1/models`, timeoutMs);
  if (!data || !Array.isArray(data.data)) return null;
  return data.data
    .filter((entry: any) => typeof entry?.id === 'string')
    .map((entry: any) => ({
      id: entry.id,
      // vLLM reports max_model_len; LM Studio and some proxies report context_length.
      contextLength: [entry.context_length, entry.max_model_len, entry.max_context_length]
        .find((value: unknown) => typeof value === 'number' && value > 0),
    }));
};

const listOllamaModels = async (baseUrl: string, timeoutMs: number): Promise<string[] | null> => {
  const data = await fetchJson(`${baseUrl}/api/tags`, timeoutMs);
  if (!data || !Array.isArray(data.models)) return null;
  return data.models
    .map((entry: any) => entry?.name)
    .filter((name: unknown): name is string => typeof name === 'string');
};

const detectKind = async (baseUrl: string, timeoutMs: number): Promise<LocalEndpointKind> => {
  // /api/version is Ollama-only; /props is llama.cpp-server-only.
  if (await fetchJson(`${baseUrl}/api/version`, timeoutMs)) return 'ollama';
  let port: string;
  try {
    port = new URL(baseUrl).port;
  } catch {
    port = '';
  }
  if (port === '1234') return 'lmstudio';
  const props = await fetchJson(`${baseUrl}/props`, timeoutMs);
  if (props && typeof props === 'object' && 'default_generation_settings' in props) return 'llamacpp';
  return 'openai-compatible';
};

interface OllamaModelMeta {
  contextLength?: number;
  capabilities?: string[];
}

// Ollama /api/show is the source of truth: `capabilities` lists what the model
// actually supports (completion/tools/vision/thinking/audio — since Ollama
// 0.6.4), and model_info buries context length under an architecture-prefixed
// key (e.g. "llama.context_length").
export const fetchOllamaModelMeta = async (baseUrl: string, modelId: string): Promise<OllamaModelMeta> => {
  try {
    const res = await axios.post(
      `${baseUrl}/api/show`,
      { model: modelId },
      { timeout: OLLAMA_SHOW_TIMEOUT_MS, validateStatus: () => true },
    );
    if (res.status < 200 || res.status >= 300) return {};

    let contextLength: number | undefined;
    const modelInfo = res.data?.model_info;
    if (modelInfo && typeof modelInfo === 'object') {
      for (const [key, value] of Object.entries(modelInfo)) {
        if (key.endsWith('.context_length') && typeof value === 'number' && value > 0) {
          contextLength = value;
          break;
        }
      }
    }
    const capabilities = Array.isArray(res.data?.capabilities) ? res.data.capabilities : undefined;
    return { contextLength, capabilities };
  } catch {
    return {};
  }
};

const enrichOllamaModelMeta = async (baseUrl: string, models: LocalModelInfo[]): Promise<void> => {
  const lookups = models.slice(0, MAX_CONTEXT_LOOKUPS).map(async (model) => {
    const meta = await fetchOllamaModelMeta(baseUrl, model.id);
    model.contextLength = meta.contextLength ?? model.contextLength;
    if (meta.capabilities) {
      model.toolCall = meta.capabilities.includes('tools');
      model.vision = meta.capabilities.includes('vision');
      model.thinking = meta.capabilities.includes('thinking');
      model.audio = meta.capabilities.includes('audio');
    }
  });
  await Promise.all(lookups);
};

/**
 * Probe a single base URL: list its chat models and fingerprint the server.
 * Returns null when nothing answers or the server lists no chat models.
 */
// Fast "is the server up right now" check — a single GET with a short timeout,
// distinct from probeEndpoint (which lists + enriches models). Any HTTP response
// means the server answered; only a refused/timed-out connection is "down". Used
// as a pre-send gate so a stopped Ollama fails fast with a clear message instead
// of spawning an opencode process that dies deep in the turn.
const REACHABILITY_TIMEOUT_MS = 2500;
export const isLocalEndpointReachable = async (
  rawUrl: string,
  timeoutMs: number = REACHABILITY_TIMEOUT_MS,
): Promise<boolean> => {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    await fetch(normalizeBaseUrl(rawUrl), { method: 'GET', signal: controller.signal });
    return true;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
};

export const probeEndpoint = async (
  rawUrl: string,
  timeoutMs: number = VALIDATE_TIMEOUT_MS,
): Promise<ProbedEndpoint | null> => {
  const baseUrl = normalizeBaseUrl(rawUrl);

  let models: LocalModelInfo[] | null = null;
  const openAiModels = await listOpenAiModels(baseUrl, timeoutMs);
  if (openAiModels) {
    models = openAiModels
      .filter((model) => isChatModel(model.id))
      .map((model) => ({ id: model.id, contextLength: model.contextLength, toolCall: supportsTools(model.id), vision: false, thinking: false, audio: false }));
  } else {
    const ollamaModels = await listOllamaModels(baseUrl, timeoutMs);
    if (ollamaModels) {
      models = ollamaModels
        .filter(isChatModel)
        .map((id) => ({ id, toolCall: supportsTools(id), vision: false, thinking: false, audio: false }));
    }
  }

  if (!models || models.length === 0) return null;

  const kind = await detectKind(baseUrl, timeoutMs);
  if (kind === 'ollama') {
    await enrichOllamaModelMeta(baseUrl, models);
  }

  return { baseUrl, kind, models };
};

// Extra scan hosts (e.g. a LAN inference box) via env: "192.168.1.50,gpu-box:8080".
const extraScanTargets = (): string[] => {
  const raw = process.env.CRUX_LOCAL_LLM_HOSTS || '';
  return raw.split(',').map((entry) => entry.trim()).filter(Boolean);
};

/**
 * Sweep well-known local inference ports and return every responding endpoint.
 * Dedupes by (port + model set) so one server reachable via two hostnames
 * appears once.
 */
export const scanLocalEndpoints = async (): Promise<ProbedEndpoint[]> => {
  const candidates = new Set<string>();
  for (const host of SCAN_HOSTS) {
    for (const port of SCAN_PORTS) {
      candidates.add(`http://${host}:${port}`);
    }
  }
  for (const target of extraScanTargets()) {
    if (target.includes(':')) {
      candidates.add(normalizeBaseUrl(target));
    } else {
      for (const port of SCAN_PORTS) candidates.add(`http://${target}:${port}`);
    }
  }

  const probes = [...candidates].map((candidate) => probeEndpoint(candidate, SCAN_PROBE_TIMEOUT_MS));
  const results = (await Promise.all(probes)).filter((result): result is ProbedEndpoint => result !== null);

  const seen = new Set<string>();
  const deduped: ProbedEndpoint[] = [];
  for (const endpoint of results) {
    let port: string;
    try {
      port = new URL(endpoint.baseUrl).port;
    } catch {
      port = endpoint.baseUrl;
    }
    const fingerprint = `${port}:${endpoint.models.map((model) => model.id).sort().join(',')}`;
    if (seen.has(fingerprint)) continue;
    seen.add(fingerprint);
    deduped.push(endpoint);
  }

  log.info(`Local scan: ${deduped.length} endpoint(s) found across ${candidates.size} candidates`);
  return deduped;
};
