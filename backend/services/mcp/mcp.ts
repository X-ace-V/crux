// services/mcp/mcp.ts
import { isConnectorConnected, getConnectorAuthData } from './connectors.js';
import {
  MCP_AUTH_CONFIGS,
  initCustomMCPs,
  isCustomMCP,
  hasGoogleByokCredentials,
  hasGoogleWorkspaceCredentials,
  getGoogleCapabilities,
  getConnectorAuthError,
} from './mcpAuth.js';
import type { MCPAuthConfig } from './mcpAuth.js';
import { createLogger } from '../../utils/logger.js';
import type { MCPServerConfig, MCPConfig, MCPInfo } from '../../types/mcp.js';

export type { MCPServerConfig, MCPConfig, MCPInfo };

const log = createLogger('MCP');

// ── Helpers ──

const sanitizeAuthType = (authType: string): string => {
  if (authType === 'opencode_oauth') return 'oauth';
  return authType;
};

const buildMcpInfo = (
  id: string,
  name: string,
  connected: boolean,
  authType: string,
  username?: string,
  requiresExtension?: boolean,
  setupInstructions?: string,
): MCPInfo => {
  const mcpInfo: MCPInfo = {
    id,
    name,
    connected,
    authType: sanitizeAuthType(authType),
  };

  if (requiresExtension) {
    mcpInfo.requiresExtension = true;
  }
  if (setupInstructions) {
    mcpInfo.setupInstructions = setupInstructions;
  }

  if (username && isCustomMCP(username, id)) {
    mcpInfo.isCustom = true;
    if (MCP_AUTH_CONFIGS[id]?.secretsLocked) mcpInfo.secretsLocked = true;
  }

  // Google Workspace = BYOK; the UI uses these flags to swap the Connect
  // button for the BYOK modal until credentials are saved.
  if (id === 'gmail') {
    mcpInfo.byokRequired = true;
  }

  return mcpInfo;
};

const enrichGoogleWorkspace = async (info: MCPInfo, userId?: string): Promise<MCPInfo> => {
  if (info.id !== 'gmail' || !userId) return info;
  const [hasByok, hasTokens, capabilities] = await Promise.all([
    hasGoogleByokCredentials(userId),
    hasGoogleWorkspaceCredentials(userId),
    getGoogleCapabilities(userId),
  ]);
  // For Google specifically, "connected" requires real access tokens — not
  // just a `connected` flag in the DB (which could be stale from earlier
  // versions of the BYOK save path). This protects users upgrading to the
  // patched build from a half-connected state.
  return {
    ...info,
    connected: info.connected && hasTokens,
    hasByok,
    capabilities: capabilities || undefined,
  };
};

// An api_key connector counts as connected only with a saved key: a GitHub row
// left by the old OAuth flow holds just an accessToken, so it shows as
// disconnected and Connect asks for a PAT.
const isConnected = async (userId: string | undefined, id: string, authConfig: MCPAuthConfig): Promise<boolean> => {
  if (!userId || !(await isConnectorConnected(userId, id))) return false;
  if (authConfig.authType !== 'api_key') return true;
  return !!(await getConnectorAuthData(userId, id))?.credentials?.apiKey;
};

// ── Public API ──

// MCPs are added on demand through `client.mcp.add()` when a user connects them.
// Keeping startup config empty avoids stale disabled registrations that the SDK cannot update cleanly.
export const buildMCPConfig = async (_userId?: string, _username?: string): Promise<MCPConfig> => {
  return {};
};

export const getConnectedMCPList = async (userId?: string, username?: string): Promise<MCPInfo[]> => {
  if (username) initCustomMCPs(username);
  const connectedMcps: MCPInfo[] = [];

  for (const [id, authConfig] of Object.entries(MCP_AUTH_CONFIGS)) {
    if (!(await isConnected(userId, id, authConfig))) continue;

    const base = buildMcpInfo(
      id,
      authConfig.name,
      true,
      authConfig.authType,
      username,
      authConfig.requiresExtension,
      authConfig.setupInstructions,
    );
    connectedMcps.push(await enrichGoogleWorkspace(base, userId));
  }

  return connectedMcps;
};

export const getAllMCPList = async (userId?: string, username?: string): Promise<MCPInfo[]> => {
  if (username) initCustomMCPs(username);
  const allMcps: MCPInfo[] = [];

  for (const [id, authConfig] of Object.entries(MCP_AUTH_CONFIGS)) {
    const connected = await isConnected(userId, id, authConfig);
    if (connected) log.debug(`[getAllMCPList] ${id} connected=true`);
    const base = buildMcpInfo(
      id,
      authConfig.name,
      connected,
      authConfig.authType,
      username,
      authConfig.requiresExtension,
      authConfig.setupInstructions,
    );
    const authError = connected ? undefined : getConnectorAuthError(id);
    if (authError) base.authError = authError;
    allMcps.push(await enrichGoogleWorkspace(base, userId));
  }

  return allMcps;
};
