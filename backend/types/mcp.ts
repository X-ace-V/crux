// types/mcp.ts
// Shared type definitions for the MCP (Model Context Protocol) layer

// ── Server Config Types ──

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

// Index signature — keyed by server name in mcp.json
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
  requiresExtension?: boolean;
  setupInstructions?: string;
  // True for machine-bound connectors that can't run on the cloud device. The
  // plus menu hides these when the chat runtime is 'cloud'.
  localOnly?: boolean;
  // BYOK-aware connectors (currently just Google Workspace) attach a per-
  // service capability map computed by preflight, so the UI can show
  // "Gmail: ok, Drive: needs setup" without a second round-trip.
  capabilities?: Record<string, { status: string; message: string; fixUrl?: string }>;
  byokRequired?: boolean;
  hasByok?: boolean;
}

// ── Auth Types ──

export type MCPAuthType = 'opencode_oauth' | 'custom_oauth' | 'api_key' | 'mcp_url' | 'none';

export interface MCPAuthConfig {
  id: string;
  name: string;
  url?: string;
  authType: MCPAuthType;
  type?: 'local' | 'remote';
  command?: string[];
  env?: Record<string, string>;
  clientId?: string;
  clientSecret?: string;
  authorizationUrl?: string;
  tokenUrl?: string;
  scopes?: string[];
  extraAuthParams?: Record<string, string>;
  tokenContentType?: 'json' | 'form';
  requiresExtension?: boolean;
  setupInstructions?: string;
  // Machine-bound connectors (computer-use, Chrome extension, any local-stdio
  // custom MCP) that act on the user's physical PC. NEVER synced to or run on
  // the cloud device — they only make sense on the desktop. See
  // isCloudCapableConnector() in mcpAuth.ts.
  localOnly?: boolean;
}

// Custom MCP config stored per-user
export interface CustomMCPConfig {
  id: string;
  name: string;
  url?: string;
  type: 'remote' | 'local';
  authType: MCPAuthType;
  clientId?: string;
  clientSecret?: string;
  command?: string[];
  env?: Record<string, string>;
  isCustom: true;
  addedAt: string;
  // Resolved reachability for this custom MCP. The user picks a scope when
  // adding it (local vs public), but this stored value is ALWAYS the resolved
  // truth = userChoice OR auto-detection (loopback/private URL or stdio). So a
  // user who marks a localhost URL "public" still gets localOnly=true here.
  // Never synced to / run on the cloud device when true. See
  // isMachineBoundCustomMCP() in services/mcp/mcpAuth.ts.
  localOnly?: boolean;
}

// ── Connector Types ──

export interface ConnectorInfo {
  id: string;
  name: string;
  connected: boolean;
  connectedAt?: string | null;
  accountEmail?: string | null;
}
