// api/coworkApi.ts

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

const COWORK_API_URL = 'http://localhost:3000/api';

/** Wrapper around fetch that always sends the auth session cookie */
const apiFetch = (url: string, options?: RequestInit): Promise<Response> => {
  return fetch(url, { ...options, credentials: 'include' });
};

// --- Start Session (post-auth initialization) ---

/**
 * Initialize the user's backend session.
 * Creates per-user data directories, SQLite DB, and boot sandbox.
 * Must be called once after authentication before any other API calls.
 */
export const startSession = async (): Promise<{
  sessionId: string;
  sandboxPath: string;
  username: string;
  alreadyActive: boolean;
}> => {
  const response = await apiFetch(`${COWORK_API_URL}/start-session`, {
    method: 'POST',
  });

  if (!response.ok) {
    const err = await response.json().catch(() => ({ error: 'Failed to start session' }));
    throw new Error(err.error || 'Failed to start session');
  }

  return response.json();
};

// --- Session CRUD APIs ---

/**
 * Fetch all sessions (for sidebar)
 */
export const fetchSessions = async (): Promise<ChatSessionSummary[]> => {
  const response = await apiFetch(`${COWORK_API_URL}/sessions`);

  if (!response.ok) {
    throw new Error('Failed to fetch sessions');
  }

  const data = await response.json();
  return data.sessions;
};

/**
 * Fetch a single session with messages
 */
export const fetchSession = async (sessionId: string): Promise<ChatSessionFull | null> => {
  const response = await apiFetch(`${COWORK_API_URL}/sessions/${sessionId}`);

  if (response.status === 404) {
    return null;
  }

  if (!response.ok) {
    throw new Error('Failed to fetch session');
  }

  const data = await response.json();
  return data.session;
};

/**
 * Create a new session
 */
export const createSession = async (
  sessionId: string,
  mode: 'sandbox' | 'opencode' = 'sandbox',
  folderPath: string | null = null
): Promise<ChatSessionFull> => {
  const response = await apiFetch(`${COWORK_API_URL}/sessions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ id: sessionId, mode, folderPath }),
  });

  if (!response.ok) {
    throw new Error('Failed to create session');
  }

  const data = await response.json();
  return data.session;
};

/**
 * Update session (e.g., title)
 */
export const updateSessionApi = async (
  sessionId: string,
  updates: { title?: string; mode?: 'sandbox' | 'opencode'; folderPath?: string }
): Promise<ChatSessionFull> => {
  const response = await apiFetch(`${COWORK_API_URL}/sessions/${sessionId}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(updates),
  });

  if (!response.ok) {
    throw new Error('Failed to update session');
  }

  const data = await response.json();
  return data.session;
};

/**
 * Delete a session
 */
