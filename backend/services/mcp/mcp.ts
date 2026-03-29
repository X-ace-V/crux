// services/mcp.ts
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

/** Map internal auth types to client-safe values (strip "opencode" references) */
const sanitizeAuthType = (authType: string): string => {
  if (authType === 'opencode_oauth') return 'oauth';
  return authType;
};


/**
 * Build MCP configuration for OpenCode startup.
 * Returns empty config — MCPs are added on-demand via client.mcp.add() with
 * enabled:true when the user connects them. This avoids the problem where
 * pre-registered MCPs (enabled:false) can't be updated or removed via the SDK,
 * leaving tools undiscoverable even after connect().
 */
export const buildMCPConfig = async (_userId?: string, _username?: string): Promise<MCPConfig> => {
  return {};
};

/**
 * Get list of connected MCPs (for plus menu)
 * Only returns MCPs that are actually connected by the user
 */
export const getConnectedMCPList = async (userId?: string, username?: string): Promise<MCPInfo[]> => {
  if (username) initCustomMCPs(username);
  const connectedMCPs: MCPInfo[] = [];

  for (const [id, authConfig] of Object.entries(MCP_AUTH_CONFIGS)) {
    const connected = userId ? await isConnectorConnected(userId, id) : false;
    if (!connected) continue;

    const info: MCPInfo = {
      id,
      name: authConfig.name,
      connected: true,
      authType: sanitizeAuthType(authConfig.authType),
    };
    if (username && isCustomMCP(username, id)) info.isCustom = true;
    connectedMCPs.push(info);
  }

  return connectedMCPs;
};

/**
 * Get list of all available MCPs (for connection UI)
 * Iterates MCP_AUTH_CONFIGS as source of truth (includes both built-in and custom MCPs)
 */
export const getAllMCPList = async (userId?: string, username?: string): Promise<MCPInfo[]> => {
  if (username) initCustomMCPs(username);
  const allMCPs: MCPInfo[] = [];

  for (const [id, authConfig] of Object.entries(MCP_AUTH_CONFIGS)) {
    const connected = userId ? await isConnectorConnected(userId, id) : false;
    if (connected) log.info(`[getAllMCPList] ${id} connected=true for user ${userId}`);
    const info: MCPInfo = {
      id,
      name: authConfig.name,
      connected,
      authType: sanitizeAuthType(authConfig.authType),
    };
    if (username && isCustomMCP(username, id)) info.isCustom = true;
    allMCPs.push(info);
  }

  return allMCPs;
};
