// services/mcpAuth.ts
// Handles different MCP authentication mechanisms

import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';
import { state } from '../../state.js';
import { saveConnectorAuthData, hasConnectorAuthData, getConnectorAuthData } from './connectors.js';
import { CUSTOM_MCPS_PATH, CRUX_DATA_DIR, DEEP_RESEARCH_PORT } from '../../config.js';
import { safeReadJSON, safeWriteJSON } from '../storage/storage.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Auth types for different MCPs
export type MCPAuthType = 'opencode_oauth' | 'custom_oauth' | 'api_key' | 'mcp_url' | 'none';

export interface MCPAuthConfig {
  id: string;
  name: string;
  url?: string;
  authType: MCPAuthType;
  // Local vs remote MCP
  type?: 'local' | 'remote';
  // For local MCPs (stdio transport)
  command?: string[];
  // Environment variables for local MCPs
  env?: Record<string, string>;
  // For custom_oauth (MCPs that don't support DCR like GitHub)
  clientId?: string;
  clientSecret?: string;
  authorizationUrl?: string;
  tokenUrl?: string;
  scopes?: string[];
  // Extra query params for authorization URL (e.g. Google needs access_type, prompt, response_type)
  extraAuthParams?: Record<string, string>;
  // Token endpoint content type — Google requires 'form' (application/x-www-form-urlencoded)
  tokenContentType?: 'json' | 'form';
}

// Custom MCP config stored in data/custom-mcps.json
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
}

// MCP configurations with their auth requirements
export const MCP_AUTH_CONFIGS: Record<string, MCPAuthConfig> = {
  github: {
    id: 'github',
    name: 'GitHub',
    url: 'https://api.githubcopilot.com/mcp/',
    authType: 'custom_oauth',
    clientId: process.env.GITHUB_CLIENT_ID,
    clientSecret: process.env.GITHUB_CLIENT_SECRET,
    authorizationUrl: 'https://github.com/login/oauth/authorize',
    tokenUrl: 'https://github.com/login/oauth/access_token',
    scopes: ['repo', 'read:org', 'read:user'],
  },
  notion: {
    id: 'notion',
    name: 'Notion',
    url: 'https://mcp.notion.com/mcp',
    authType: 'opencode_oauth', // Notion supports DCR, OpenCode handles it
  },
  context7: {
    id: 'context7',
    name: 'Context7',
    url: 'https://mcp.context7.com/mcp',
    authType: 'none', // No auth required
  },
  canva: {
    id: 'canva',
    name: 'Canva',
    url: 'https://mcp.canva.com/mcp',
    authType: 'opencode_oauth', // Canva supports DCR, OpenCode handles it
  },
  excalidraw: {
    id: 'excalidraw',
    name: 'Excalidraw',
    url: 'https://mcp.excalidraw.com/mcp',
    authType: 'none',
  },
  stitch: {
    id: 'stitch',
    name: 'Stitch',
    url: 'https://stitch.googleapis.com/mcp',
    authType: 'api_key',
  },
  'chrome-browser': {
    id: 'chrome-browser',
    name: 'Chrome Browser',
    // Proxied through our backend to fix SSE 400→405 compatibility
    url: `http://127.0.0.1:3000/api/chrome-mcp`,
    authType: 'none',
    type: 'remote',
  },
  remotion: {
    id: 'remotion',
    name: 'Remotion',
    url: process.env.REMOTION_MCP_URL || 'https://still-feather-l5mwy.run.mcp-use.com/mcp',
    authType: 'none',
    type: 'remote',
  },
  'deep-research': {
    id: 'deep-research',
    name: 'Deep Research',
    url: `http://localhost:${DEEP_RESEARCH_PORT}/api/mcp/sse`,
    authType: 'none',
    type: 'remote',
  },
  framer: {
    id: 'framer',
    name: 'Framer',
    // URL is user-specific, stored in connectors.json as credentials.mcpUrl
    authType: 'mcp_url',
    type: 'remote',
  },
  gmail: {
    id: 'gmail',
    name: 'Google Workspace',
    authType: 'custom_oauth',
    type: 'local',
    command: ['npx', 'tsx', path.resolve(__dirname, '..', '..', 'google-workspace', 'index.ts')],
    clientId: process.env.GOOGLE_CLIENT_ID,
    clientSecret: process.env.GOOGLE_CLIENT_SECRET,
    authorizationUrl: 'https://accounts.google.com/o/oauth2/v2/auth',
    tokenUrl: 'https://oauth2.googleapis.com/token',
    scopes: [
      'https://www.googleapis.com/auth/gmail.modify',
      'https://www.googleapis.com/auth/gmail.send',
      'https://www.googleapis.com/auth/gmail.compose',
      'https://www.googleapis.com/auth/gmail.settings.basic',
      'https://www.googleapis.com/auth/calendar.readonly',
      'https://www.googleapis.com/auth/calendar.events',
      'https://www.googleapis.com/auth/spreadsheets',
      'https://www.googleapis.com/auth/drive',
      'https://www.googleapis.com/auth/presentations',
    ],
    extraAuthParams: { access_type: 'offline', prompt: 'consent', response_type: 'code' },
    tokenContentType: 'form',
  },
};

