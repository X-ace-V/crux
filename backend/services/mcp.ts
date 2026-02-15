// services/mcp.ts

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

  // GitHub MCP Server
  if (process.env.GITHUB_PAT) {
    config.github = {
      type: 'remote',
      url: 'https://api.githubcopilot.com/mcp/',
      headers: {
        Authorization: `Bearer ${process.env.GITHUB_PAT}`,
      },
      enabled: true,
    };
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