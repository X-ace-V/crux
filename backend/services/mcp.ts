// services/mcp.ts
import { getAllConnectors } from './connectors.js';
import { MCP_AUTH_CONFIGS } from './mcpAuth.js';

export interface MCPServerConfig {
  type: 'remote' | 'local';
  url?: string;
  command?: string[];
  enabled: boolean;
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
  requiresExtension?: boolean;
  setupInstructions?: string;
}

// MCP URL mappings (derived from auth configs, only remote MCPs with URLs)
export const MCP_URLS: Record<string, string> = Object.fromEntries(
  Object.entries(MCP_AUTH_CONFIGS)
    .filter(([, config]) => config.url)
    .map(([id, config]) => [id, config.url!])
);

// MCP display names
const MCP_NAMES: Record<string, string> = Object.fromEntries(
  Object.entries(MCP_AUTH_CONFIGS).map(([id, config]) => [id, config.name])
);

/**
 * Build MCP configuration for OpenCode
 * Configures OAuth credentials for MCPs that need custom OAuth (like GitHub)
 */
export const buildMCPConfig = (): MCPConfig => {
  const config: MCPConfig = {};

  for (const [mcpId, authConfig] of Object.entries(MCP_AUTH_CONFIGS)) {
    // Local MCPs (stdio transport, e.g. BrowserMCP)
    if (authConfig.type === 'local') {
      config[mcpId] = {
        type: 'local',
        command: authConfig.command,
        enabled: false,
      };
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
  const connectedMCPs: MCPInfo[] = [];

  const connectors = getAllConnectors();
  for (const connector of connectors) {
    if (connector.connected && MCP_AUTH_CONFIGS[connector.id]) {
      const authConfig = MCP_AUTH_CONFIGS[connector.id];
      connectedMCPs.push({
        id: connector.id,
        name: MCP_NAMES[connector.id] || connector.name,
        connected: true,
        requiresAuth: authConfig.authType !== 'none',
        requiresExtension: authConfig.requiresExtension,
        setupInstructions: authConfig.setupInstructions,
      });
    }
  }

  return connectedMCPs;
};

/**
 * Get list of all available MCPs (for connection UI)
 */
export const getAllMCPList = (): MCPInfo[] => {
  const connectors = getAllConnectors();
  const allMCPs: MCPInfo[] = [];

  for (const connector of connectors) {
    if (MCP_AUTH_CONFIGS[connector.id]) {
      const authConfig = MCP_AUTH_CONFIGS[connector.id];
      allMCPs.push({
        id: connector.id,
        name: MCP_NAMES[connector.id] || connector.name,
        connected: connector.connected,
        requiresAuth: authConfig.authType !== 'none',
        requiresExtension: authConfig.requiresExtension,
        setupInstructions: authConfig.setupInstructions,
      });
    }
  }

  return allMCPs;
};
