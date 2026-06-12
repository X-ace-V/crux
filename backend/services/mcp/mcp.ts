// services/mcp/mcp.ts
import { isConnectorConnected } from './connectors.js';
import {
  MCP_AUTH_CONFIGS,
  initCustomMCPs,
  isCustomMCP,
  hasGoogleByokCredentials,
  hasGoogleWorkspaceCredentials,
  getGoogleCapabilities,
  isCloudCapableConnector,
} from './mcpAuth.js';
import { isCloudDevice } from '../../config/deviceKind.js';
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
  localOnly?: boolean,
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
  // Lets the plus menu hide machine-bound connectors when the chat runs on cloud.
  if (localOnly) {
    mcpInfo.localOnly = true;
  }

  if (username && isCustomMCP(username, id)) {
    mcpInfo.isCustom = true;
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
    // The cloud device never runs machine-bound connectors — keep them out of
    // its lists entirely (channel /mcp, etc.).
    if (isCloudDevice() && !isCloudCapableConnector(id)) continue;
    const connected = userId ? await isConnectorConnected(userId, id) : false;
    if (!connected) continue;

    const base = buildMcpInfo(
      id,
      authConfig.name,
      true,
      authConfig.authType,
      username,
      authConfig.requiresExtension,
      authConfig.setupInstructions,
      authConfig.localOnly,
    );
    connectedMcps.push(await enrichGoogleWorkspace(base, userId));
  }

  return connectedMcps;
};

export const getAllMCPList = async (userId?: string, username?: string): Promise<MCPInfo[]> => {
  if (username) initCustomMCPs(username);
  const allMcps: MCPInfo[] = [];

  for (const [id, authConfig] of Object.entries(MCP_AUTH_CONFIGS)) {
    // The cloud device never runs machine-bound connectors — hide them from
    // its /mcp list so a channel user can't try to connect computer-use/Chrome.
    if (isCloudDevice() && !isCloudCapableConnector(id)) continue;
    const connected = userId ? await isConnectorConnected(userId, id) : false;
    if (connected) log.debug(`[getAllMCPList] ${id} connected=true`);
    const base = buildMcpInfo(
      id,
      authConfig.name,
      connected,
      authConfig.authType,
      username,
      authConfig.requiresExtension,
      authConfig.setupInstructions,
      authConfig.localOnly,
    );
    allMcps.push(await enrichGoogleWorkspace(base, userId));
  }

  return allMcps;
};