export const deleteSessionApi = async (sessionId: string): Promise<boolean> => {
  const response = await apiFetch(`${COWORK_API_URL}/sessions/${sessionId}`, {
    method: 'DELETE',
  });

  if (!response.ok) {
    throw new Error('Failed to delete session');
  }

  return true;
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
  const response = await apiFetch(`${COWORK_API_URL}/init`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ folderPath, provider, model }),
  });

  if (!response.ok) {
    const error = await response.json().catch(() => ({ error: 'Failed to initialize' }));
    throw new Error(error.error || 'Failed to initialize Cowork session');
  }

  return response.json();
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
  const response = await apiFetch(`${COWORK_API_URL}/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      message,
      sessionId,
      agent,
      model,
      provider,
      images,
      mcpId
    } as ChatRequest),
  });

  if (!response.ok) {
    const error = await response.json().catch(() => ({ error: 'Failed to send message' }));
    throw new Error(error.error || 'Failed to send message');
  }

  return response.json();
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

  const response = await apiFetch(`${COWORK_API_URL}/upload/image`, {
    method: 'POST',
    body: formData,
  });

  if (!response.ok) {
    const error = await response.json().catch(() => ({ error: 'Upload failed' }));
    throw new Error(error.error || 'Failed to upload file');
  }

  return response.json();
};

/**
 * Resume a previous session (spawns OpenCode server if needed, injects history)
*/
export const resumeSessionApi = async (
  sessionId: string,
  provider: string = 'google',
  model: string = 'gemini-2.5-flash'
): Promise<ResumeResponse> => {
  const response = await apiFetch(`${COWORK_API_URL}/sessions/${sessionId}/resume`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ provider, model }),
  });

  if (!response.ok) {
    const error = await response.json().catch(() => ({ error: 'Failed to resume session' }));
    throw new Error(error.error || 'Failed to resume session');
  }

  return response.json();
};

/**
 * Cancel an in-progress AI generation
 */
export const cancelGeneration = async (sessionId: string): Promise<{ success: boolean }> => {
  const response = await apiFetch(`${COWORK_API_URL}/chat/cancel`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ sessionId }),
  });

  if (!response.ok) {
    const error = await response.json().catch(() => ({ error: 'Failed to cancel' }));
    throw new Error(error.error || 'Failed to cancel generation');
  }

  return response.json();
};

// --- Connector APIs ---

/**
 * Fetch all connectors and their status
 */
export const fetchConnectors = async (): Promise<ConnectorStatus[]> => {
  const response = await apiFetch(`${COWORK_API_URL}/connectors`);

  if (!response.ok) {
    throw new Error('Failed to fetch connectors');
  }

  const data = await response.json();
  return data.connectors;
};

/**
 * Disconnect a connector
 */
export const disconnectConnector = async (service: string): Promise<boolean> => {
  const response = await apiFetch(`${COWORK_API_URL}/connectors/${service}/disconnect`, {
    method: 'POST',
  });

  if (!response.ok) {
    throw new Error(`Failed to disconnect ${service}`);
  }

  return true;
};

// --- MCP APIs ---

/**
 * Fetch all MCPs with connection status and auth type info
 */
export const fetchAllMCPs = async (): Promise<MCPFullInfo[]> => {
  const response = await apiFetch(`${COWORK_API_URL}/mcp/all`);

  if (!response.ok) {
    throw new Error('Failed to fetch MCPs');
  }

  const data = await response.json();
  return data.mcps;
};

/**
 * Get OAuth URL for an MCP (or trigger OpenCode OAuth for opencode_oauth types)
 * - custom_oauth: Returns { url: "https://..." } - frontend opens popup
 * - opencode_oauth: Backend opens browser, returns { success: true }
 * - none: Should not be called
 */
export const getMCPAuthUrl = async (mcpId: string): Promise<MCPAuthUrlResponse> => {
  const response = await apiFetch(`${COWORK_API_URL}/mcp/${mcpId}/auth-url`);

  if (!response.ok) {
    const error = await response.json().catch(() => ({ error: 'Failed to get auth URL' }));
    throw new Error(error.error || `Failed to get auth URL for ${mcpId}`);
  }

  return response.json();
};

/**
 * Fetch available MCPs for the plus menu (MCPs ready to use)
 */
export const fetchAvailableMCPs = async (): Promise<MCPInfo[]> => {
  const response = await apiFetch(`${COWORK_API_URL}/mcp/available`);

  if (!response.ok) {
    throw new Error('Failed to fetch available MCPs');
  }

  const data = await response.json();
  return data.mcps;
};

/**
 * Get MCP connection status (which MCPs are currently connected)
 */
export const getMCPStatus = async (): Promise<MCPStatusResponse> => {
  const response = await apiFetch(`${COWORK_API_URL}/mcp/status`);

  if (!response.ok) {
    throw new Error('Failed to get MCP status');
  }

  return response.json();
};

/**
 * Connect an MCP to the OpenCode session
 */
export const connectMCP = async (mcpId: string, apiKey?: string, mcpUrl?: string): Promise<{
  authUrl?: string;
  apiKeyRequired?: boolean;
  mcpUrlRequired?: boolean;
  errorMessage?: string;
  extensionRequired?: boolean;
  extensionUrl?: string;
}> => {
  const opts: RequestInit = { method: 'POST' };
  if (apiKey || mcpUrl) {
    opts.headers = { 'Content-Type': 'application/json' };
    opts.body = JSON.stringify({ ...(apiKey && { apiKey }), ...(mcpUrl && { mcpUrl }) });
  }
  const response = await apiFetch(`${COWORK_API_URL}/mcp/${mcpId}/connect`, opts);

  if (!response.ok) {
    const error = await response.json().catch(() => ({ error: 'Failed to connect MCP' }));
    if (error.error === 'auth_required' && error.authUrl) {
      return { authUrl: error.authUrl };
    }
    if (error.error === 'api_key_required') {
      return { apiKeyRequired: true };
    }
    if (error.error === 'mcp_url_required') {
      return { mcpUrlRequired: true, errorMessage: error.message };
    }
    if (error.error === 'invalid_mcp_url') {
      return { mcpUrlRequired: true, errorMessage: error.message };
    }
    throw new Error(error.error || `Failed to connect ${mcpId}`);
  }

  const data = await response.json();
  if (data.error === 'extension_required') {
    return { extensionRequired: true, extensionUrl: data.extensionUrl };
  }

  return {};
};

/**
 * Disconnect an MCP from the OpenCode session
 */
export const disconnectMCP = async (mcpId: string): Promise<void> => {
  const response = await apiFetch(`${COWORK_API_URL}/mcp/${mcpId}/disconnect`, {
    method: 'POST',
  });

  if (!response.ok) {
    const error = await response.json().catch(() => ({ error: 'Failed to disconnect MCP' }));
    throw new Error(error.error || `Failed to disconnect ${mcpId}`);
  }
};

/**
 * Check Chrome bridge health (bridge running + extension connected)
 */
export const checkChromeBridgeHealth = async (): Promise<{
  bridgeRunning: boolean;
  extensionConnected: boolean;
}> => {
  try {
    const response = await apiFetch(`${COWORK_API_URL}/mcp/chrome-browser/health`);
    if (!response.ok) return { bridgeRunning: false, extensionConnected: false };
    return response.json();
  } catch {
    return { bridgeRunning: false, extensionConnected: false };
  }
};

// --- Custom MCP APIs ---

/**
 * Add a new custom MCP server
 */
export const addCustomMCPApi = async (data: AddCustomMCPRequest): Promise<CustomMCPConfig> => {
  const response = await apiFetch(`${COWORK_API_URL}/mcp/custom`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  });

  if (!response.ok) {
    const error = await response.json().catch(() => ({ error: 'Failed to add custom MCP' }));
    throw new Error(error.error || 'Failed to add custom MCP');
  }

  const result = await response.json();
  return result.mcp;
};

/**
 * List all custom MCPs
 */
export const fetchCustomMCPs = async (): Promise<CustomMCPConfig[]> => {
  const response = await apiFetch(`${COWORK_API_URL}/mcp/custom`);

  if (!response.ok) {
    throw new Error('Failed to fetch custom MCPs');
  }

  const data = await response.json();
  return data.mcps;
};

/**
 * Update a custom MCP server
 */
export const updateCustomMCPApi = async (
  mcpId: string,
  data: UpdateCustomMCPRequest
): Promise<CustomMCPConfig> => {
  const response = await apiFetch(`${COWORK_API_URL}/mcp/custom/${mcpId}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  });

  if (!response.ok) {
    const error = await response.json().catch(() => ({ error: 'Failed to update custom MCP' }));
    throw new Error(error.error || `Failed to update ${mcpId}`);
  }

  const result = await response.json();
  return result.mcp;
};

