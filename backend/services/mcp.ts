// services/mcp.ts
import { getConnectorTokens } from './connectors.js';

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
      enabled: true,
    };
    console.log('[MCP] GitHub loaded from OAuth');
  }

  // Context7 - Library documentation lookup (no auth required)
  config.context7 = {
    type: 'remote',
    url: 'https://mcp.context7.com/mcp',
    enabled: true,
  };

  // Add more MCP servers here in the future:
  // 
  // if (process.env.SOME_OTHER_API_KEY) {
  //   config.someService = { ... };
  // }

  console.log(`[MCP] Loaded ${Object.keys(config).length} MCP servers:`, Object.keys(config));
  
  return config;
};