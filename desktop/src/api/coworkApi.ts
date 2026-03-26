// api/coworkApi.ts

import api, { API_BASE_URL } from './axiosClient';
import type {
  InitResponse,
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
  ProviderStatus,
} from '../types/cowork';

// --- Start Session (post-auth initialization) ---

/**
 * Initialize the user's backend session.
 * Creates per-user data directories, SQLite DB, and boot sandbox.
 * Must be called once after authentication before any other API calls.
 * Deduplicated: concurrent calls share the same in-flight request.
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

// --- Session CRUD APIs ---

/**
 * Fetch sessions (paginated, searchable, for sidebar)
 */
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

/**
 * Fetch a single session with messages
 */
export const fetchSession = async (sessionId: string): Promise<ChatSessionFull | null> => {
  try {
    const { data } = await api.get(`/sessions/${sessionId}`);
    return data.session;
  } catch (err: any) {
    if (err.response?.status === 404) return null;
    throw err;
  }
};

/**
 * Create a new session
 */
export const createSession = async (
  sessionId: string,
  mode: 'sandbox' | 'opencode' = 'sandbox',
  folderPath: string | null = null
): Promise<ChatSessionFull> => {
  const { data } = await api.post('/sessions', { id: sessionId, mode, folderPath });
  return data.session;
};

/**
 * Update session (e.g., title)
 */
export const updateSessionApi = async (
  sessionId: string,
  updates: { title?: string; mode?: 'sandbox' | 'opencode'; folderPath?: string }
): Promise<ChatSessionFull> => {
  const { data } = await api.patch(`/sessions/${sessionId}`, updates);
  return data.session;
};

/**
 * Delete a session
 */
export const deleteSessionApi = async (sessionId: string): Promise<boolean> => {
  await api.delete(`/sessions/${sessionId}`);
  return true;
};

/**
 * End a running session (stop the backend process, free the session slot).
 * Unlike deleteSessionApi, this preserves the session in the database/history.
 * Used when closing an in-app tab — the user may want to resume later.
 */
export const endSessionApi = async (sessionId: string): Promise<void> => {
  try {
    await api.post(`/sessions/${sessionId}/end`);
  } catch {
    // Best-effort: session may already be stopped or not exist
  }
};

/**
 * Initialize OpenCode server with a folder path
 * Backend creates a new session and returns the new sessionId
 */
export const initCoworkSession = async (
  folderPath: string,
  provider: string = 'google',
  model: string = 'gemini-2.5-flash'
): Promise<InitResponse> => {
  const { data } = await api.post('/init', { folderPath, provider, model });
  return data;
};

/**
 * Send message to OpenCode agent (when folder is connected)
 */
export const sendAgentMessage = async (
  message: string,
  sessionId: string,
  agent: 'build' | 'plan' = 'build',
  model: string = 'gemini-2.5-flash',
  provider: string = 'google',
  images?: ChatImage[],
  mcpId?: string
): Promise<ChatResponse> => {
  const { data } = await api.post('/chat', {
    message,
    sessionId,
    agent,
    model,
    provider,
    images,
    mcpId
  } as ChatRequest);
  return data;
};

/**
 * Upload a file for use in chat.
 * In sandbox mode (sessionId provided), all file types are accepted.
 * In folder mode (no sessionId), only images are accepted.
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
 * Get the URL for a previously uploaded image by its ID.
 * Used to display images in historical chat sessions.
 */
export const getUploadedImageUrl = (imageId: string): string => {
  return `${API_BASE_URL}/upload/image/${imageId}`;
};

/**
 * Resume a previous session (spawns OpenCode server if needed, injects history)
*/
export const resumeSessionApi = async (
  sessionId: string,
  provider: string = 'google',
  model: string = 'gemini-2.5-flash'
): Promise<ResumeResponse> => {
  const { data } = await api.post(`/sessions/${sessionId}/resume`, { provider, model });
  return data;
};

/**
 * Cancel an in-progress AI generation
 */
export const cancelGeneration = async (sessionId: string): Promise<{ success: boolean }> => {
  const { data } = await api.post('/chat/cancel', { sessionId });
  return data;
};

// --- Connector APIs ---

/**
 * Fetch all connectors and their status
 */
export const fetchConnectors = async (): Promise<ConnectorStatus[]> => {
  const { data } = await api.get('/connectors');
  return data.connectors;
};