/**
 * Delete a custom MCP server
 */
export const deleteCustomMCPApi = async (mcpId: string): Promise<void> => {
  const response = await apiFetch(`${COWORK_API_URL}/mcp/custom/${mcpId}`, {
    method: 'DELETE',
  });

  if (!response.ok) {
    const error = await response.json().catch(() => ({ error: 'Failed to delete custom MCP' }));
    throw new Error(error.error || `Failed to delete ${mcpId}`);
  }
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
  const response = await apiFetch(`${COWORK_API_URL}/skills/all`);

  if (!response.ok) {
    throw new Error('Failed to fetch skills');
  }

  const data = await response.json();
  return data.skills;
};

/**
 * Fetch a single skill's SKILL.md content by folder name
 */
export const fetchSkillContent = async (
  skillName: string
): Promise<{ name: string; description: string; content: string }> => {
  const response = await apiFetch(`${COWORK_API_URL}/skills/${encodeURIComponent(skillName)}/content`);

  if (!response.ok) {
    const error = await response.json().catch(() => ({ error: 'Failed to fetch skill content' }));
    throw new Error(error.error || `Failed to fetch content for ${skillName}`);
  }

  return response.json();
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
  const response = await apiFetch(`${COWORK_API_URL}/skills/custom`);
  if (!response.ok) throw new Error('Failed to fetch custom skills');
  const data = await response.json();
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

  const response = await apiFetch(`${COWORK_API_URL}/skills/custom`, {
    method: 'POST',
    body: formData,
  });

  if (!response.ok) {
    const error = await response.json().catch(() => ({ error: 'Failed to add skill' }));
    throw new Error(error.error || 'Failed to add custom skill');
  }

  const result = await response.json();
  return result.skill;
};

/**
 * Delete a custom skill
 */
export const deleteCustomSkillApi = async (skillId: string): Promise<void> => {
  const response = await apiFetch(`${COWORK_API_URL}/skills/custom/${skillId}`, {
    method: 'DELETE',
  });

  if (!response.ok) {
    const error = await response.json().catch(() => ({ error: 'Failed to delete skill' }));
    throw new Error(error.error || 'Failed to delete custom skill');
  }
};

