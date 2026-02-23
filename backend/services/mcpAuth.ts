// services/mcpAuth.ts
// Handles different MCP authentication mechanisms

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { state } from '../state.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const DATA_DIR = path.join(__dirname, '..', 'data');
const CUSTOM_MCPS_FILE = path.join(DATA_DIR, 'custom-mcps.json');

// Auth types for different MCPs
export type MCPAuthType = 'opencode_oauth' | 'custom_oauth' | 'none';

export interface MCPAuthConfig {
  id: string;
  name: string;
  url?: string;
  authType: MCPAuthType;
  // Local vs remote MCP
  type?: 'local' | 'remote';
  // For local MCPs (stdio transport)
  command?: string[];
  requiresExtension?: boolean;
  setupInstructions?: string;
  // For custom_oauth (MCPs that don't support DCR like GitHub)
  clientId?: string;
  clientSecret?: string;
  authorizationUrl?: string;
  tokenUrl?: string;
  scopes?: string[];
}

// Custom MCP config stored in data/custom-mcps.json
export interface CustomMCPConfig {
  id: string;
  name: string;
  url: string;
  type: 'remote';
  authType: MCPAuthType;
  clientId?: string;
  clientSecret?: string;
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
  browsermcp: {
    id: 'browsermcp',
    name: 'Browser',
    authType: 'none',
    type: 'local',
    command: ['npx', '@browsermcp/mcp@latest'],
    requiresExtension: true,
    setupInstructions: 'Install the BrowserMCP extension from browsermcp.io/install, then click the extension icon and connect a tab.',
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
export const requiresAuth = (mcpId: string): boolean => {
  const config = MCP_AUTH_CONFIGS[mcpId];
  return config?.authType !== 'none';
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
): Promise<{ accessToken: string; tokenType?: string; scope?: string } | null> => {
  const config = MCP_AUTH_CONFIGS[mcpId];

  if (!config || config.authType !== 'custom_oauth') {
    return null;
  }

  if (!config.clientId || !config.clientSecret || !config.tokenUrl) {
    console.error(`[MCPAuth] Missing OAuth config for token exchange: ${mcpId}`);
    return null;
  }

  try {
    const response = await fetch(config.tokenUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Accept': 'application/json',
      },
      body: JSON.stringify({
        client_id: config.clientId,
        client_secret: config.clientSecret,
        code,
        redirect_uri: callbackUrl,
      }),
    });

    const data = await response.json() as {
      access_token?: string;
      token_type?: string;
      scope?: string;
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
      tokenType: data.token_type,
      scope: data.scope,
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
// Custom MCP Persistence
// ============================================

const ensureDataDir = (): void => {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
};

/** Load custom MCPs from disk. Returns empty object if file doesn't exist. */
const loadCustomMCPs = (): Record<string, CustomMCPConfig> => {
  ensureDataDir();
  if (!fs.existsSync(CUSTOM_MCPS_FILE)) {
    return {};
  }
  try {
    const data = fs.readFileSync(CUSTOM_MCPS_FILE, 'utf-8');
    return JSON.parse(data);
  } catch (err) {
    console.error('[MCPAuth] Failed to load custom MCPs:', err);
    return {};
  }
};

/** Save custom MCPs to disk. */
const saveCustomMCPs = (data: Record<string, CustomMCPConfig>): void => {
  ensureDataDir();
  try {
    fs.writeFileSync(CUSTOM_MCPS_FILE, JSON.stringify(data, null, 2));
  } catch (err) {
    console.error('[MCPAuth] Failed to save custom MCPs:', err);
  }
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
      type: 'remote',
      authType: config.authType,
      clientId: config.clientId,
      clientSecret: config.clientSecret,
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
  url: string;
  clientId?: string;
  clientSecret?: string;
}): CustomMCPConfig => {
  const id = slugify(opts.name);
  const authType: MCPAuthType = opts.clientId && opts.clientSecret ? 'custom_oauth' : 'none';

  const config: CustomMCPConfig = {
    id,
    name: opts.name,
    url: opts.url,
    type: 'remote',
    authType,
    clientId: opts.clientId,
    clientSecret: opts.clientSecret,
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
    type: 'remote',
    authType,
    clientId: opts.clientId,
    clientSecret: opts.clientSecret,
  };

  console.log(`[MCPAuth] Added custom MCP: ${id}`);
  return config;
};

/**
 * Update an existing custom MCP.
 */
export const updateCustomMCP = (
  id: string,
  updates: { name?: string; url?: string; clientId?: string; clientSecret?: string }
): CustomMCPConfig | null => {
  const all = loadCustomMCPs();
  if (!all[id]) return null;

  const existing = all[id];
  if (updates.name !== undefined) existing.name = updates.name;
  if (updates.url !== undefined) existing.url = updates.url;
  if (updates.clientId !== undefined) existing.clientId = updates.clientId;
  if (updates.clientSecret !== undefined) existing.clientSecret = updates.clientSecret;

  // Recalculate authType
  existing.authType = existing.clientId && existing.clientSecret ? 'custom_oauth' : 'none';

  all[id] = existing;
  saveCustomMCPs(all);

  // Update in-memory config
  MCP_AUTH_CONFIGS[id] = {
    id: existing.id,
    name: existing.name,
    url: existing.url,
    type: 'remote',
    authType: existing.authType,
    clientId: existing.clientId,
    clientSecret: existing.clientSecret,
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
