import api, { API_BASE_URL, withLocalToken } from './axiosClient';
import type {
  InitResponse,
  BashMode,
  ChatRequest,
  ChatResponse,
  ChatSessionSummary,
  ChatSessionFull,
  UploadResponse,
  ChatImage,
  ResumeResponse,
  ConnectorStatus,
  MCPInfo,
  MCPFullInfo,
  MCPAuthUrlResponse,
  MCPStatusResponse,
  CustomMCPConfig,
  AddCustomMCPRequest,
  UpdateCustomMCPRequest,
  CustomPluginConfig,
  AddCustomPluginRequest,
  UpdateCustomPluginRequest,
  ProviderStatus,
  SubscriptionInfo,
  LocalEndpoint,
} from '../types/workspace';

// Session bootstrap

/**
 * Share the post-auth bootstrap request across concurrent callers. App startup
 * can fan into this helper from multiple places, but the backend only needs
 * one initialization pass per signed-in session.
 */
let _startSessionPromise: Promise<{ sessionId: string; username: string; alreadyActive: boolean }> | null = null;

export const startSession = (): Promise<{
  sessionId: string;
  username: string;
  alreadyActive: boolean;
}> => {
  if (!_startSessionPromise) {
    _startSessionPromise = api.post('/start-session')
      .then(({ data }) => data)
      .finally(() => { _startSessionPromise = null; });
  }
  return _startSessionPromise;
};

// Session CRUD

export const fetchSessions = async (
  limit?: number,
  cursor?: string,
  search?: string
): Promise<{
  sessions: ChatSessionSummary[];
  nextCursor: string | null;
  hasMore: boolean;
}> => {
  const { data } = await api.get('/sessions', {
    params: { limit, cursor, search },
  });
  return data;
};

export const fetchSession = async (sessionId: string): Promise<ChatSessionFull | null> => {
  try {
    const { data } = await api.get(`/sessions/${sessionId}`);
    return data.session;
  } catch (err: any) {
    // Missing sessions are a normal UI state (deleted elsewhere, stale tab, etc.).
    if (err.response?.status === 404) return null;
    throw err;
  }
};

export const createSession = async (
  sessionId: string,
  mode: 'sandbox' | 'opencode' = 'sandbox',
  folderPath: string | null = null
): Promise<ChatSessionFull> => {
  const { data } = await api.post('/sessions', { id: sessionId, mode, folderPath });
  return data.session;
};

export const updateSessionApi = async (
  sessionId: string,
  updates: { title?: string; mode?: 'sandbox' | 'opencode'; folderPath?: string }
): Promise<ChatSessionFull> => {
  const { data } = await api.patch(`/sessions/${sessionId}`, updates);
  return data.session;
};

export const deleteSessionApi = async (sessionId: string): Promise<boolean> => {
  await api.delete(`/sessions/${sessionId}`);
  return true;
};

/**
 * Best-effort shutdown of the live backend process while preserving the saved
 * conversation history. Used when a tab closes but the session itself should
 * remain resumable.
 */
export const endSessionApi = async (sessionId: string): Promise<void> => {
  try {
    await api.post(`/sessions/${sessionId}/end`);
  } catch {
    // Ignore races where the session was already stopped or removed.
  }
};

export const initWorkspaceSession = async (
  folderPath: string,
  provider: string,
  model: string
): Promise<InitResponse> => {
  const { data } = await api.post('/init', { folderPath, provider, model });
  return data;
};

export const sendAgentMessage = async (
  message: string,
  sessionId: string,
  agent: 'build' | 'plan',
  model: string,
  provider: string,
  images?: ChatImage[],
  mcpIds?: string[],
  imageModel?: string,
  variant?: string,
  runtime?: 'local' | 'cloud',
  bashMode?: BashMode,
  surface?: 'overlay' | 'desktop'
): Promise<ChatResponse> => {
  const { data } = await api.post('/chat', {
    message,
    sessionId,
    agent,
    model,
    provider,
    images,
    mcpIds,
    imageModel,
    variant,
    runtime,
    bashMode,
    surface,
  } as ChatRequest, {
    timeout: 180000,
  });
  return data;
};

