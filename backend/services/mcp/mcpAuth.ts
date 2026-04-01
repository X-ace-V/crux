// services/mcp/mcpAuth.ts

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import axios from 'axios';
import { saveConnectorAuthData, hasConnectorAuthData, getConnectorAuthData } from './connectors.js';
import { getUserPaths, CRUX_DATA_DIR } from '../../config.js';
import { safeReadJSON, safeWriteJSON } from '../storage/storage.js';
import { getActiveSession, getAnySessionWithClient } from '../session/sessionManager.js';
import { createLogger } from '../../utils/logger.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const log = createLogger('MCP_AUTH');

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

type TokenExchangeResponse = {
  access_token?: string;
  refresh_token?: string;
  token_type?: string;
  scope?: string;
  expires_in?: number;
  error?: string;
  error_description?: string;
};

let runtimeMcpAuthConfigs: Record<string, MCPAuthConfig> = {};

const PLATFORM_OAUTH_ENV_MAP: Record<string, { clientIdEnv: string; clientSecretEnv: string }> = {
  github: { clientIdEnv: 'GITHUB_CLIENT_ID', clientSecretEnv: 'GITHUB_CLIENT_SECRET' },
  gmail:  { clientIdEnv: 'GOOGLE_CLIENT_ID', clientSecretEnv: 'GOOGLE_CLIENT_SECRET' },
};

const GOOGLE_CONNECTOR_ID = 'gmail';

// ── Built-In Registry ──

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

// ── Helpers ──

const withPlatformOAuthSecrets = (connectorConfig: MCPAuthConfig): MCPAuthConfig => {
  const platformSecretEnv = PLATFORM_OAUTH_ENV_MAP[connectorConfig.id];
  if (!platformSecretEnv) {
    return { ...connectorConfig };
  }

  const configWithSecrets: MCPAuthConfig = {
    ...connectorConfig,
    clientId: process.env[platformSecretEnv.clientIdEnv],
    clientSecret: process.env[platformSecretEnv.clientSecretEnv],
  };

  if (
    connectorConfig.authType === 'custom_oauth'
    && (!configWithSecrets.clientId || !configWithSecrets.clientSecret)
  ) {
    log.warn(
      `Missing env vars for ${connectorConfig.id}: ${platformSecretEnv.clientIdEnv} / ${platformSecretEnv.clientSecretEnv}`,
    );
  }

  return configWithSecrets;
};

const buildCustomOAuthState = (mcpId: string, userId?: string): string => {
  return Buffer.from(JSON.stringify({
    mcp: mcpId,
    userId,
    timestamp: Date.now(),
  })).toString('base64');
};

const getGoogleWorkspaceTempPaths = (): { oauthKeysPath: string; credentialsPath: string } => {
  const googleWorkspaceTempDir = path.join(CRUX_DATA_DIR, 'google-workspace');
  if (!fs.existsSync(googleWorkspaceTempDir)) {
    fs.mkdirSync(googleWorkspaceTempDir, { recursive: true });
  }

  return {
    oauthKeysPath: path.join(googleWorkspaceTempDir, 'gcp-oauth.keys.json'),
    credentialsPath: path.join(googleWorkspaceTempDir, 'credentials.json'),
  };
};

const loadStoredCustomMCPs = (username: string): Record<string, CustomMCPConfig> => {
  const userPaths = getUserPaths(username);
  return safeReadJSON<Record<string, CustomMCPConfig>>(userPaths.customMcpsPath, {});
};

const saveStoredCustomMCPs = (username: string, customMcpConfigs: Record<string, CustomMCPConfig>): void => {
  const userPaths = getUserPaths(username);
  safeWriteJSON(userPaths.customMcpsPath, customMcpConfigs);
};

const toRuntimeMcpAuthConfig = (customMcpConfig: CustomMCPConfig): MCPAuthConfig => {
  return {
    id: customMcpConfig.id,
    name: customMcpConfig.name,
    url: customMcpConfig.url,
    type: customMcpConfig.type,
    authType: customMcpConfig.authType,
    clientId: customMcpConfig.clientId,
    clientSecret: customMcpConfig.clientSecret,
    command: customMcpConfig.command,
    env: customMcpConfig.env,
  };
};

const slugify = (name: string): string =>
  name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

// ── Public API ──

export const loadMCPAuthConfigs = (): void => {
  for (const connectorConfig of BUILTIN_CONNECTORS) {
    runtimeMcpAuthConfigs[connectorConfig.id] = withPlatformOAuthSecrets(connectorConfig);
  }

  log.info(`Loaded ${BUILTIN_CONNECTORS.length} built-in MCP config(s)`);
};

