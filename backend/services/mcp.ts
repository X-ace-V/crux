// services/mcp.ts
import { isConnectorConnected, getConnectorAuthData } from './connectors.js';
import { MCP_AUTH_CONFIGS, initCustomMCPs, isCustomMCP, getGoogleWorkspaceCredentialPaths, hasGoogleWorkspaceCredentials } from './mcpAuth.js';
import { CDP_PORT } from '../config.js';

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
}

export interface MCPConfig {
  [serverName: string]: MCPServerConfig;
}

export interface MCPInfo {
  id: string;
  name: string;
  connected: boolean;
  requiresAuth: boolean;
  authType?: string;
  isCustom?: boolean;
}


/**
 * Build MCP configuration for OpenCode
 * Configures OAuth credentials for MCPs that need custom OAuth (like GitHub)
 */
export const buildMCPConfig = (): MCPConfig => {
  // Ensure custom MCPs are loaded from disk before building config
  initCustomMCPs();

  const config: MCPConfig = {};

  for (const [mcpId, authConfig] of Object.entries(MCP_AUTH_CONFIGS)) {
    // Local MCPs (stdio transport, e.g. browser-use, Gmail)
    if (authConfig.type === 'local') {
      const localConfig: MCPServerConfig = {
        type: 'local',
        command: authConfig.command,
        enabled: false,
      };

      // Inject Gmail credential paths as env vars
      if (mcpId === 'gmail' && hasGoogleWorkspaceCredentials()) {
        const paths = getGoogleWorkspaceCredentialPaths();
        localConfig.environment = {
          GOOGLE_WORKSPACE_OAUTH_PATH: paths.oauthKeysPath,
          GOOGLE_WORKSPACE_CREDENTIALS_PATH: paths.credentialsPath,
        };
      }

      // Inject CDP URL for browser-use MCP
      if (mcpId === 'browseruse') {
        localConfig.environment = {
          BROWSER_CDP_URL: `http://localhost:${CDP_PORT}`,
        };
      }

      config[mcpId] = localConfig;
      console.log(`[MCP] ${mcpId} configured as local MCP`);
      continue;
    }

    // Remote MCPs
    const mcpConfig: MCPServerConfig = {
      type: 'remote',
      url: authConfig.url,
      enabled: false,
    };

    // For custom OAuth MCPs (like GitHub), provide client credentials
    // This tells OpenCode to use these credentials instead of DCR
    if (authConfig.authType === 'custom_oauth' && authConfig.clientId && authConfig.clientSecret) {
      mcpConfig.oauth = {
        clientId: authConfig.clientId,
        clientSecret: authConfig.clientSecret,
      };
      console.log(`[MCP] ${mcpId} configured with custom OAuth credentials`);
    } else if (authConfig.authType === 'api_key') {
      // API key auth — inject as header
      mcpConfig.oauth = false;
      const authData = getConnectorAuthData(mcpId);
      const apiKey = authData?.credentials?.apiKey as string | undefined;
      if (apiKey) {
        mcpConfig.headers = { 'X-Goog-Api-Key': apiKey };
      }
      console.log(`[MCP] ${mcpId} configured with API key${apiKey ? '' : ' (key not set)'}`);
    } else if (authConfig.authType === 'none') {
      // No OAuth needed
      mcpConfig.oauth = false;
      console.log(`[MCP] ${mcpId} configured (no auth required)`);
    } else {
      // OpenCode handles OAuth via DCR
      console.log(`[MCP] ${mcpId} configured (OpenCode OAuth)`);
    }

    config[mcpId] = mcpConfig;
  }

  console.log(`[MCP] Loaded ${Object.keys(config).length} MCP servers:`, Object.keys(config));
  return config;
};

/**
 * Get list of connected MCPs (for plus menu)
 * Only returns MCPs that are actually connected by the user
 */
export const getConnectedMCPList = (): MCPInfo[] => {
  initCustomMCPs();
  const connectedMCPs: MCPInfo[] = [];

  for (const [id, authConfig] of Object.entries(MCP_AUTH_CONFIGS)) {
    if (!isConnectorConnected(id)) continue;

    const info: MCPInfo = {
      id,
      name: authConfig.name,
      connected: true,
      requiresAuth: authConfig.authType !== 'none',
      authType: authConfig.authType,
    };
    if (isCustomMCP(id)) info.isCustom = true;
    connectedMCPs.push(info);
  }

  return connectedMCPs;
};

/**
 * Get list of all available MCPs (for connection UI)
 * Iterates MCP_AUTH_CONFIGS as source of truth (includes both built-in and custom MCPs)
 */
export const getAllMCPList = (): MCPInfo[] => {
  initCustomMCPs();
  const allMCPs: MCPInfo[] = [];

  for (const [id, authConfig] of Object.entries(MCP_AUTH_CONFIGS)) {
    const info: MCPInfo = {
      id,
      name: authConfig.name,
      connected: isConnectorConnected(id),
      requiresAuth: authConfig.authType !== 'none',
      authType: authConfig.authType,
    };
    if (isCustomMCP(id)) info.isCustom = true;
    allMCPs.push(info);
  }

  return allMCPs;
};