/**
 * Set the per-session bash access mode (desktop/overlay gate). Takes effect on
 * the next command the agent tries to run — no restart. Fire-and-forget from the
 * UI toggle; the value also rides along on the next chat request as a backstop.
 */
export const setBashModeApi = async (sessionId: string, mode: BashMode): Promise<void> => {
  try {
    await api.post(`/sessions/${sessionId}/bash-mode`, { mode });
  } catch {
    // Non-fatal: the mode is re-asserted on the next chat request anyway.
  }
};

/** Answer a pending bash-command approval prompt (No Access mode). */
export const respondBashApprovalApi = async (
  sessionId: string,
  approvalId: string,
  decision: 'allow' | 'deny'
): Promise<void> => {
  await api.post(`/sessions/${sessionId}/bash-approval`, { approvalId, decision });
};

/**
 * Uploads a chat attachment.
 * Sandbox sessions accept any file type; folder-backed chats currently accept images only.
 */
export const uploadImage = async (file: File, sessionId?: string): Promise<UploadResponse> => {
  const formData = new FormData();
  formData.append('file', file);
  if (sessionId) {
    formData.append('sessionId', sessionId);
  }

  const { data } = await api.post('/upload/image', formData);
  return data;
};

/**
 * Builds a stable URL for rendering previously uploaded images from chat history.
 */
export const getUploadedImageUrl = (imageId: string): string => {
  return withLocalToken(`${API_BASE_URL}/upload/image/${imageId}`);
};

/**
 * Restores a persisted session and starts a worker if no live process is attached.
 */
export const resumeSessionApi = async (
  sessionId: string,
  provider: string,
  model: string
): Promise<ResumeResponse> => {
  const { data } = await api.post(`/sessions/${sessionId}/resume`, { provider, model });
  return data;
};

export const cancelGeneration = async (sessionId: string): Promise<{ success: boolean }> => {
  const { data } = await api.post('/chat/cancel', { sessionId });
  return data;
};

// Manually trigger a conversation compaction (summary) for the session. The
// backend emits agent_compaction SSE so the inline "Compaction" step renders.
export const compactSessionApi = async (
  sessionId: string,
  providerID?: string,
  modelID?: string,
): Promise<{ success: boolean }> => {
  const { data } = await api.post('/chat/compact', { sessionId, providerID, modelID });
  return data;
};

// Connectors

export const fetchConnectors = async (): Promise<ConnectorStatus[]> => {
  const { data } = await api.get('/connectors');
  return data.connectors;
};

export const disconnectConnector = async (service: string): Promise<boolean> => {
  await api.post(`/connectors/${service}/disconnect`);
  return true;
};

// MCPs

export const fetchAllMCPs = async (): Promise<MCPFullInfo[]> => {
  const { data } = await api.get('/mcp/all');
  return data.mcps;
};

/**
 * Normalizes the different auth handshakes the backend supports for an MCP:
 * popup URL for custom OAuth, backend-driven browser launch for standard OAuth,
 * or no-op for providers that do not need authentication.
 */
export const getMCPAuthUrl = async (mcpId: string): Promise<MCPAuthUrlResponse> => {
  const { data } = await api.get(`/mcp/${mcpId}/auth-url`);
  return data;
};

export const fetchAvailableMCPs = async (): Promise<MCPInfo[]> => {
  const { data } = await api.get('/mcp/available');
  return data.mcps;
};

export const getMCPStatus = async (): Promise<MCPStatusResponse> => {
  const { data } = await api.get('/mcp/status');
  return data;
};

/**
 * Returns structured prompts for expected setup flows (OAuth, API key, MCP URL)
 * and only throws when the backend returns an unexpected failure.
 */