// Get auth config for an MCP
export const getMCPAuthConfig = (mcpId: string): MCPAuthConfig | null => {
  return MCP_AUTH_CONFIGS[mcpId] || null;
};

// Check if MCP requires custom OAuth (not supported by OpenCode auto-flow)
export const requiresCustomOAuth = (mcpId: string): boolean => {
  const config = MCP_AUTH_CONFIGS[mcpId];
  return config?.authType === 'custom_oauth';
};

// Check if MCP requires any authentication
// mcp_url auth is baked into the URL itself — no separate OAuth/API-key flow needed
export const requiresAuth = (mcpId: string): boolean => {
  const config = MCP_AUTH_CONFIGS[mcpId];
  return config?.authType !== 'none' && config?.authType !== 'mcp_url';
};

/**
 * Generate OAuth URL for MCPs that need custom OAuth (like GitHub)
 * Returns the URL to redirect user for authorization
 */
export const generateCustomOAuthUrl = (mcpId: string, callbackUrl: string): string | null => {
  const config = MCP_AUTH_CONFIGS[mcpId];

  if (!config || config.authType !== 'custom_oauth') {
    return null;
  }

  if (!config.clientId || !config.authorizationUrl) {
    console.error(`[MCPAuth] Missing OAuth config for ${mcpId}`);
    return null;
  }

  const state = Buffer.from(JSON.stringify({
    mcp: mcpId,
    timestamp: Date.now(),
  })).toString('base64');

  const url = new URL(config.authorizationUrl);
  url.searchParams.set('client_id', config.clientId);
  url.searchParams.set('redirect_uri', callbackUrl);
  url.searchParams.set('state', state);

  if (config.scopes?.length) {
    url.searchParams.set('scope', config.scopes.join(' '));
  }

  // Append extra auth params (e.g. access_type, prompt for Google)
  if (config.extraAuthParams) {
    for (const [key, value] of Object.entries(config.extraAuthParams)) {
      url.searchParams.set(key, value);
    }
  }

  console.log(`[MCPAuth] Generated OAuth URL for ${mcpId}`);
  return url.toString();
};

/**
 * Exchange authorization code for access token (for custom OAuth MCPs)
 */
export const exchangeCodeForToken = async (
  mcpId: string,
  code: string,
  callbackUrl: string
): Promise<{ accessToken: string; refreshToken?: string; tokenType?: string; scope?: string; expiresIn?: number } | null> => {
  const config = MCP_AUTH_CONFIGS[mcpId];

  if (!config || config.authType !== 'custom_oauth') {
    return null;
  }

  if (!config.clientId || !config.clientSecret || !config.tokenUrl) {
    console.error(`[MCPAuth] Missing OAuth config for token exchange: ${mcpId}`);
    return null;
  }

  try {
    const params: Record<string, string> = {
      client_id: config.clientId,
      client_secret: config.clientSecret,
      code,
      redirect_uri: callbackUrl,
      grant_type: 'authorization_code',
    };

    const useForm = config.tokenContentType === 'form';

    const response = await fetch(config.tokenUrl, {
      method: 'POST',
      headers: {
        'Content-Type': useForm ? 'application/x-www-form-urlencoded' : 'application/json',
        'Accept': 'application/json',
      },
      body: useForm
        ? new URLSearchParams(params).toString()
        : JSON.stringify(params),
    });

    const data = await response.json() as {
      access_token?: string;
      refresh_token?: string;
      token_type?: string;
      scope?: string;
      expires_in?: number;
      error?: string;
      error_description?: string;
    };

    if (data.error || !data.access_token) {
      console.error(`[MCPAuth] Token exchange failed for ${mcpId}:`, data.error_description || data.error);
      return null;
    }

    console.log(`[MCPAuth] Token exchange successful for ${mcpId}`);
    return {
      accessToken: data.access_token,
      refreshToken: data.refresh_token,
      tokenType: data.token_type,
      scope: data.scope,
      expiresIn: data.expires_in,
    };
  } catch (err) {
    console.error(`[MCPAuth] Token exchange error for ${mcpId}:`, err);
    return null;
  }
};

