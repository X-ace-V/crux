// services/mcp/mcpAuth.ts
// Handles different MCP authentication mechanisms
// MCP configs loaded from Neon Postgres at startup; custom MCPs per-user

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import axios from 'axios';
import { state } from '../../state.js';
import { saveConnectorAuthData, hasConnectorAuthData, getConnectorAuthData } from './connectors.js';
import { getUserPaths, CRUX_DATA_DIR } from '../../config.js';
import { safeReadJSON, safeWriteJSON } from '../storage/storage.js';
import { createLogger } from '../../utils/logger.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const log = createLogger('MCP_AUTH');

// Auth types for different MCPs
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
}

// In-memory cache of MCP auth configs (populated at startup from static registry)
let mcpAuthConfigs: Record<string, MCPAuthConfig> = {};

// Static mapping: connector ID → env var names for platform OAuth secrets
const PLATFORM_OAUTH_ENV_MAP: Record<string, { clientIdEnv: string; clientSecretEnv: string }> = {
  github: { clientIdEnv: 'GITHUB_CLIENT_ID', clientSecretEnv: 'GITHUB_CLIENT_SECRET' },
  gmail:  { clientIdEnv: 'GOOGLE_CLIENT_ID', clientSecretEnv: 'GOOGLE_CLIENT_SECRET' },
};

// ============================================
// Static Built-in Connector Registry
// ============================================

const BUILTIN_CONNECTORS: MCPAuthConfig[] = [
  {
    id: 'github',
    name: 'GitHub',
    url: 'https://api.githubcopilot.com/mcp/',
    authType: 'custom_oauth',
    authorizationUrl: 'https://github.com/login/oauth/authorize',
    tokenUrl: 'https://github.com/login/oauth/access_token',
    scopes: ['repo', 'read:org', 'read:user', 'workflow', 'project', 'gist', 'notifications', 'copilot'],
  },
  {
    id: 'notion',
    name: 'Notion',
    url: 'https://mcp.notion.com/mcp',
    authType: 'opencode_oauth',
  },
  {
    id: 'context7',
    name: 'Context7',
    url: 'https://mcp.context7.com/mcp',
    authType: 'none',
  },
  {
    id: 'canva',
    name: 'Canva',
    url: 'https://mcp.canva.com/mcp',
    authType: 'opencode_oauth',
  },
  {
    id: 'excalidraw',
    name: 'Excalidraw',
    url: 'https://mcp.excalidraw.com/mcp',
    authType: 'none',
  },
  {
    id: 'stitch',
    name: 'Stitch',
    url: 'https://stitch.googleapis.com/mcp',
    authType: 'api_key',
  },
  {
    id: 'chrome-browser',
    name: 'Chrome Browser',
    url: 'http://127.0.0.1:3000/api/chrome-mcp',
    authType: 'none',
  },
  {
    id: 'remotion',
    name: 'Remotion Video',
    url: process.env.REMOTION_MCP_URL || 'https://still-feather-l5mwy.run.mcp-use.com/mcp',
    authType: 'none',
  },
  {
    id: 'framer',
    name: 'Framer',
    authType: 'mcp_url',
  },
  {
    id: 'gmail',
    name: 'Google Workspace',
    authType: 'custom_oauth',
    type: 'local',
    authorizationUrl: 'https://accounts.google.com/o/oauth2/v2/auth',
    tokenUrl: 'https://oauth2.googleapis.com/token',
    scopes: [
      'https://www.googleapis.com/auth/gmail.modify',
      'https://www.googleapis.com/auth/gmail.send',
      'https://www.googleapis.com/auth/calendar.events',
      'https://www.googleapis.com/auth/spreadsheets',
      'https://www.googleapis.com/auth/drive',
      'https://www.googleapis.com/auth/presentations',
    ],
    extraAuthParams: { access_type: 'offline', prompt: 'consent', response_type: 'code' },
    tokenContentType: 'form',
    command: ['npx', 'tsx', path.resolve(__dirname, '..', '..', 'google-workspace', 'index.ts')],
  },
];

// ============================================
// Startup: Populate in-memory cache from static registry
// ============================================

/**
 * Load built-in MCP configs from the static registry and inject
 * platform OAuth secrets from env vars. Called once at server startup.
 */
export const loadMCPAuthConfigs = (): void => {
  for (const connector of BUILTIN_CONNECTORS) {
    const config = { ...connector };

    // Inject platform OAuth secrets from env vars
    const envMapping = PLATFORM_OAUTH_ENV_MAP[connector.id];
    if (envMapping) {
      config.clientId = process.env[envMapping.clientIdEnv];
      config.clientSecret = process.env[envMapping.clientSecretEnv];
      if (connector.authType === 'custom_oauth' && (!config.clientId || !config.clientSecret)) {
        log.warn(`Missing env vars for ${connector.id}: ${envMapping.clientIdEnv} / ${envMapping.clientSecretEnv}`);
      }
    }

    mcpAuthConfigs[connector.id] = config;
  }

  log.info(`Loaded ${BUILTIN_CONNECTORS.length} built-in MCP config(s)`);
};