export const connectMCP = async (mcpId: string, apiKey?: string, mcpUrl?: string, sessionId?: string): Promise<{
  authUrl?: string;
  apiKeyRequired?: boolean;
  mcpUrlRequired?: boolean;
  errorMessage?: string;
}> => {
  try {
    const body: Record<string, string> = {};
    if (apiKey) body.apiKey = apiKey;
    if (mcpUrl) body.mcpUrl = mcpUrl;
    if (sessionId) body.sessionId = sessionId;

    await api.post(`/mcp/${mcpId}/connect`, Object.keys(body).length > 0 ? body : undefined);

    return {};
  } catch (err: any) {
    const error = err.response?.data;
    if (!error) throw err;

    if (error.error === 'auth_required' && error.authUrl) {
      return { authUrl: error.authUrl };
    }
    if (error.error === 'api_key_required') {
      return { apiKeyRequired: true };
    }
    if (error.error === 'mcp_url_required' || error.error === 'invalid_mcp_url') {
      const safeMsg = typeof error.message === 'string' ? error.message : undefined;
      return { mcpUrlRequired: true, errorMessage: safeMsg };
    }
    // Guard against backend sending an object-shaped error payload — Error()
    // would stringify it as "[object Object]".
    const errMsg = typeof error.message === 'string' && error.message
      ? error.message
      : typeof error.error === 'string' && error.error
        ? error.error
        : `Failed to connect ${mcpId}`;
    throw new Error(errMsg);
  }
};

export const disconnectMCP = async (mcpId: string, sessionId?: string, sessionOnly?: boolean): Promise<void> => {
  const body: Record<string, any> = {};
  if (sessionId) body.sessionId = sessionId;
  if (sessionOnly) body.sessionOnly = true;
  await api.post(`/mcp/${mcpId}/disconnect`, Object.keys(body).length > 0 ? body : undefined);
};

// ── Google Workspace BYOK ──

import type { GoogleByokStatus, GoogleServiceCapability } from '../types/workspace';

export const getGoogleByokStatus = async (): Promise<GoogleByokStatus> => {
  const { data } = await api.get('/mcp/google/credentials');
  return data;
};

export const saveGoogleByokCredentials = async (
  clientId: string,
  clientSecret: string,
): Promise<void> => {
  await api.post('/mcp/google/credentials', { clientId, clientSecret });
};

export const clearGoogleByokCredentials = async (): Promise<void> => {
  await api.delete('/mcp/google/credentials');
};

export const startGoogleOAuth = async (): Promise<{ authUrl: string; redirectUri: string }> => {
  const { data } = await api.get('/mcp/google/oauth/start');
  return data;
};

export const recheckGoogleCapabilities = async (): Promise<{ capabilities: Record<string, GoogleServiceCapability> }> => {
  const { data } = await api.post('/mcp/google/recheck');
  return data;
};

/**
 * Treats any bridge error as "disconnected" so polling code can stay
 * optimistic and recover automatically when the bridge comes back.
 */
export interface ChromeBrowserLock {
  owner: 'desktop' | 'extension';
  sessionId: string;
  label: string;
}

export interface ChromeBridgeHealth {
  bridgeRunning?: boolean;
  extensionConnected: boolean;
  /** Current browser-control lock holder, or null when the browser is free. */
  lock?: ChromeBrowserLock | null;
}

export const checkChromeBridgeHealth = async (): Promise<ChromeBridgeHealth> => {
  try {
    const { data } = await api.get('/mcp/chrome-browser/health');
    return data;
  } catch {
    return { extensionConnected: false, lock: null };
  }
};

// Custom MCPs

export const addCustomMCPApi = async (data: AddCustomMCPRequest): Promise<CustomMCPConfig> => {
  const { data: result } = await api.post('/mcp/custom', data);
  return result.mcp;
};

export const fetchCustomMCPs = async (): Promise<CustomMCPConfig[]> => {
  const { data } = await api.get('/mcp/custom');
  return data.mcps;
};

export const updateCustomMCPApi = async (
  mcpId: string,
  reqData: UpdateCustomMCPRequest
): Promise<CustomMCPConfig> => {
  const { data } = await api.put(`/mcp/custom/${mcpId}`, reqData);
  return data.mcp;
};

export const deleteCustomMCPApi = async (mcpId: string): Promise<void> => {
  await api.delete(`/mcp/custom/${mcpId}`);
};

// Custom plugins

export const fetchCustomPlugins = async (): Promise<CustomPluginConfig[]> => {
  const { data } = await api.get('/plugins/custom');
  return data.plugins;
};

