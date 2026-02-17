// api/coworkApi.ts

import type {
  InitRequest,
  InitResponse,
  ChatRequest,
  ChatSimpleRequest,
  ChatResponse,
  ChatSessionSummary,
  ChatSessionFull,
  UploadResponse,
  ChatImage,
  ResumeResponse,
  ConnectorStatus,
  MCPInfo,
  MCPStatusResponse
} from '../types/cowork';

const COWORK_API_URL = 'http://localhost:3000/api';

// --- Session CRUD APIs ---

/**
 * Fetch all sessions (for sidebar)
 */
export const fetchSessions = async (): Promise<ChatSessionSummary[]> => {
  const response = await fetch(`${COWORK_API_URL}/sessions`);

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
  const response = await fetch(`${COWORK_API_URL}/sessions/${sessionId}`);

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
  mode: 'simple' | 'opencode' = 'simple',
  folderPath: string | null = null
): Promise<ChatSessionFull> => {
  const response = await fetch(`${COWORK_API_URL}/sessions`, {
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
  updates: { title?: string; mode?: 'simple' | 'opencode'; folderPath?: string }
): Promise<ChatSessionFull> => {
  const response = await fetch(`${COWORK_API_URL}/sessions/${sessionId}`, {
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
  const response = await fetch(`${COWORK_API_URL}/sessions/${sessionId}`, {
    method: 'DELETE',
  });

  if (!response.ok) {
    throw new Error('Failed to delete session');
  }

  return true;
};

/**
 * Initialize OpenCode server with a folder path
 */
export const initCoworkSession = async (
  folderPath: string,
  sessionId: string,
  provider: string = 'google'
): Promise<InitResponse> => {
  const response = await fetch(`${COWORK_API_URL}/init`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ folderPath, sessionId, provider } as InitRequest),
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
  images?: ChatImage[]
): Promise<ChatResponse> => {
  const response = await fetch(`${COWORK_API_URL}/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      message,
      sessionId,
      agent,
      model,
      provider,
      images
    } as ChatRequest),
  });

  if (!response.ok) {
    const error = await response.json().catch(() => ({ error: 'Failed to send message' }));
    throw new Error(error.error || 'Failed to send message');
  }

  return response.json();
};

/**
 * Send message to simple chat (when no folder connected)
 */
export const sendSimpleMessage = async (
  message: string,
  sessionId: string
): Promise<ChatResponse> => {
  const response = await fetch(`${COWORK_API_URL}/chat-simple`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ message, sessionId } as ChatSimpleRequest),
  });

  if (!response.ok) {
    const error = await response.json().catch(() => ({ error: 'Failed to send message' }));
    throw new Error(error.error || 'Failed to send message');
  }

  return response.json();
};

/**
 * Upload an image for use in chat
 */
export const uploadImage = async (file: File): Promise<UploadResponse> => {
  const formData = new FormData();
  formData.append('file', file);

  const response = await fetch(`${COWORK_API_URL}/upload/image`, {
    method: 'POST',
    body: formData,
  });

  if (!response.ok) {
    const error = await response.json().catch(() => ({ error: 'Upload failed' }));
    throw new Error(error.error || 'Failed to upload image');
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
  const response = await fetch(`${COWORK_API_URL}/sessions/${sessionId}/resume`, {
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

// --- Connector OAuth APIs ---

/**
 * Fetch all connectors and their status
 */
export const fetchConnectors = async (): Promise<ConnectorStatus[]> => {
  const response = await fetch(`${COWORK_API_URL}/connectors`);

  if (!response.ok) {
    throw new Error('Failed to fetch connectors');
  }

  const data = await response.json();
  return data.connectors;
};

/**
 * Get OAuth URL for a service
 */
export const getOAuthUrl = async (service: string): Promise<string> => {
  const response = await fetch(`${COWORK_API_URL}/oauth/${service}/url`);

  if (!response.ok) {
    throw new Error(`Failed to get OAuth URL for ${service}`);
  }

  const data = await response.json();
  return data.url;
};

/**
 * Disconnect a service
 */
export const disconnectService = async (service: string): Promise<boolean> => {
  const response = await fetch(`${COWORK_API_URL}/oauth/${service}/disconnect`, {
    method: 'POST',
  });

  if (!response.ok) {
    throw new Error(`Failed to disconnect ${service}`);
  }

  return true;
};

// --- MCP APIs ---

/**
 * Fetch available MCPs for the plus menu (MCPs ready to use)
 */
export const fetchAvailableMCPs = async (): Promise<MCPInfo[]> => {
  const response = await fetch(`${COWORK_API_URL}/mcp/available`);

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
  const response = await fetch(`${COWORK_API_URL}/mcp/status`);

  if (!response.ok) {
    throw new Error('Failed to get MCP status');
  }

  return response.json();
};

/**
 * Connect an MCP to the OpenCode session
 */
export const connectMCP = async (mcpId: string): Promise<void> => {
  const response = await fetch(`${COWORK_API_URL}/mcp/${mcpId}/connect`, {
    method: 'POST',
  });

  if (!response.ok) {
    const error = await response.json().catch(() => ({ error: 'Failed to connect MCP' }));
    throw new Error(error.error || `Failed to connect ${mcpId}`);
  }
};

/**
 * Disconnect an MCP from the OpenCode session
 */
export const disconnectMCP = async (mcpId: string): Promise<void> => {
  const response = await fetch(`${COWORK_API_URL}/mcp/${mcpId}/disconnect`, {
    method: 'POST',
  });

  if (!response.ok) {
    const error = await response.json().catch(() => ({ error: 'Failed to disconnect MCP' }));
    throw new Error(error.error || `Failed to disconnect ${mcpId}`);
  }
};

/**
 * Authenticate MCP via OpenCode's built-in auth flow (opens browser)
 * Used for MCPs like Notion that use OpenCode's mcp.auth.authenticate()
 */
export const authMCP = async (mcpId: string): Promise<void> => {
  const response = await fetch(`${COWORK_API_URL}/mcp/${mcpId}/auth`, {
    method: 'POST',
  });

  if (!response.ok) {
    const error = await response.json().catch(() => ({ error: 'Failed to authenticate MCP' }));
    throw new Error(error.error || `Failed to authenticate ${mcpId}`);
  }
};