/**
 * Disconnect a connector
 */
export const disconnectConnector = async (service: string): Promise<boolean> => {
  await api.post(`/connectors/${service}/disconnect`);
  return true;
};

// --- MCP APIs ---

/**
 * Fetch all MCPs with connection status and auth type info
 */
export const fetchAllMCPs = async (): Promise<MCPFullInfo[]> => {
  const { data } = await api.get('/mcp/all');
  return data.mcps;
};

/**
 * Get OAuth URL for an MCP
 * - custom_oauth: Returns { url: "https://..." } - frontend opens popup
 * - oauth: Backend opens browser, returns { success: true }
 * - none: Should not be called
 */
export const getMCPAuthUrl = async (mcpId: string): Promise<MCPAuthUrlResponse> => {
  const { data } = await api.get(`/mcp/${mcpId}/auth-url`);
  return data;
};

/**
 * Fetch available MCPs for the plus menu (MCPs ready to use)
 */
export const fetchAvailableMCPs = async (): Promise<MCPInfo[]> => {
  const { data } = await api.get('/mcp/available');
  return data.mcps;
};

/**
 * Get MCP connection status (which MCPs are currently connected)
 */
export const getMCPStatus = async (): Promise<MCPStatusResponse> => {
  const { data } = await api.get('/mcp/status');
  return data;
};

/**
 * Connect an MCP to the OpenCode session
 */
export const connectMCP = async (mcpId: string, apiKey?: string, mcpUrl?: string, sessionId?: string): Promise<{
  authUrl?: string;
  apiKeyRequired?: boolean;
  mcpUrlRequired?: boolean;
  errorMessage?: string;
  extensionRequired?: boolean;
  extensionUrl?: string;
}> => {
  try {
    const body: Record<string, string> = {};
    if (apiKey) body.apiKey = apiKey;
    if (mcpUrl) body.mcpUrl = mcpUrl;
    if (sessionId) body.sessionId = sessionId;

    const { data } = await api.post(`/mcp/${mcpId}/connect`, Object.keys(body).length > 0 ? body : undefined);

    if (data.error === 'extension_required') {
      return { extensionRequired: true, extensionUrl: data.extensionUrl };
    }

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
      return { mcpUrlRequired: true, errorMessage: error.message };
    }
    throw new Error(error.error || `Failed to connect ${mcpId}`);
  }
};

/**
 * Disconnect an MCP from the OpenCode session
 */
export const disconnectMCP = async (mcpId: string, sessionId?: string, sessionOnly?: boolean): Promise<void> => {
  const body: Record<string, any> = {};
  if (sessionId) body.sessionId = sessionId;
  if (sessionOnly) body.sessionOnly = true;
  await api.post(`/mcp/${mcpId}/disconnect`, Object.keys(body).length > 0 ? body : undefined);
};

/**
 * Check Chrome bridge health (bridge running + extension connected)
 */
export const checkChromeBridgeHealth = async (): Promise<{
  bridgeRunning: boolean;
  extensionConnected: boolean;
}> => {
  try {
    const { data } = await api.get('/mcp/chrome-browser/health');
    return data;
  } catch {
    return { bridgeRunning: false, extensionConnected: false };
  }
};

// --- Custom MCP APIs ---

/**
 * Add a new custom MCP server
 */
export const addCustomMCPApi = async (data: AddCustomMCPRequest): Promise<CustomMCPConfig> => {
  const { data: result } = await api.post('/mcp/custom', data);
  return result.mcp;
};

/**
 * List all custom MCPs
 */
export const fetchCustomMCPs = async (): Promise<CustomMCPConfig[]> => {
  const { data } = await api.get('/mcp/custom');
  return data.mcps;
};

/**
 * Update a custom MCP server
 */
export const updateCustomMCPApi = async (
  mcpId: string,
  reqData: UpdateCustomMCPRequest
): Promise<CustomMCPConfig> => {
  const { data } = await api.put(`/mcp/custom/${mcpId}`, reqData);
  return data.mcp;
};

/**
 * Delete a custom MCP server
 */
export const deleteCustomMCPApi = async (mcpId: string): Promise<void> => {
  await api.delete(`/mcp/custom/${mcpId}`);
};

// --- Skills APIs ---

