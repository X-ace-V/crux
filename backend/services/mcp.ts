// services/mcp.ts
import { getAllConnectors } from './connectors.js';

export interface MCPServerConfig {
  type: 'remote' | 'local';
  url?: string;
  command?: string[];
  enabled: boolean;
}

export interface MCPConfig {
  [serverName: string]: MCPServerConfig;
}

export interface MCPInfo {
  id: string;
  name: string;
  connected: boolean;
}

// MCP URL mappings (exported for use in routes)
export const MCP_URLS: Record<string, string> = {
  github: 'https://api.githubcopilot.com/mcp/',
  notion: 'https://mcp.notion.com/mcp',
  context7: 'https://mcp.context7.com/mcp',
};

// MCP display names
const MCP_NAMES: Record<string, string> = {
  github: 'GitHub',
  notion: 'Notion',
  context7: 'Context7',
};

/**
 * Build MCP configuration from available servers
 * All MCPs use OpenCode's built-in OAuth - no headers needed
 */
export const buildMCPConfig = (): MCPConfig => {
  const config: MCPConfig = {};

  // GitHub MCP Server (OAuth via OpenCode)
  config.github = {
    type: 'remote',
    url: MCP_URLS.github,
    enabled: false,
  };

  // Notion MCP (OAuth via OpenCode)
  config.notion = {
    type: 'remote',
    url: MCP_URLS.notion,
    enabled: false,
  };

  // Context7 - Library documentation lookup (no auth required)
  config.context7 = {
    type: 'remote',
    url: MCP_URLS.context7,
    enabled: false,
  };

  console.log(`[MCP] Loaded ${Object.keys(config).length} MCP servers:`, Object.keys(config));

  return config;
};

/**
 * Get list of connected MCPs (for plus menu)
 * Returns only MCPs that have been authenticated
 */
export const getConnectedMCPList = (): MCPInfo[] => {
  const connectedMCPs: MCPInfo[] = [];

  // Check connector status for OAuth-based MCPs
  const connectors = getAllConnectors();
  for (const connector of connectors) {
    if (connector.connected && MCP_URLS[connector.id]) {
      connectedMCPs.push({
        id: connector.id,
        name: MCP_NAMES[connector.id] || connector.name,
        connected: true,
      });
    }
  }

  // Context7 is always available (no auth required)
  connectedMCPs.push({
    id: 'context7',
    name: 'Context7',
    connected: true,
  });

  return connectedMCPs;
};