/**
 * Authenticate MCP using OpenCode's built-in OAuth (for MCPs that support DCR)
 */
export const authenticateViaOpenCode = async (mcpId: string): Promise<boolean> => {
  if (!state.client) {
    console.error('[MCPAuth] OpenCode client not initialized');
    return false;
  }

  const config = MCP_AUTH_CONFIGS[mcpId];
  if (!config || config.authType !== 'opencode_oauth') {
    console.error(`[MCPAuth] ${mcpId} doesn't use OpenCode OAuth`);
    return false;
  }

  try {
    console.log(`[MCPAuth] Starting OpenCode OAuth for ${mcpId}`);
    await state.client.mcp.auth.authenticate({
      path: { name: mcpId },
    });
    console.log(`[MCPAuth] OpenCode OAuth completed for ${mcpId}`);
    return true;
  } catch (err) {
    console.error(`[MCPAuth] OpenCode OAuth error for ${mcpId}:`, err);
    return false;
  }
};

// ============================================
// Google Workspace Credential Storage
// Credentials are stored inline in connectors.json.
// When the MCP process is spawned, temp files are written
// (the MCP reads credentials from file paths via env vars).
// ============================================

const GOOGLE_CONNECTOR_ID = 'gmail';

/**
 * Save Google credentials into connectors.json under the gmail connector's authData
 */
export const saveGoogleCredentials = (tokens: {
  access_token: string;
  refresh_token: string;
  scope: string;
  token_type: string;
  expiry_date: number;
}): void => {
  const oauthKeys = {
    installed: {
      client_id: process.env.GOOGLE_CLIENT_ID || '',
      client_secret: process.env.GOOGLE_CLIENT_SECRET || '',
      redirect_uris: ['http://localhost'],
    },
  };

  saveConnectorAuthData(GOOGLE_CONNECTOR_ID, {
    oauthKeys,
    credentials: tokens,
  });

  console.log('[MCPAuth] Saved Google credentials to connectors.json');
};

/** Check if Google credentials exist in connectors.json */
export const hasGoogleWorkspaceCredentials = (): boolean => {
  return hasConnectorAuthData(GOOGLE_CONNECTOR_ID);
};

/**
 * Write Google credentials from connectors.json to temp files and return paths.
 * The MCP process reads credentials from file paths via env vars.
 */
export const getGoogleWorkspaceCredentialPaths = (): { oauthKeysPath: string; credentialsPath: string } => {
  const authData = getConnectorAuthData(GOOGLE_CONNECTOR_ID);
  const tmpDir = path.join(CRUX_DATA_DIR, 'google-workspace');
  if (!fs.existsSync(tmpDir)) fs.mkdirSync(tmpDir, { recursive: true });

  const oauthKeysPath = path.join(tmpDir, 'gcp-oauth.keys.json');
  const credentialsPath = path.join(tmpDir, 'credentials.json');

  if (authData?.oauthKeys) {
    fs.writeFileSync(oauthKeysPath, JSON.stringify(authData.oauthKeys, null, 2));
  }
  if (authData?.credentials) {
    fs.writeFileSync(credentialsPath, JSON.stringify(authData.credentials, null, 2));
  }

  return { oauthKeysPath, credentialsPath };
};

// ============================================
// Custom MCP Persistence
// ============================================

/** Load custom MCPs from disk. Returns empty object if file doesn't exist. */
const loadCustomMCPs = (): Record<string, CustomMCPConfig> => {
  return safeReadJSON<Record<string, CustomMCPConfig>>(CUSTOM_MCPS_PATH, {});
};

/** Save custom MCPs to disk. */
const saveCustomMCPs = (data: Record<string, CustomMCPConfig>): void => {
  safeWriteJSON(CUSTOM_MCPS_PATH, data);
};

let _customMCPsInitialized = false;

/**
 * Load custom MCPs from disk and merge into MCP_AUTH_CONFIGS.
 * Idempotent — only reads from disk once.
 */