/**
 * Fetch a custom skill's config and SKILL.md content
 */
export const fetchCustomSkillContent = async (
  skillId: string
): Promise<{ skill: CustomSkillInfo; content: string }> => {
  const response = await apiFetch(`${COWORK_API_URL}/skills/custom/${skillId}`);

  if (!response.ok) {
    const error = await response.json().catch(() => ({ error: 'Failed to fetch skill' }));
    throw new Error(error.error || 'Failed to fetch custom skill content');
  }

  return response.json();
};

/**
 * Update SKILL.md content for a custom skill
 */
export const updateSkillContentApi = async (
  skillId: string,
  content: string
): Promise<CustomSkillInfo> => {
  const response = await apiFetch(`${COWORK_API_URL}/skills/custom/${skillId}/content`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ content }),
  });

  if (!response.ok) {
    const error = await response.json().catch(() => ({ error: 'Failed to update skill' }));
    throw new Error(error.error || 'Failed to update skill content');
  }

  const result = await response.json();
  return result.skill;
};

/**
 * Fetch registered project folders (for project picker)
 */
export const fetchSkillProjects = async (): Promise<RegisteredProject[]> => {
  const response = await apiFetch(`${COWORK_API_URL}/skills/projects`);
  if (!response.ok) throw new Error('Failed to fetch projects');
  const data = await response.json();
  return data.projects;
};

// --- Model Provider APIs ---

/**
 * Fetch all model providers with key status
 */
export const fetchProviders = async (): Promise<ProviderStatus[]> => {
  const response = await apiFetch(`${COWORK_API_URL}/models/providers`);

  if (!response.ok) {
    throw new Error('Failed to fetch providers');
  }

  const data = await response.json();
  return data.providers;
};

/**
 * Save an API key for a provider (validates on backend)
 */
export const saveProviderKeyApi = async (
  providerId: string,
  apiKey: string
): Promise<{ success: boolean; provider: ProviderStatus }> => {
  const response = await apiFetch(`${COWORK_API_URL}/models/providers/${providerId}/key`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ apiKey }),
  });

  if (!response.ok) {
    const error = await response.json().catch(() => ({ error: 'Failed to save key' }));
    throw new Error(error.error || `Failed to save key for ${providerId}`);
  }

  return response.json();
};

/**
 * Delete an API key for a provider
 */
export const deleteProviderKeyApi = async (providerId: string): Promise<void> => {
  const response = await apiFetch(`${COWORK_API_URL}/models/providers/${providerId}/key`, {
    method: 'DELETE',
  });

  if (!response.ok) {
    const error = await response.json().catch(() => ({ error: 'Failed to delete key' }));
    throw new Error(error.error || `Failed to delete key for ${providerId}`);
  }
};

// --- Audio Transcription ---

/**
 * Send an audio blob to the backend for speech-to-text transcription.
 * Uses local Whisper on the backend — no API keys or cloud providers needed.
 */
export const transcribeAudio = async (audioBlob: Blob): Promise<{ text: string }> => {
  const formData = new FormData();
  formData.append('file', audioBlob, 'recording.wav');

  const response = await apiFetch(`${COWORK_API_URL}/audio/transcribe`, {
    method: 'POST',
    body: formData,
  });

  if (!response.ok) {
    const error = await response.json().catch(() => ({ error: 'Transcription failed' }));
    throw new Error(error.error || 'Failed to transcribe audio');
  }

  return response.json();
};

// --- Project File APIs ---

import type { FileEntry } from '../types/chat';

/**
 * Fetch the file tree for a session (sandbox or folder)
 */
export const fetchProjectFiles = async (
  sessionId: string
): Promise<{ files: FileEntry[]; truncated: boolean }> => {
  const response = await apiFetch(`${COWORK_API_URL}/sessions/${sessionId}/files`);

  if (!response.ok) {
    throw new Error('Failed to fetch project files');
  }

  return response.json();
};

/**
 * Fetch a single file's content from the session directory
 */
export const fetchFileContent = async (
  sessionId: string,
  filePath: string
): Promise<{ content: string; encoding: string; mimeType: string }> => {
  const response = await apiFetch(
    `${COWORK_API_URL}/sessions/${sessionId}/file?path=${encodeURIComponent(filePath)}`
  );

  if (!response.ok) {
    throw new Error('Failed to fetch file content');
  }

  return response.json();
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
  const response = await apiFetch(`${COWORK_API_URL}/usage/total`);
  if (!response.ok) throw new Error('Failed to fetch usage');
  const data = await response.json();
  return data.usage;
};