/**
 * Proxy object that exposes mcpAuthConfigs for backward compatibility.
 * Code that does `MCP_AUTH_CONFIGS[id]` or `Object.entries(MCP_AUTH_CONFIGS)` still works.
 */
export const MCP_AUTH_CONFIGS = new Proxy({} as Record<string, MCPAuthConfig>, {
  get(_target, prop: string) { return mcpAuthConfigs[prop]; },
  set(_target, prop: string, value) { mcpAuthConfigs[prop] = value; return true; },
  has(_target, prop: string) { return prop in mcpAuthConfigs; },
  ownKeys() { return Object.keys(mcpAuthConfigs); },
  getOwnPropertyDescriptor(_target, prop: string) {
    if (prop in mcpAuthConfigs) {
      return { configurable: true, enumerable: true, value: mcpAuthConfigs[prop] };
    }
    return undefined;
  },
  deleteProperty(_target, prop: string) { delete mcpAuthConfigs[prop]; return true; },
});

// Get auth config for an MCP
export const getMCPAuthConfig = (mcpId: string): MCPAuthConfig | null => {
  return mcpAuthConfigs[mcpId] || null;
};

// Get all loaded MCP configs (built-in + custom)
export const getAllMCPConfigs = (): Record<string, MCPAuthConfig> => mcpAuthConfigs;

// Check if MCP requires custom OAuth
export const requiresCustomOAuth = (mcpId: string): boolean => {
  const config = mcpAuthConfigs[mcpId];
  return config?.authType === 'custom_oauth';
};

// Check if MCP requires any authentication
export const requiresAuth = (mcpId: string): boolean => {
  const config = mcpAuthConfigs[mcpId];
  return config?.authType !== 'none' && config?.authType !== 'mcp_url';
};

/**
 * Generate OAuth URL for MCPs that need custom OAuth (like GitHub)
 */
export const generateCustomOAuthUrl = (mcpId: string, callbackUrl: string, userId?: string): string | null => {
  const config = mcpAuthConfigs[mcpId];

  if (!config || config.authType !== 'custom_oauth') return null;
  if (!config.clientId || !config.authorizationUrl) {
    log.error(`Missing OAuth config for ${mcpId}`);
    return null;
  }

  const statePayload = Buffer.from(JSON.stringify({
    mcp: mcpId,
    userId,
    timestamp: Date.now(),
  })).toString('base64');

  const url = new URL(config.authorizationUrl);
  url.searchParams.set('client_id', config.clientId);
  url.searchParams.set('redirect_uri', callbackUrl);
  url.searchParams.set('state', statePayload);

  if (config.scopes?.length) {
    url.searchParams.set('scope', config.scopes.join(' '));
  }

  if (config.extraAuthParams) {
    for (const [key, value] of Object.entries(config.extraAuthParams)) {
      url.searchParams.set(key, value);
    }
  }

  log.debug(`Generated OAuth URL for ${mcpId}`);
  return url.toString();
};

/**
 * Exchange authorization code for access token
 */
export const exchangeCodeForToken = async (
  mcpId: string,
  code: string,
  callbackUrl: string
): Promise<{ accessToken: string; refreshToken?: string; tokenType?: string; scope?: string; expiresIn?: number } | null> => {
  const config = mcpAuthConfigs[mcpId];

  if (!config || config.authType !== 'custom_oauth') return null;
  if (!config.clientId || !config.clientSecret || !config.tokenUrl) {
    log.error(`Missing OAuth config for token exchange: ${mcpId}`);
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

    const { data } = await axios.post(config.tokenUrl,
      useForm ? new URLSearchParams(params).toString() : params,
      {
        headers: {
          'Content-Type': useForm ? 'application/x-www-form-urlencoded' : 'application/json',
          'Accept': 'application/json',
        },
        validateStatus: () => true,
      }
    );

    if (data.error || !data.access_token) {
      log.error(`Token exchange failed for ${mcpId}:`, data.error_description || data.error);
      return null;
    }

    return {
      accessToken: data.access_token,
      refreshToken: data.refresh_token,
      tokenType: data.token_type,
      scope: data.scope,
      expiresIn: data.expires_in,
    };
  } catch (err) {
    log.error(`Token exchange error for ${mcpId}:`, (err as Error)?.message || 'Unknown error');
    return null;
  }
};

/**
 * Authenticate MCP using OpenCode's built-in OAuth
 */
export const authenticateViaOpenCode = async (mcpId: string): Promise<boolean> => {
  if (!state.client) {
    log.error('OpenCode client not initialized');
    return false;
  }

  const config = mcpAuthConfigs[mcpId];
  if (!config || config.authType !== 'opencode_oauth') {
    log.error(`${mcpId} doesn't use OpenCode OAuth`);
    return false;
  }

  try {
    const result = await state.client.mcp.auth.start({ path: { name: mcpId } });
    const authUrl = (result.data as any)?.authorizationUrl;
    if (authUrl) {
      console.log(`[MCPAuth] ${mcpId} needs OAuth authorization: ${authUrl}`);
      return false;
    }
    return true;
  } catch (err) {
    log.error(`OpenCode OAuth error for ${mcpId}:`, err);
    return false;
  }
};