export const initCustomMCPs = (): void => {
  if (_customMCPsInitialized) return;
  _customMCPsInitialized = true;

  const customMCPs = loadCustomMCPs();
  const count = Object.keys(customMCPs).length;
  if (count === 0) return;

  for (const [id, config] of Object.entries(customMCPs)) {
    MCP_AUTH_CONFIGS[id] = {
      id: config.id,
      name: config.name,
      url: config.url,
      type: config.type || 'remote',
      authType: config.authType,
      clientId: config.clientId,
      clientSecret: config.clientSecret,
      command: config.command,
      env: config.env,
    };
  }
  console.log(`[MCPAuth] Loaded ${count} custom MCP(s) from disk:`, Object.keys(customMCPs));
};

/** Slugify a name into a valid MCP ID */
const slugify = (name: string): string =>
  name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

/**
 * Add a new custom MCP. Persists to disk and merges into MCP_AUTH_CONFIGS.
 */
export const addCustomMCP = (opts: {
  name: string;
  url?: string;
  command?: string;
  args?: string[];
  env?: Record<string, string>;
  clientId?: string;
  clientSecret?: string;
}): CustomMCPConfig => {
  const id = slugify(opts.name);
  const authType: MCPAuthType = opts.clientId && opts.clientSecret ? 'custom_oauth' : 'none';
  const isLocal = !!opts.command;
  const type: 'local' | 'remote' = isLocal ? 'local' : 'remote';
  const command = isLocal ? [opts.command!, ...(opts.args || [])] : undefined;

  const config: CustomMCPConfig = {
    id,
    name: opts.name,
    url: opts.url,
    type,
    authType,
    clientId: opts.clientId,
    clientSecret: opts.clientSecret,
    command,
    env: opts.env,
    isCustom: true,
    addedAt: new Date().toISOString(),
  };

  // Persist
  const all = loadCustomMCPs();
  all[id] = config;
  saveCustomMCPs(all);

  // Merge into in-memory config
  MCP_AUTH_CONFIGS[id] = {
    id,
    name: opts.name,
    url: opts.url,
    type,
    authType,
    clientId: opts.clientId,
    clientSecret: opts.clientSecret,
    command,
    env: opts.env,
  };

  console.log(`[MCPAuth] Added custom MCP: ${id} (${type})`);
  return config;
};

/**
 * Update an existing custom MCP.
 */
export const updateCustomMCP = (
  id: string,
  updates: { name?: string; url?: string; command?: string; args?: string[]; env?: Record<string, string>; clientId?: string; clientSecret?: string }
): CustomMCPConfig | null => {
  const all = loadCustomMCPs();
  if (!all[id]) return null;

  const existing = all[id];
  if (updates.name !== undefined) existing.name = updates.name;
  if (updates.url !== undefined) existing.url = updates.url;
  if (updates.clientId !== undefined) existing.clientId = updates.clientId;
  if (updates.clientSecret !== undefined) existing.clientSecret = updates.clientSecret;
  if (updates.command !== undefined) {
    existing.command = [updates.command, ...(updates.args || [])];
  } else if (updates.args !== undefined && existing.command?.length) {
    existing.command = [existing.command[0], ...updates.args];
  }
  if (updates.env !== undefined) existing.env = updates.env;

  // Recalculate authType and type
  existing.authType = existing.clientId && existing.clientSecret ? 'custom_oauth' : 'none';
  existing.type = existing.command?.length ? 'local' : 'remote';

  all[id] = existing;
  saveCustomMCPs(all);

  // Update in-memory config
  MCP_AUTH_CONFIGS[id] = {
    id: existing.id,
    name: existing.name,
    url: existing.url,
    type: existing.type,
    authType: existing.authType,
    clientId: existing.clientId,
    clientSecret: existing.clientSecret,
    command: existing.command,
    env: existing.env,
  };

  console.log(`[MCPAuth] Updated custom MCP: ${id}`);
  return existing;
};

/**
 * Remove a custom MCP from persistence and in-memory config.
 */
export const removeCustomMCP = (id: string): boolean => {
  const all = loadCustomMCPs();
  if (!all[id]) return false;

  delete all[id];
  saveCustomMCPs(all);

  delete MCP_AUTH_CONFIGS[id];

  console.log(`[MCPAuth] Removed custom MCP: ${id}`);
  return true;
};

/**
 * Get all custom MCPs for listing.
 */
export const getCustomMCPs = (): CustomMCPConfig[] => {
  const all = loadCustomMCPs();
  return Object.values(all);
};

/**
 * Check if an MCP ID belongs to a user-added custom MCP.
 */
export const isCustomMCP = (id: string): boolean => {
  const all = loadCustomMCPs();
  return !!all[id];
};
