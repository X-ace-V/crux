// services/mcp.ts
import { isConnectorConnected, getConnectorAuthData } from './connectors.js';
import { MCP_AUTH_CONFIGS, initCustomMCPs, isCustomMCP, getGoogleWorkspaceCredentialPaths, hasGoogleWorkspaceCredentials } from './mcpAuth.js';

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
  requiresAuth: boolean;
  authType?: string;
  isCustom?: boolean;
  available?: boolean;
}


/**
 * Build MCP configuration for OpenCode
 * Configures OAuth credentials for MCPs that need custom OAuth (like GitHub)
 * Now requires userId for per-user connector data access
 */
export const buildMCPConfig = async (userId?: string, username?: string): Promise<MCPConfig> => {
  // Ensure custom MCPs are loaded from disk before building config
  if (username) initCustomMCPs(username);

  const config: MCPConfig = {};

  for (const [mcpId, authConfig] of Object.entries(MCP_AUTH_CONFIGS)) {
    // Local MCPs (stdio transport, e.g. Gmail)
    if (authConfig.type === 'local') {
      const localConfig: MCPServerConfig = {
        type: 'local',
        command: authConfig.command,
        enabled: false,
      };

      // Inject Gmail credential paths as env vars
      if (mcpId === 'gmail' && userId && await hasGoogleWorkspaceCredentials(userId)) {
        const paths = await getGoogleWorkspaceCredentialPaths(userId);
        localConfig.environment = {
          GOOGLE_WORKSPACE_OAUTH_PATH: paths.oauthKeysPath,
          GOOGLE_WORKSPACE_CREDENTIALS_PATH: paths.credentialsPath,
        };
      }

      // Inject env vars for custom local MCPs
      if (authConfig.env && Object.keys(authConfig.env).length > 0) {
        localConfig.environment = { ...localConfig.environment, ...authConfig.env };
      }

      // Custom local MCPs (e.g. puppeteer) may need to download packages via npx
      // on first run — use a very long timeout so slow connections aren't cut off
      if (username && isCustomMCP(username, mcpId)) {
        localConfig.timeout = 300000; // 5 minutes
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
      if (userId) {
        const authData = await getConnectorAuthData(userId, mcpId);
        const apiKey = authData?.credentials?.apiKey as string | undefined;
        if (apiKey) {
          mcpConfig.headers = { 'X-Goog-Api-Key': apiKey };
        }
        console.log(`[MCP] ${mcpId} configured with API key${apiKey ? '' : ' (key not set)'}`);
      }
    } else if (authConfig.authType === 'mcp_url') {
      mcpConfig.oauth = false;
      if (userId) {
        const authData = await getConnectorAuthData(userId, mcpId);
        const mcpUrl = authData?.credentials?.mcpUrl as string | undefined;
        if (mcpUrl) {
          mcpConfig.url = mcpUrl;
        }
        console.log(`[MCP] ${mcpId} configured with MCP URL${mcpUrl ? '' : ' (URL not set)'}`);
      }
    } else if (authConfig.authType === 'none') {
      // No OAuth needed
      mcpConfig.oauth = false;
      // Chrome bridge tools/list contacts the extension which can take time
      if (mcpId === 'chrome-browser') {
        mcpConfig.timeout = 30000;
      }
      console.log(`[MCP] ${mcpId} configured (no auth required)`);
    } else {
      // OpenCode handles OAuth via DCR
      console.log(`[MCP] ${mcpId} configured (OpenCode OAuth)`);
    }

    // Skip remote MCPs that have no valid URL — OpenCode rejects undefined url
    if (!mcpConfig.url) {
      console.log(`[MCP] ${mcpId} skipped (no valid URL)`);
      continue;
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
      requiresAuth: authConfig.authType !== 'none',
      authType: authConfig.authType,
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
    const info: MCPInfo = {
      id,
      name: authConfig.name,
      connected,
      requiresAuth: authConfig.authType !== 'none',
      authType: authConfig.authType,
    };
    if (username && isCustomMCP(username, id)) info.isCustom = true;
    allMCPs.push(info);
  }

  return allMCPs;
};
