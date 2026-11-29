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
  // BYOK-aware connectors (currently just Google Workspace) attach a per-
  // service capability map computed by preflight, so the UI can show
  // "Gmail: ok, Drive: needs setup" without a second round-trip.
  capabilities?: Record<string, { status: string; message: string; fixUrl?: string }>;
  byokRequired?: boolean;
  hasByok?: boolean;
  // Last OAuth failure for this connector (cleared when a new sign-in starts).
  authError?: string;
  // Custom MCP whose saved env/headers can't be decrypted with this ENCRYPTION_KEY.
  secretsLocked?: boolean;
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
  // Extra HTTP headers for a remote MCP (custom connectors), e.g. Authorization.
  headers?: Record<string, string>;
  isCustom?: boolean;
  secretsLocked?: boolean;
  authorizationUrl?: string;
  tokenUrl?: string;
  scopes?: string[];
  extraAuthParams?: Record<string, string>;
  tokenContentType?: 'json' | 'form';
  requiresExtension?: boolean;
  setupInstructions?: string;
}

// Custom MCP config stored per-user
export interface CustomMCPConfig {
  id: string;
  name: string;
  url?: string;
  type: 'remote' | 'local';
  authType: MCPAuthType;
  command?: string[];
  env?: Record<string, string>;
  headers?: Record<string, string>;
  /** Saved secrets blob that could not be decrypted; written back as is until new secrets replace it. */
  lockedSecrets?: string;
  isCustom: true;
  addedAt: string;
}

// ── Connector Types ──

export interface ConnectorInfo {
  id: string;
  name: string;
  connected: boolean;
  connectedAt?: string | null;
  accountEmail?: string | null;
}