export interface SkillInfo {
  name: string;
  description: string;
  isCustom: boolean;
  scope?: 'global' | 'project';
  projects?: string[];
  id?: string;
}

/**
 * Fetch all skills (built-in + custom)
 */
export const fetchAllSkills = async (): Promise<SkillInfo[]> => {
  const { data } = await api.get('/skills/all');
  return data.skills;
};

/**
 * Fetch a single skill's SKILL.md content by folder name
 */
export const fetchSkillContent = async (
  skillName: string
): Promise<{ name: string; description: string; content: string }> => {
  const { data } = await api.get(`/skills/${encodeURIComponent(skillName)}/content`);
  return data;
};

// --- Custom Skills APIs ---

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

/**
 * Fetch all custom skills
 */
export const fetchCustomSkills = async (): Promise<CustomSkillInfo[]> => {
  const { data } = await api.get('/skills/custom');
  return data.skills;
};

/**
 * Upload a new custom skill (SKILL.md or .zip)
 */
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

/**
 * Delete a custom skill
 */
export const deleteCustomSkillApi = async (skillId: string): Promise<void> => {
  await api.delete(`/skills/custom/${skillId}`);
};

/**
 * Fetch a custom skill's config and SKILL.md content
 */
export const fetchCustomSkillContent = async (
  skillId: string
): Promise<{ skill: CustomSkillInfo; content: string }> => {
  const { data } = await api.get(`/skills/custom/${skillId}`);
  return data;
};

/**
 * Update SKILL.md content for a custom skill
 */
export const updateSkillContentApi = async (
  skillId: string,
  content: string
): Promise<CustomSkillInfo> => {
  const { data } = await api.put(`/skills/custom/${skillId}/content`, { content });
  return data.skill;
};

/**
 * Fetch registered project folders (for project picker)
 */
export const fetchSkillProjects = async (): Promise<RegisteredProject[]> => {
  const { data } = await api.get('/skills/projects');
  return data.projects;
};

// --- Model Provider APIs ---

/**
 * Fetch all model providers with key status
 */
export const fetchProviders = async (): Promise<ProviderStatus[]> => {
  const { data } = await api.get('/models/providers');
  return data.providers;
};

/**
 * Save an API key for a provider (validates on backend)
 */
export const saveProviderKeyApi = async (
  providerId: string,
  apiKey: string
): Promise<{ success: boolean; provider: ProviderStatus }> => {
  const { data } = await api.post(`/models/providers/${providerId}/key`, { apiKey });
  return data;
};

/**
 * Delete an API key for a provider
 */
export const deleteProviderKeyApi = async (providerId: string): Promise<void> => {
  await api.delete(`/models/providers/${providerId}/key`);
};

// --- Audio Transcription ---

/**
 * Send an audio blob to the backend for speech-to-text transcription.
 * Uses local Whisper on the backend — no API keys or cloud providers needed.
 */
export const transcribeAudio = async (audioBlob: Blob): Promise<{ text: string }> => {
  const formData = new FormData();
  formData.append('file', audioBlob, 'recording.wav');

  const { data } = await api.post('/audio/transcribe', formData);
  return data;
};

// --- Project File APIs ---

import type { FileEntry } from '../types/chat';

/**
 * Fetch the file tree for a session (sandbox or folder)
 */
export const fetchProjectFiles = async (
  sessionId: string
): Promise<{ files: FileEntry[]; truncated: boolean }> => {
  const { data } = await api.get(`/sessions/${sessionId}/files`);
  return data;
};

/**
 * Fetch a single file's content from the session directory
 */
export const fetchFileContent = async (
  sessionId: string,
  filePath: string
): Promise<{ content: string; encoding: string; mimeType: string }> => {
  const { data } = await api.get(`/sessions/${sessionId}/file`, {
    params: { path: filePath },
  });
  return data;
};

// --- Usage APIs ---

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
}

export interface TotalUsageData {
  totalCost: number;
  totalTokens: number;
  inputTokens: number;
  outputTokens: number;
  reasoningTokens: number;
  requestCount: number;
  byModel: Record<string, ModelTotalUsage>;
}

/**
 * Fetch total usage (fast O(1) read from pre-aggregated data)
 */
export const fetchTotalUsage = async (): Promise<TotalUsageData> => {
  const { data } = await api.get('/usage/total');
  return data.usage;
};
