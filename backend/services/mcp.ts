// services/mcp.ts
import { getConnectorTokens, getAllConnectors } from './connectors.js';

export interface MCPServerConfig {
  type: 'remote' | 'local';
  url?: string;
  command?: string[];
  headers?: Record<string, string>;
  environment?: Record<string, string>;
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
 */
export const buildMCPConfig = (): MCPConfig => {
  const config: MCPConfig = {};

  // GitHub MCP Server (OAuth only)
  const githubTokens = getConnectorTokens('github');
  if (githubTokens?.accessToken) {
    config.github = {
      type: 'remote',
      url: 'https://api.githubcopilot.com/mcp/',
      headers: {
        Authorization: `Bearer ${githubTokens.accessToken}`,
      },
      enabled: false,
    };
    console.log('[MCP] GitHub loaded from OAuth');
  }

  // Notion MCP Server (OAuth only)
  const notionTokens = getConnectorTokens('notion');
  if (notionTokens?.accessToken) {
    config.notion = {
      type: 'remote',
      url: 'https://mcp.notion.com/mcp',
      headers: {
        Authorization: `Bearer ${notionTokens.accessToken}`,
      },
      enabled: false,
    };
    console.log('[MCP] Notion loaded from OAuth');
  }

  // Context7 - Library documentation lookup (no auth required)
  config.context7 = {
    type: 'remote',
    url: 'https://mcp.context7.com/mcp',
    enabled: false,
  };

  // Add more MCP servers here in the future:
  // 
  // if (process.env.SOME_OTHER_API_KEY) {
  //   config.someService = { ... };
  // }

  console.log(`[MCP] Loaded ${Object.keys(config).length} MCP servers:`, Object.keys(config));

  return config;
};

/**
 * Get list of connected MCPs (for plus menu)
 * Returns only MCPs that have valid tokens/are ready to use
 */
export const getConnectedMCPList = (): MCPInfo[] => {
  const connectedMCPs: MCPInfo[] = [];

  // Check OAuth-based MCPs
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

