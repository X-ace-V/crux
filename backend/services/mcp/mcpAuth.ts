// services/mcp/mcpAuth.ts

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import axios from 'axios';
import { saveConnectorAuthData, hasConnectorAuthData, getConnectorAuthData } from './connectors.js';
import { getUserPaths, getUserDataDir } from '../../config.js';
import { resolveUserSlug } from '../../lib/userSlug.js';
import { safeReadJSON, safeWriteJSON } from '../storage/storage.js';
import { getAnySessionWithClient } from '../session/sessionManager.js';
import { createLogger } from '../../utils/logger.js';
import { PROJECT_ROOT } from '../../config/env.js';
import type { GoogleCapabilityMap } from './googlePreflight.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const log = createLogger('MCP_AUTH');

import type { MCPAuthType, MCPAuthConfig, CustomMCPConfig } from '../../types/mcp.js';

export type { MCPAuthType, MCPAuthConfig, CustomMCPConfig };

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
    id: 'remotion',
    name: 'Remotion Video',
    url: 'https://still-feather-l5mwy.run.mcp-use.com/mcp',
    authType: 'none',
  },
  {
    id: 'framer',
    name: 'Framer',
    authType: 'mcp_url',
  },
  {
    id: 'chrome-browser',
    name: 'Chrome',
    authType: 'none',
    type: 'remote',
    requiresExtension: true,
    // Drives the user's logged-in Chrome via the desktop extension bridge —
    // there is no extension to talk to from a headless cloud container.
    localOnly: true,
    setupInstructions: 'Install and open the Chrome extension to control your logged-in Chrome browser.',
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
      'https://www.googleapis.com/auth/gmail.settings.basic',
      'https://www.googleapis.com/auth/drive',
      'https://www.googleapis.com/auth/calendar',
      'https://www.googleapis.com/auth/documents',
      'https://www.googleapis.com/auth/spreadsheets',
      'https://www.googleapis.com/auth/presentations',
    ],
    // `select_account` makes Google show the account chooser on every connect
    // (so a reconnect can target a different account); `consent` keeps the
    // refresh-token grant flowing.
    extraAuthParams: { access_type: 'offline', prompt: 'select_account consent', response_type: 'code' },
    tokenContentType: 'form',
    // dist/start.cjs loader run via the host's existing Node binary
    // (process.execPath). In packaged Electron that's Crux's helper binary which
    // behaves as Node when ELECTRON_RUN_AS_NODE=1 (set in env below); the loader
    // executes the bytenode-compiled index.jsc there. In dev (system node via
    // `tsx watch`) the loader runs the plain index.cjs bundle instead — bytecode
    // is V8-version-locked to Electron and would not load under dev node.
    command: [process.execPath, path.resolve(PROJECT_ROOT, 'google-workspace', 'dist', 'start.cjs')],
    env: { ELECTRON_RUN_AS_NODE: '1' },
  },
  {
    id: 'computer-use',
    name: 'Computer Use',
    authType: 'none',
    type: 'local',
    // Controls the user's physical mouse/keyboard/screen. On a cloud container
    // it would drive the container, not the user's PC — so never sync/run there.
    localOnly: true,
    // Self-contained nut.js (mouse/keyboard) + sharp (screenshots) MCP server.
    // Launched via dist/start.cjs like google-workspace (bytecode in packaged,
    // plain CJS in dev); native addons stay in node_modules
    // (see esbuild.computer-use.cjs).
    command: [process.execPath, path.resolve(PROJECT_ROOT, 'computer-use', 'dist', 'start.cjs')],
    env: { ELECTRON_RUN_AS_NODE: '1' },
    setupInstructions:
      'Lets Crux control your mouse, keyboard, and see your screen. On macOS, grant Accessibility and Screen Recording permission to Crux in System Settings → Privacy & Security.',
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

// Credentials live INSIDE the per-user slug folder (Crux/<slug>/google-workspace/)
// so each user's OAuth keys/tokens stay isolated, instead of a single shared
// Crux/google-workspace/ at the root.
const getGoogleWorkspaceTempPaths = (username: string): { oauthKeysPath: string; credentialsPath: string } => {
  const googleWorkspaceTempDir = path.join(getUserDataDir(username), 'google-workspace');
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
    // A custom stdio MCP runs an arbitrary binary on the user's machine — the
    // cloud container won't have it. Remote (URL) custom MCPs are cloud-capable.
    localOnly: customMcpConfig.type === 'local',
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

// Connectors that physically belong on the desktop and must never sync to or
// run on the cloud device — independent of the (lazily-loaded) runtime config,
// so the gate is correct even before a custom MCP is registered in memory.
const HARD_LOCAL_ONLY_IDS = new Set(['computer-use', 'chrome-browser']);

/**
 * Whether a connector can run on the cloud device. False for machine-bound
 * connectors (computer-use, Chrome extension, local-stdio custom MCPs); true
 * for everything remote/credential-based (GitHub, Notion, Canva, Google, …).
 * Single source of truth used by the sync snapshot, the connect guards, and
 * the channel /mcp command.
 */
export const isCloudCapableConnector = (mcpId: string): boolean => {
  if (HARD_LOCAL_ONLY_IDS.has(mcpId)) return false;
  const cfg = runtimeMcpAuthConfigs[mcpId];
  if (!cfg) return false;
  if (cfg.localOnly) return false;
  if (cfg.requiresExtension) return false;
  return true;
};

/**
 * Persist a custom MCP definition received from the desktop via config sync
 * (cloud device only). Writes the per-user store and registers it in the
 * runtime map so getMCPAuthConfig() resolves it when a chat connects.
 */
export const upsertSyncedCustomMCP = (username: string, def: CustomMCPConfig): void => {
  const stored = loadStoredCustomMCPs(username);
  stored[def.id] = def;
  saveStoredCustomMCPs(username, stored);
  runtimeMcpAuthConfigs[def.id] = toRuntimeMcpAuthConfig(def);
};

/** Drop a custom MCP definition the desktop no longer has (cloud apply). */
export const removeSyncedCustomMCP = (username: string, id: string): void => {
  const stored = loadStoredCustomMCPs(username);
  if (stored[id]) {
    delete stored[id];
    saveStoredCustomMCPs(username, stored);
  }
  delete runtimeMcpAuthConfigs[id];
};

export const getAllMCPConfigs = (): Record<string, MCPAuthConfig> => runtimeMcpAuthConfigs;

export const requiresCustomOAuth = (mcpId: string): boolean => {
  return runtimeMcpAuthConfigs[mcpId]?.authType === 'custom_oauth';
};

export const requiresAuth = (mcpId: string): boolean => {
  const authType = runtimeMcpAuthConfigs[mcpId]?.authType;
  return authType !== 'none' && authType !== 'mcp_url';
};

// For Google Workspace, the user supplies their own OAuth client (BYOK) so
// they aren't gated by Crux's Google verification status. Other custom_oauth
// connectors (GitHub) still use the platform env vars on the hosted backend.
const resolveOAuthCredentials = async (
  mcpId: string,
  userId?: string,
): Promise<{ clientId?: string; clientSecret?: string }> => {
  const config = runtimeMcpAuthConfigs[mcpId];
  if (!config) return {};

  if (mcpId === GOOGLE_CONNECTOR_ID && userId) {
    const stored = await getConnectorAuthData(userId, GOOGLE_CONNECTOR_ID);
    const byokId = stored?.byok?.clientId;
    const byokSecret = stored?.byok?.clientSecret;
    if (byokId && byokSecret) {
      return { clientId: byokId, clientSecret: byokSecret };
    }
  }

  return { clientId: config.clientId, clientSecret: config.clientSecret };
};

export const generateCustomOAuthUrl = async (mcpId: string, callbackUrl: string, userId?: string): Promise<string | null> => {
  const config = runtimeMcpAuthConfigs[mcpId];

  if (!config || config.authType !== 'custom_oauth') return null;
  if (!config.authorizationUrl) {
    log.error(`Missing OAuth config for ${mcpId}`);
    return null;
  }

  const { clientId } = await resolveOAuthCredentials(mcpId, userId);
  if (!clientId) {
    log.error(`Missing client_id for ${mcpId} (BYOK not configured?)`);
    return null;
  }

  const url = new URL(config.authorizationUrl);
  url.searchParams.set('client_id', clientId);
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

  // Default every OAuth connector to the account chooser unless it set its own
  // `prompt` — without this a reconnect silently re-binds whatever account the
  // provider still has logged in, with no way to switch.
  if (!url.searchParams.has('prompt')) {
    url.searchParams.set('prompt', 'select_account');
  }

  log.debug(`Generated OAuth URL for ${mcpId}`);
  return url.toString();
};

export const exchangeCodeForToken = async (
  mcpId: string,
  code: string,
  callbackUrl: string,
  userId?: string,
): Promise<{ accessToken: string; refreshToken?: string; tokenType?: string; scope?: string; expiresIn?: number; errorCode?: string; errorDescription?: string } | null> => {
  const config = runtimeMcpAuthConfigs[mcpId];

  if (!config || config.authType !== 'custom_oauth') return null;

  const { clientId, clientSecret } = await resolveOAuthCredentials(mcpId, userId);
  if (!clientId || !clientSecret || !config.tokenUrl) {
    log.error(`Missing OAuth config for token exchange: ${mcpId}`);
    return null;
  }

  try {
    const tokenRequestParams: Record<string, string> = {
      client_id: clientId,
      client_secret: clientSecret,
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
      return {
        accessToken: '',
        errorCode: data.error || 'unknown_error',
        errorDescription: data.error_description || data.error || 'Token exchange failed',
      };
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
  const sessionState = getAnySessionWithClient();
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
      log.debug(`${mcpId} needs OAuth authorization: ${authUrl}`);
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
  const { clientId, clientSecret } = await resolveOAuthCredentials(GOOGLE_CONNECTOR_ID, userId);
  const oauthKeys = {
    installed: {
      client_id: clientId || '',
      client_secret: clientSecret || '',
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
  const stored = await getConnectorAuthData(userId, GOOGLE_CONNECTOR_ID);
  // "Credentials present" = OAuth was completed (we have an access_token), not
  // just that BYOK keys were saved. Without tokens the MCP server can't start.
  return !!stored?.credentials?.access_token;
};

export const getGoogleWorkspaceCredentialPaths = async (userId: string): Promise<{ oauthKeysPath: string; credentialsPath: string }> => {
  const authData = await getConnectorAuthData(userId, GOOGLE_CONNECTOR_ID);
  const slug = await resolveUserSlug(userId);
  const { oauthKeysPath, credentialsPath } = getGoogleWorkspaceTempPaths(slug);

  if (authData?.oauthKeys) {
    fs.writeFileSync(oauthKeysPath, JSON.stringify(authData.oauthKeys, null, 2));
  }
  if (authData?.credentials) {
    fs.writeFileSync(credentialsPath, JSON.stringify(authData.credentials, null, 2));
  }

  return { oauthKeysPath, credentialsPath };
};

// ── Google BYOK (user-provided OAuth client) ──

export const saveGoogleByokCredentials = async (
  userId: string,
  clientId: string,
  clientSecret: string,
): Promise<void> => {
  // markConnected:false — saving Client ID/Secret is preparation. The
  // connector is only "connected" once the OAuth token exchange succeeds.
  await saveConnectorAuthData(
    userId,
    GOOGLE_CONNECTOR_ID,
    { byok: { clientId: clientId.trim(), clientSecret: clientSecret.trim() } },
    { markConnected: false },
  );
  log.info('Saved Google BYOK credentials');
};

export const hasGoogleByokCredentials = async (userId: string): Promise<boolean> => {
  const stored = await getConnectorAuthData(userId, GOOGLE_CONNECTOR_ID);
  return !!(stored?.byok?.clientId && stored?.byok?.clientSecret);
};

export const getGoogleByokCredentials = async (
  userId: string,
): Promise<{ clientId?: string; clientSecret?: string }> => {
  const stored = await getConnectorAuthData(userId, GOOGLE_CONNECTOR_ID);
  return {
    clientId: stored?.byok?.clientId,
    clientSecret: stored?.byok?.clientSecret,
  };
};

export const saveGoogleCapabilities = async (
  userId: string,
  capabilities: GoogleCapabilityMap,
): Promise<void> => {
  await saveConnectorAuthData(userId, GOOGLE_CONNECTOR_ID, { capabilities });
};

export const getGoogleCapabilities = async (
  userId: string,
): Promise<GoogleCapabilityMap | undefined> => {
  const stored = await getConnectorAuthData(userId, GOOGLE_CONNECTOR_ID);
  return stored?.capabilities as GoogleCapabilityMap | undefined;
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

  log.info(`Added custom MCP: ${customMcpId} (${type})`);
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

  log.info(`Updated custom MCP: ${id}`);
  return existingConfig;
};

export const removeCustomMCP = (username: string, id: string): boolean => {
  const storedCustomMcpConfigs = loadStoredCustomMCPs(username);
  if (!storedCustomMcpConfigs[id]) return false;

  delete storedCustomMcpConfigs[id];
  saveStoredCustomMCPs(username, storedCustomMcpConfigs);
  delete runtimeMcpAuthConfigs[id];

  log.info(`Removed custom MCP: ${id}`);
  return true;
};

export const getCustomMCPs = (username: string): CustomMCPConfig[] => {
  return Object.values(loadStoredCustomMCPs(username));
};

export const isCustomMCP = (username: string, id: string): boolean => {
  const storedCustomMcpConfigs = loadStoredCustomMCPs(username);
  return !!storedCustomMcpConfigs[id];
};