export const MCP_AUTH_CONFIGS = new Proxy({} as Record<string, MCPAuthConfig>, {
  get(_target, prop: string) { return runtimeMcpAuthConfigs[prop]; },
  set(_target, prop: string, value) { runtimeMcpAuthConfigs[prop] = value; return true; },
  has(_target, prop: string) { return prop in runtimeMcpAuthConfigs; },
  ownKeys() { return Object.keys(runtimeMcpAuthConfigs); },
  getOwnPropertyDescriptor(_target, prop: string) {
    if (prop in runtimeMcpAuthConfigs) {
      return { configurable: true, enumerable: true, value: runtimeMcpAuthConfigs[prop] };
    }
    return undefined;
  },
  deleteProperty(_target, prop: string) { delete runtimeMcpAuthConfigs[prop]; return true; },
});

export const getMCPAuthConfig = (mcpId: string): MCPAuthConfig | null => {
  return runtimeMcpAuthConfigs[mcpId] || null;
};

export const getAllMCPConfigs = (): Record<string, MCPAuthConfig> => runtimeMcpAuthConfigs;

export const requiresCustomOAuth = (mcpId: string): boolean => {
  return runtimeMcpAuthConfigs[mcpId]?.authType === 'custom_oauth';
};

export const requiresAuth = (mcpId: string): boolean => {
  const authType = runtimeMcpAuthConfigs[mcpId]?.authType;
  return authType !== 'none' && authType !== 'mcp_url';
};