export const addCustomPluginApi = async (
  data: AddCustomPluginRequest
): Promise<CustomPluginConfig> => {
  const { data: result } = await api.post('/plugins/custom', data);
  return result.plugin;
};

export const updateCustomPluginApi = async (
  pluginId: string,
  reqData: UpdateCustomPluginRequest
): Promise<CustomPluginConfig> => {
  const { data } = await api.put(`/plugins/custom/${pluginId}`, reqData);
  return data.plugin;
};

export const deleteCustomPluginApi = async (pluginId: string): Promise<void> => {
  await api.delete(`/plugins/custom/${pluginId}`);
};

// Skills

export interface SkillInfo {
  name: string;
  description: string;
  isCustom: boolean;
  scope?: 'global' | 'project';
  projects?: string[];
  id?: string;
}

export const fetchAllSkills = async (): Promise<SkillInfo[]> => {
  const { data } = await api.get('/skills/all');
  return data.skills;
};

export const fetchSkillContent = async (
  skillName: string
): Promise<{ name: string; description: string; content: string }> => {
  const { data } = await api.get(`/skills/${encodeURIComponent(skillName)}/content`);
  return data;
};

// Custom skills

export interface CustomSkillInfo {
  id: string;
  name: string;
  description: string;
  scope: 'global' | 'project';
  projects: string[];
  hasScripts: boolean;
  addedAt: string;
}

export interface RegisteredProject {
  path: string;
  name: string;
  lastConnectedAt: string;
}

export const fetchCustomSkills = async (): Promise<CustomSkillInfo[]> => {
  const { data } = await api.get('/skills/custom');
  return data.skills;
};

export const addCustomSkillApi = async (
  file: File,
  scope: 'global' | 'project',
  projects: string[]
): Promise<CustomSkillInfo> => {
  const formData = new FormData();
  formData.append('file', file);
  formData.append('scope', scope);
  formData.append('projects', JSON.stringify(projects));

  const { data } = await api.post('/skills/custom', formData);
  return data.skill;
};

export const deleteCustomSkillApi = async (skillId: string): Promise<void> => {
  await api.delete(`/skills/custom/${skillId}`);
};

export const fetchCustomSkillContent = async (
  skillId: string
): Promise<{ skill: CustomSkillInfo; content: string }> => {
  const { data } = await api.get(`/skills/custom/${skillId}`);
  return data;
};

export const updateSkillContentApi = async (
  skillId: string,
  content: string
): Promise<CustomSkillInfo> => {
  const { data } = await api.put(`/skills/custom/${skillId}/content`, { content });
  return data.skill;
};

export const fetchSkillProjects = async (): Promise<RegisteredProject[]> => {
  const { data } = await api.get('/skills/projects');
  return data.projects;
};

// Model providers

export const fetchProviders = async (): Promise<ProviderStatus[]> => {
  const { data } = await api.get('/models/providers');
  return data.providers;
};

/** A provider from the full opencode catalog (models.dev) — used by the
 *  "Connect a provider" picker. `featured` ids already have a built-in Keys row. */
export interface CatalogProvider {
  id: string;
  name: string;
  hasKey: boolean;
  featured: boolean;
  /** models.dev brand logo URL, or null when none exists (use an identicon). */
  logo: string | null;
}

export const fetchProviderCatalog = async (): Promise<CatalogProvider[]> => {
  const { data } = await api.get('/models/providers/catalog');
  return data.providers;
};

export const saveProviderKeyApi = async (
  providerId: string,
  apiKey: string
): Promise<{ success: boolean; provider: ProviderStatus }> => {
  const { data } = await api.post(`/models/providers/${providerId}/key`, { apiKey });
  return data;
};

export const deleteProviderKeyApi = async (providerId: string): Promise<void> => {
  await api.delete(`/models/providers/${providerId}/key`);
};

// Subscriptions (bring your own ChatGPT / Copilot / Grok subscription via OAuth)

export const fetchSubscriptions = async (): Promise<SubscriptionInfo[]> => {
  const { data } = await api.get('/subscriptions');
  return data.subscriptions;
};

