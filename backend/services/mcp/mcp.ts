// services/mcp/mcp.ts
import { isConnectorConnected } from './connectors.js';
import { MCP_AUTH_CONFIGS, initCustomMCPs, isCustomMCP } from './mcpAuth.js';
import { createLogger } from '../../utils/logger.js';

const log = createLogger('MCP');

export interface MCPServerConfig {
  type: 'remote' | 'local';
  url?: string;
  command?: string[];
  enabled: boolean;
  environment?: Record<string, string>;
  headers?: Record<string, string>;
  oauth?: {
    clientId: string;
    clientSecret: string;
  } | false;
  timeout?: number;
}

export interface MCPConfig {
  [serverName: string]: MCPServerConfig;
}

export interface MCPInfo {
  id: string;
  name: string;
  connected: boolean;
  authType?: string;
  isCustom?: boolean;
  available?: boolean;
}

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
): MCPInfo => {
  const mcpInfo: MCPInfo = {
    id,
    name,
    connected,
    authType: sanitizeAuthType(authType),
  };

  if (username && isCustomMCP(username, id)) {
    mcpInfo.isCustom = true;
  }

  return mcpInfo;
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
    const connected = userId ? await isConnectorConnected(userId, id) : false;
    if (!connected) continue;

    connectedMcps.push(buildMcpInfo(id, authConfig.name, true, authConfig.authType, username));
  }

  return connectedMcps;
};

export const getAllMCPList = async (userId?: string, username?: string): Promise<MCPInfo[]> => {
  if (username) initCustomMCPs(username);
  const allMcps: MCPInfo[] = [];

  for (const [id, authConfig] of Object.entries(MCP_AUTH_CONFIGS)) {
    const connected = userId ? await isConnectorConnected(userId, id) : false;
    if (connected) log.info(`[getAllMCPList] ${id} connected=true for user ${userId}`);
    allMcps.push(buildMcpInfo(id, authConfig.name, connected, authConfig.authType, username));
  }

  return allMcps;
};