// ============================================
// Google Workspace Credential Storage
// ============================================

const GOOGLE_CONNECTOR_ID = 'gmail';

/**
 * Save Google credentials — requires userId for per-user storage
 */
export const saveGoogleCredentials = async (userId: string, tokens: {
  access_token: string;
  refresh_token: string;
  scope: string;
  token_type: string;
  expiry_date: number;
}): Promise<void> => {
  const config = mcpAuthConfigs[GOOGLE_CONNECTOR_ID];
  const oauthKeys = {
    installed: {
      client_id: config?.clientId || '',
      client_secret: config?.clientSecret || '',
      redirect_uris: ['http://localhost'],
    },
  };

  await saveConnectorAuthData(userId, GOOGLE_CONNECTOR_ID, {
    oauthKeys,
    credentials: tokens,
  });

  log.info('Saved Google credentials');
};

/** Check if Google credentials exist — requires userId */
export const hasGoogleWorkspaceCredentials = async (userId: string): Promise<boolean> => {
  return hasConnectorAuthData(userId, GOOGLE_CONNECTOR_ID);
};

/**
 * Write Google credentials to temp files and return paths — requires userId
 */
export const getGoogleWorkspaceCredentialPaths = async (userId: string): Promise<{ oauthKeysPath: string; credentialsPath: string }> => {
  const authData = await getConnectorAuthData(userId, GOOGLE_CONNECTOR_ID);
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
// Custom MCP Persistence (per-user)
// ============================================

/** Load custom MCPs from per-user path */
const loadCustomMCPs = (userId: string): Record<string, CustomMCPConfig> => {
  const paths = getUserPaths(userId);
  return safeReadJSON<Record<string, CustomMCPConfig>>(paths.customMcpsPath, {});
};

/** Save custom MCPs to per-user path */
const saveCustomMCPs = (userId: string, data: Record<string, CustomMCPConfig>): void => {
  const paths = getUserPaths(userId);
  safeWriteJSON(paths.customMcpsPath, data);
};

/**
 * Load custom MCPs from disk and merge into in-memory config.
 */
export const initCustomMCPs = (userId: string): void => {
  const customMCPs = loadCustomMCPs(userId);
  const count = Object.keys(customMCPs).length;
  if (count === 0) return;

  for (const [id, config] of Object.entries(customMCPs)) {
    mcpAuthConfigs[id] = {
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
  log.debug(`Loaded ${count} custom MCP(s) for user ${userId}`);
};

const slugify = (name: string): string =>
  name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

/**
 * Add a new custom MCP — per-user
 */
export const addCustomMCP = (userId: string, opts: {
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
    id, name: opts.name, url: opts.url, type, authType,
    clientId: opts.clientId, clientSecret: opts.clientSecret,
    command, env: opts.env, isCustom: true, addedAt: new Date().toISOString(),
  };

  const all = loadCustomMCPs(userId);
  all[id] = config;
  saveCustomMCPs(userId, all);

  mcpAuthConfigs[id] = {
    id, name: opts.name, url: opts.url, type, authType,
    clientId: opts.clientId, clientSecret: opts.clientSecret,
    command, env: opts.env,
  };

  log.info(`Added custom MCP: ${id} (${type}) for user ${userId}`);
  return config;
};

/**
 * Update an existing custom MCP — per-user
 */
export const updateCustomMCP = (userId: string, id: string, updates: {
  name?: string; url?: string; command?: string; args?: string[];
  env?: Record<string, string>; clientId?: string; clientSecret?: string;
}): CustomMCPConfig | null => {
  const all = loadCustomMCPs(userId);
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

  existing.authType = existing.clientId && existing.clientSecret ? 'custom_oauth' : 'none';
  existing.type = existing.command?.length ? 'local' : 'remote';

  all[id] = existing;
  saveCustomMCPs(userId, all);

  mcpAuthConfigs[id] = {
    id: existing.id, name: existing.name, url: existing.url,
    type: existing.type, authType: existing.authType,
    clientId: existing.clientId, clientSecret: existing.clientSecret,
    command: existing.command, env: existing.env,
  };

  log.info(`Updated custom MCP: ${id} for user ${userId}`);
  return existing;
};

/**
 * Remove a custom MCP — per-user
 */
export const removeCustomMCP = (userId: string, id: string): boolean => {
  const all = loadCustomMCPs(userId);
  if (!all[id]) return false;

  delete all[id];
  saveCustomMCPs(userId, all);
  delete mcpAuthConfigs[id];

  log.info(`Removed custom MCP: ${id} for user ${userId}`);
  return true;
};

/**
 * Get all custom MCPs for listing — per-user
 */
export const getCustomMCPs = (userId: string): CustomMCPConfig[] => {
  const all = loadCustomMCPs(userId);
  return Object.values(all);
};

/**
 * Check if an MCP ID belongs to a user-added custom MCP — per-user
 */
export const isCustomMCP = (userId: string, id: string): boolean => {
  const all = loadCustomMCPs(userId);
  return !!all[id];
};