export const connectSubscriptionApi = async (
  provider: string,
  headless = false,
  signal?: AbortSignal,
): Promise<{ url: string; method: string; instructions: string; methodLabel: string }> => {
  const { data } = await api.post(`/subscriptions/${provider}/connect`, { headless }, { signal });
  return data;
};

// Resolves only after the user finishes authorizing in their browser (or, for
// device-code providers like Copilot/Grok, after they approve and the engine
// finishes polling), so it can take a while; override the client's 30s default
// with a generous timeout. The signal lets the UI cancel the wait.
export const completeSubscriptionApi = async (
  provider: string,
  signal?: AbortSignal,
): Promise<{ connected: boolean }> => {
  const { data } = await api.post(`/subscriptions/${provider}/complete`, {}, { timeout: 200000, signal });
  return data;
};

export const disconnectSubscriptionApi = async (provider: string): Promise<void> => {
  await api.delete(`/subscriptions/${provider}`);
};

// Local model endpoints (Ollama, LM Studio, ...)

/** Sweeps local ports and auto-connects every server found; returns the saved endpoints. */
export const scanLocalModelsApi = async (): Promise<LocalEndpoint[]> => {
  const { data } = await api.post('/models/local/scan');
  return data.endpoints;
};

export const fetchLocalEndpoints = async (): Promise<LocalEndpoint[]> => {
  const { data } = await api.get('/models/local/endpoints');
  return data.endpoints;
};

export const addLocalEndpointApi = async (url: string, name?: string): Promise<LocalEndpoint> => {
  const { data } = await api.post('/models/local/endpoints', { url, name });
  return data.endpoint;
};

export const refreshLocalEndpointApi = async (id: string): Promise<LocalEndpoint> => {
  const { data } = await api.post(`/models/local/endpoints/${id}/refresh`);
  return data.endpoint;
};

export const deleteLocalEndpointApi = async (id: string): Promise<void> => {
  await api.delete(`/models/local/endpoints/${id}`);
};

// Project files

import type { FileEntry } from '../types/chat';

export const fetchProjectFiles = async (
  sessionId: string
): Promise<{ files: FileEntry[]; truncated: boolean }> => {
  const { data } = await api.get(`/sessions/${sessionId}/files`);
  return data;
};

export const fetchFileContent = async (
  sessionId: string,
  filePath: string
): Promise<{ content: string; encoding: string; mimeType: string }> => {
  const { data } = await api.get(`/sessions/${sessionId}/file`, {
    params: { path: filePath },
  });
  return data;
};

// Fetch a file as raw bytes (Blob) via the streaming download route — used for
// images/PDFs so they skip the base64-in-JSON preview path (no ~33% bloat, no
// preview-size cap). The caller wraps it in an object URL.
export const fetchFileBlob = async (sessionId: string, filePath: string): Promise<Blob> => {
  const res = await api.get(`/sessions/${sessionId}/file/download`, {
    params: { path: filePath },
    responseType: 'blob',
  });
  return res.data as Blob;
};

export const saveFileContent = async (
  sessionId: string,
  filePath: string,
  content: string
): Promise<{ success: boolean }> => {
  const { data } = await api.put(`/sessions/${sessionId}/file`, {
    path: filePath,
    content,
  });
  return data;
};

export const fetchFileNativePath = async (
  sessionId: string,
  filePath: string
): Promise<{ absolutePath: string }> => {
  const { data } = await api.get(`/sessions/${sessionId}/file/native-path`, {
    params: { path: filePath },
  });
  return data;
};

/** Create an empty file at `path` (relative to the session root). */
export const createSessionFile = async (
  sessionId: string,
  filePath: string
): Promise<{ success: boolean }> => {
  const { data } = await api.post(`/sessions/${sessionId}/file/create`, { path: filePath });
  return data;
};

/** Create a folder at `path` (relative to the session root). */
export const createSessionFolder = async (
  sessionId: string,
  folderPath: string
): Promise<{ success: boolean }> => {
  const { data } = await api.post(`/sessions/${sessionId}/folder/create`, { path: folderPath });
  return data;
};

/** Rename/move a file or folder from `from` to `to` (both relative to root). */
export const renameSessionEntry = async (
  sessionId: string,
  from: string,
  to: string
): Promise<{ success: boolean }> => {
  const { data } = await api.post(`/sessions/${sessionId}/entry/rename`, { from, to });
  return data;
};