export const generateCustomOAuthUrl = (mcpId: string, callbackUrl: string, userId?: string): string | null => {
  const config = runtimeMcpAuthConfigs[mcpId];

  if (!config || config.authType !== 'custom_oauth') return null;
  if (!config.clientId || !config.authorizationUrl) {
    log.error(`Missing OAuth config for ${mcpId}`);
    return null;
  }

  const url = new URL(config.authorizationUrl);
  url.searchParams.set('client_id', config.clientId);
  url.searchParams.set('redirect_uri', callbackUrl);
  url.searchParams.set('state', buildCustomOAuthState(mcpId, userId));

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

export const exchangeCodeForToken = async (
  mcpId: string,
  code: string,
  callbackUrl: string
): Promise<{ accessToken: string; refreshToken?: string; tokenType?: string; scope?: string; expiresIn?: number } | null> => {
  const config = runtimeMcpAuthConfigs[mcpId];

  if (!config || config.authType !== 'custom_oauth') return null;
  if (!config.clientId || !config.clientSecret || !config.tokenUrl) {
    log.error(`Missing OAuth config for token exchange: ${mcpId}`);
    return null;
  }

  try {
    const tokenRequestParams: Record<string, string> = {
      client_id: config.clientId,
      client_secret: config.clientSecret,
      code,
      redirect_uri: callbackUrl,
      grant_type: 'authorization_code',
    };

    const useFormEncoding = config.tokenContentType === 'form';

    const { data } = await axios.post<TokenExchangeResponse>(config.tokenUrl,
      useFormEncoding ? new URLSearchParams(tokenRequestParams).toString() : tokenRequestParams,
      {
        headers: {
          'Content-Type': useFormEncoding ? 'application/x-www-form-urlencoded' : 'application/json',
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
  } catch (error) {
    log.error(`Token exchange error for ${mcpId}:`, (error as Error)?.message || 'Unknown error');
    return null;
  }
};

export const authenticateViaOpenCode = async (mcpId: string): Promise<boolean> => {
  const sessionState = getActiveSession() || getAnySessionWithClient();
  const client = sessionState?.client;

  if (!client) {
    log.error('OpenCode client not initialized');
    return false;
  }

  const config = runtimeMcpAuthConfigs[mcpId];
  if (!config || config.authType !== 'opencode_oauth') {
    log.error(`${mcpId} doesn't use OpenCode OAuth`);
    return false;
  }

  try {
    const authStartResult = await client.mcp.auth.start({ path: { name: mcpId } });
    const authUrl = (authStartResult.data as any)?.authorizationUrl;
    if (authUrl) {
      console.log(`[MCPAuth] ${mcpId} needs OAuth authorization: ${authUrl}`);
      return false;
    }
    return true;
  } catch (error) {
    log.error(`OpenCode OAuth error for ${mcpId}:`, error);
    return false;
  }
};

// ── Google Workspace Credentials ──

export const saveGoogleCredentials = async (userId: string, tokens: {
  access_token: string;
  refresh_token: string;
  scope: string;
  token_type: string;
  expiry_date: number;
}): Promise<void> => {
  const config = runtimeMcpAuthConfigs[GOOGLE_CONNECTOR_ID];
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

export const hasGoogleWorkspaceCredentials = async (userId: string): Promise<boolean> => {
  return hasConnectorAuthData(userId, GOOGLE_CONNECTOR_ID);
};

export const getGoogleWorkspaceCredentialPaths = async (userId: string): Promise<{ oauthKeysPath: string; credentialsPath: string }> => {
  const authData = await getConnectorAuthData(userId, GOOGLE_CONNECTOR_ID);
  const { oauthKeysPath, credentialsPath } = getGoogleWorkspaceTempPaths();

  if (authData?.oauthKeys) {
    fs.writeFileSync(oauthKeysPath, JSON.stringify(authData.oauthKeys, null, 2));
  }
  if (authData?.credentials) {
    fs.writeFileSync(credentialsPath, JSON.stringify(authData.credentials, null, 2));
  }

  return { oauthKeysPath, credentialsPath };
};

// ── Custom MCP Persistence ──

export const initCustomMCPs = (username: string): void => {
  const customMcpConfigs = loadStoredCustomMCPs(username);
  const count = Object.keys(customMcpConfigs).length;
  if (count === 0) return;

  for (const [id, customMcpConfig] of Object.entries(customMcpConfigs)) {
    runtimeMcpAuthConfigs[id] = toRuntimeMcpAuthConfig(customMcpConfig);
  }
  log.debug(`Loaded ${count} custom MCP(s) for user ${username}`);
};

export const addCustomMCP = (username: string, options: {
  name: string;
  url?: string;
  command?: string;
  args?: string[];
  env?: Record<string, string>;
  clientId?: string;
  clientSecret?: string;
}): CustomMCPConfig => {
  const customMcpId = slugify(options.name);
  const authType: MCPAuthType = options.clientId && options.clientSecret ? 'custom_oauth' : 'none';
  const isLocal = !!options.command;
  const type: 'local' | 'remote' = isLocal ? 'local' : 'remote';
  const command = isLocal ? [options.command!, ...(options.args || [])] : undefined;

  const customMcpConfig: CustomMCPConfig = {
    id: customMcpId,
    name: options.name,
    url: options.url,
    type,
    authType,
    clientId: options.clientId,
    clientSecret: options.clientSecret,
    command,
    env: options.env,
    isCustom: true,
    addedAt: new Date().toISOString(),
  };

  const storedCustomMcpConfigs = loadStoredCustomMCPs(username);
  storedCustomMcpConfigs[customMcpId] = customMcpConfig;
  saveStoredCustomMCPs(username, storedCustomMcpConfigs);

  runtimeMcpAuthConfigs[customMcpId] = toRuntimeMcpAuthConfig(customMcpConfig);

  log.info(`Added custom MCP: ${customMcpId} (${type}) for user ${username}`);
  return customMcpConfig;
};

export const updateCustomMCP = (username: string, id: string, updates: {
  name?: string; url?: string; command?: string; args?: string[];
  env?: Record<string, string>; clientId?: string; clientSecret?: string;
}): CustomMCPConfig | null => {
  const storedCustomMcpConfigs = loadStoredCustomMCPs(username);
  if (!storedCustomMcpConfigs[id]) return null;

  const existingConfig = storedCustomMcpConfigs[id];
  if (updates.name !== undefined) existingConfig.name = updates.name;
  if (updates.url !== undefined) existingConfig.url = updates.url;
  if (updates.clientId !== undefined) existingConfig.clientId = updates.clientId;
  if (updates.clientSecret !== undefined) existingConfig.clientSecret = updates.clientSecret;
  if (updates.command !== undefined) {
    existingConfig.command = [updates.command, ...(updates.args || [])];
  } else if (updates.args !== undefined && existingConfig.command?.length) {
    existingConfig.command = [existingConfig.command[0], ...updates.args];
  }
  if (updates.env !== undefined) existingConfig.env = updates.env;

  existingConfig.authType = existingConfig.clientId && existingConfig.clientSecret ? 'custom_oauth' : 'none';
  existingConfig.type = existingConfig.command?.length ? 'local' : 'remote';

  storedCustomMcpConfigs[id] = existingConfig;
  saveStoredCustomMCPs(username, storedCustomMcpConfigs);

  runtimeMcpAuthConfigs[id] = toRuntimeMcpAuthConfig(existingConfig);

  log.info(`Updated custom MCP: ${id} for user ${username}`);
  return existingConfig;
};

export const removeCustomMCP = (username: string, id: string): boolean => {
  const storedCustomMcpConfigs = loadStoredCustomMCPs(username);
  if (!storedCustomMcpConfigs[id]) return false;

  delete storedCustomMcpConfigs[id];
  saveStoredCustomMCPs(username, storedCustomMcpConfigs);
  delete runtimeMcpAuthConfigs[id];

  log.info(`Removed custom MCP: ${id} for user ${username}`);
  return true;
};

export const getCustomMCPs = (username: string): CustomMCPConfig[] => {
  return Object.values(loadStoredCustomMCPs(username));
};

export const isCustomMCP = (username: string, id: string): boolean => {
  const storedCustomMcpConfigs = loadStoredCustomMCPs(username);
  return !!storedCustomMcpConfigs[id];
};