/** Delete a file or folder at `path` (relative to root). */
export const deleteSessionEntry = async (
  sessionId: string,
  filePath: string
): Promise<{ success: boolean }> => {
  const { data } = await api.post(`/sessions/${sessionId}/entry/delete`, { path: filePath });
  return data;
};

const filenameFromDisposition = (cd: string | undefined, fallback: string): string => {
  const m = cd ? /filename="?([^"]+)"?/i.exec(cd) : null;
  return m?.[1] || fallback;
};

// Save bytes to the user's machine via the browser's download mechanism (works
// in the Electron renderer without any native IPC). Used for cloud files whose
// bytes live on the cloud device — the backend route proxies them here.
const triggerBrowserDownload = (data: ArrayBuffer, filename: string, mimeType: string): void => {
  const blob = new Blob([data], { type: mimeType || 'application/octet-stream' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
};

/** Download a single file (any type, incl. office) from a session. */
export const downloadSessionFile = async (sessionId: string, filePath: string): Promise<void> => {
  const res = await api.get(`/sessions/${sessionId}/file/download`, {
    params: { path: filePath },
    responseType: 'arraybuffer',
  });
  const fallback = filePath.split('/').pop() || 'download';
  triggerBrowserDownload(
    res.data,
    filenameFromDisposition(res.headers['content-disposition'] as string | undefined, fallback),
    (res.headers['content-type'] as string | undefined) || 'application/octet-stream',
  );
};

/** Download the whole session workspace as a zip. */
export const downloadSessionZip = async (sessionId: string): Promise<void> => {
  const res = await api.get(`/sessions/${sessionId}/files/zip`, {
    responseType: 'arraybuffer',
  });
  triggerBrowserDownload(
    res.data,
    filenameFromDisposition(res.headers['content-disposition'] as string | undefined, `crux-workspace-${sessionId.slice(0, 8)}.zip`),
    'application/zip',
  );
};

// Usage

export interface InputBreakdown {
  systemPrompt: number;
  conversationHistory: number;
  userMessage: number;
  images: number;
  agentInstructions: number;
  tools: number;
  sdkOverhead: number;
}

export interface CostBreakdown {
  input: number;
  output: number;
  reasoning: number;
  cacheRead: number;
  cacheWrite: number;
}

export interface ModelTotalUsage {
  provider: string;
  totalCost: number;
  totalTokens: number;
  inputTokens: number;
  outputTokens: number;
  reasoningTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  requestCount: number;
  inputBreakdown: InputBreakdown;
  costBreakdown: CostBreakdown;
}

export interface TotalUsageData {
  totalCost: number;
  totalTokens: number;
  inputTokens: number;
  outputTokens: number;
  reasoningTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  requestCount: number;
  inputBreakdown: InputBreakdown;
  costBreakdown: CostBreakdown;
  byModel: Record<string, ModelTotalUsage>;
}

export const EMPTY_INPUT_BREAKDOWN: InputBreakdown = {
  systemPrompt: 0,
  conversationHistory: 0,
  userMessage: 0,
  images: 0,
  agentInstructions: 0,
  tools: 0,
  sdkOverhead: 0,
};

export const EMPTY_COST_BREAKDOWN: CostBreakdown = {
  input: 0,
  output: 0,
  reasoning: 0,
  cacheRead: 0,
  cacheWrite: 0,
};

/**
 * Reads from backend-maintained aggregates rather than replaying raw usage logs.
 */
export const fetchTotalUsage = async (): Promise<TotalUsageData> => {
  const { data } = await api.get('/usage/total');
  return data.usage;
};

/**
 * Lifetime Live Assist usage totals — separate from the regular agent's
 * usage so the tab in Settings can show hint cost / model breakdown
 * independently. Hint records only carry input + output tokens, so the
 * cache/reasoning/inputBreakdown fields stay at zero.
 */
export const fetchLiveAssistTotalUsage = async (): Promise<TotalUsageData> => {
  const { data } = await api.get('/usage/live-assist/total');
  return data.usage;
};
