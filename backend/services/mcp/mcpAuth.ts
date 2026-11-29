// services/mcp/mcpAuth.ts

import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import axios from 'axios';
import jwt, { type SignOptions } from 'jsonwebtoken';
import { saveConnectorAuthData, hasConnectorAuthData, getConnectorAuthData } from './connectors.js';
import { getUserPaths, getUserDataDir } from '../../config.js';
import { getLocalIdentity } from '../../auth/localTokenValidator.js';
import { getActiveUsername } from '../storage/database.js';
import { safeReadJSON, writeJSONAtomic } from '../storage/storage.js';
import { encrypt, decrypt } from '../../lib/encryption.js';
import { getAnySessionWithClient } from '../session/sessionManager.js';
import { createLogger, errMsg } from '../../utils/logger.js';
import { backendSecret, PROJECT_ROOT } from '../../config/env.js';
import { resolveOpenComputerUseBinary } from './openComputerUseBinary.js';
import type { GoogleCapabilityMap } from './googlePreflight.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const log = createLogger('MCP_AUTH');

// Native open-computer-use MCP server binary, resolved once at load. Null when
// no prebuilt runtime ships for this OS (connector then fails clearly at connect
// rather than silently mis-spawning).
const OPEN_COMPUTER_USE_BIN = resolveOpenComputerUseBinary();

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

const GOOGLE_CONNECTOR_ID = 'gmail';

// Playwright MCP runs over stdio via npx. On Windows `npx` is a .cmd shim that
// can't be spawned directly (no shell), so wrap it in `cmd /c`; POSIX spawns npx
// directly. First launch downloads the package, hence the long connect timeout.
const PLAYWRIGHT_MCP_COMMAND =
  process.platform === 'win32'
    ? ['cmd', '/c', 'npx', '-y', '@playwright/mcp@latest']
    : ['npx', '-y', '@playwright/mcp@latest'];

// ── Built-In Registry ──

const BUILTIN_CONNECTORS: MCPAuthConfig[] = [
  {
    id: 'github',
    name: 'GitHub',
    // GitHub's remote MCP server accepts a personal access token as
    // `Authorization: Bearer <PAT>` (see remoteMcpAuthHeaders).
    url: 'https://api.githubcopilot.com/mcp/',
    authType: 'api_key',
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
    // open-computer-use (@qwen-code/open-computer-use): a prebuilt native MCP
    // server that speaks stdio MCP directly, so we spawn the platform binary
    // with `mcp` — no Node loader / ELECTRON_RUN_AS_NODE needed. App-scoped +
    // accessibility-tree based: tools take an `app` arg and the agent calls
    // get_app_state(app) once per turn before acting. See openComputerUseBinary.ts.
    command: [OPEN_COMPUTER_USE_BIN || 'open-computer-use', 'mcp'],
    setupInstructions:
      'Lets Crux see and control your apps through the OS accessibility layer. On macOS, grant Accessibility and Screen Recording permission to Crux in System Settings → Privacy & Security. Windows needs a signed-in desktop session.',
  },
  {
    id: 'playwright',
    name: 'Playwright',
    authType: 'none',
    type: 'local',
    command: PLAYWRIGHT_MCP_COMMAND,
    setupInstructions:
      'Browser automation via Playwright. Needs Node.js installed; the first connect runs `npx @playwright/mcp@latest`, which downloads the server (and browser binaries on first use) and may take a minute.',
  },
];

// ── Helpers ──

// Tamper-proof `state` for custom_oauth round-trips. Signing with
// OAUTH_STATE_SECRET is what stops OAuth account fixation: an attacker cannot
// mint a state carrying a victim's userId, so they cannot bind their own
// provider account to someone else's Crux account.
const CUSTOM_OAUTH_STATE_EXPIRY: SignOptions['expiresIn'] = '10m';
const CUSTOM_OAUTH_STATE_KIND = 'mcp_custom_oauth' as const;

const getCustomOAuthStateSecret = (): string => {
  const secret = backendSecret('OAUTH_STATE_SECRET');
  if (!secret || secret.length < 32) {
    throw new Error(
      'OAUTH_STATE_SECRET must be set to a 32+ character random string for MCP OAuth state.',
    );
  }
  return secret;
};

// Outstanding state ids (jti -> expiry ms). A state is accepted once: verify deletes it.
const CUSTOM_OAUTH_STATE_TTL_MS = 10 * 60 * 1000;
// The PKCE verifier stays here, server-side; only its S256 challenge goes out.
const pendingCustomOAuthStates = new Map<string, { exp: number; codeVerifier?: string }>();

export const buildCustomOAuthState = (mcpId: string, userId?: string, codeVerifier?: string): string => {
  const now = Date.now();
  for (const [id, { exp }] of pendingCustomOAuthStates) if (exp < now) pendingCustomOAuthStates.delete(id);
  const jti = crypto.randomUUID();
  pendingCustomOAuthStates.set(jti, { exp: now + CUSTOM_OAUTH_STATE_TTL_MS, codeVerifier });
  const claims = { kind: CUSTOM_OAUTH_STATE_KIND, mcp: mcpId, userId, jti };
  const options: SignOptions = { algorithm: 'HS256', expiresIn: CUSTOM_OAUTH_STATE_EXPIRY };
  return jwt.sign(claims, getCustomOAuthStateSecret(), options);
};

// Returns { mcp, userId } from a valid signed state, or null if the state is
// forged, tampered, expired, or already used (one-time). userId is undefined when the flow initiator had
// no session (callback then falls back to the browser cookie).
export const verifyCustomOAuthState = (state: string): { mcp: string; userId?: string; codeVerifier?: string } | null => {
  try {
    const decoded = jwt.verify(state, getCustomOAuthStateSecret(), { algorithms: ['HS256'] });
    if (typeof decoded !== 'object' || decoded === null) return null;
    const claims = decoded as Record<string, unknown>;
    if (claims.kind !== CUSTOM_OAUTH_STATE_KIND) return null;
    if (typeof claims.mcp !== 'string') return null;
    const pending = typeof claims.jti === 'string' ? pendingCustomOAuthStates.get(claims.jti) : undefined;
    if (!pending || !pendingCustomOAuthStates.delete(claims.jti as string)) return null;
    return { mcp: claims.mcp, userId: typeof claims.userId === 'string' ? claims.userId : undefined, codeVerifier: pending.codeVerifier };
  } catch {
    return null;
  }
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

// On disk a row's env + header values live in one AES-GCM blob (`secrets`).
// Older files kept `env` and a never-working OAuth `clientId`/`clientSecret` in plaintext.
type StoredCustomMCP = Omit<CustomMCPConfig, 'env' | 'headers'> & {
  secrets?: string;
  env?: Record<string, string>;
  clientId?: string;
  clientSecret?: string;
};

const loadStoredCustomMCPs = (username: string): Record<string, CustomMCPConfig> => {
  const userPaths = getUserPaths(username);
  const stored = safeReadJSON<Record<string, StoredCustomMCP>>(userPaths.customMcpsPath, {});
  const configs: Record<string, CustomMCPConfig> = {};
  let hasPlaintext = false;
  for (const [id, row] of Object.entries(stored)) {
    const { secrets, env, clientId, clientSecret, ...rest } = row;
    if (env || clientId || clientSecret || rest.authType === 'custom_oauth') hasPlaintext = true;
    let decrypted: { env?: Record<string, string>; headers?: Record<string, string> } = {};
    let lockedSecrets: string | undefined;
    if (secrets) {
      try { decrypted = JSON.parse(decrypt(secrets)); } catch { lockedSecrets = secrets; log.warn(`Could not decrypt secrets of custom MCP ${id}`); }
    }
    configs[id] = {
      ...rest,
      ...(lockedSecrets ? { lockedSecrets } : {}),
      authType: rest.authType === 'custom_oauth' ? 'none' : rest.authType,
      ...(decrypted.env || env ? { env: decrypted.env || env } : {}),
      ...(decrypted.headers ? { headers: decrypted.headers } : {}),
    };
  }
  if (hasPlaintext) {
    try {
      saveStoredCustomMCPs(username, configs);
      log.info('Encrypted plaintext custom MCP secrets');
    } catch (err) {
      log.error('Could not rewrite custom MCPs encrypted:', errMsg(err));
    }
  }
  return configs;
};

const saveStoredCustomMCPs = (username: string, customMcpConfigs: Record<string, CustomMCPConfig>): void => {
  const userPaths = getUserPaths(username);
  const rows: Record<string, StoredCustomMCP> = {};
  for (const [id, { env, headers, lockedSecrets, ...rest }] of Object.entries(customMcpConfigs)) {
    // New env/headers replace a locked blob; otherwise it is kept verbatim (never dropped).
    const secrets = env || headers ? encrypt(JSON.stringify({ env, headers })) : lockedSecrets;
    rows[id] = secrets ? { ...rest, secrets } : rest;
  }
  writeJSONAtomic(userPaths.customMcpsPath, rows, 0o600);
};

const toRuntimeMcpAuthConfig = (customMcpConfig: CustomMCPConfig): MCPAuthConfig => {
  return {
    id: customMcpConfig.id,
    name: customMcpConfig.name,
    url: customMcpConfig.url,
    type: customMcpConfig.type,
    authType: customMcpConfig.authType,
    command: customMcpConfig.command,
    env: customMcpConfig.env,
    headers: customMcpConfig.headers,
    isCustom: true,
    ...(customMcpConfig.lockedSecrets ? { secretsLocked: true } : {}),
  };
};

const slugify = (name: string): string =>
  name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

// ── Public API ──

export const loadMCPAuthConfigs = (): void => {
  for (const connectorConfig of BUILTIN_CONNECTORS) {
    runtimeMcpAuthConfigs[connectorConfig.id] = { ...connectorConfig };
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

export const requiresAuth = (mcpId: string): boolean => {
  const authType = runtimeMcpAuthConfigs[mcpId]?.authType;
  return authType !== 'none' && authType !== 'mcp_url';
};

// Headers for a remote MCP: a custom connector's own headers, plus a Bearer
// from what the user saved: the API key / PAT (api_key, e.g. GitHub) or the
// OAuth access token (opencode_oauth).
export const remoteMcpAuthHeaders = async (
  userId: string,
  config: MCPAuthConfig,
): Promise<Record<string, string> | undefined> => {
  const headers: Record<string, string> = { ...config.headers };
  if (config.authType === 'api_key' || config.authType === 'opencode_oauth') {
    const creds = (await getConnectorAuthData(userId, config.id))?.credentials;
    const token = config.authType === 'api_key' ? creds?.apiKey : creds?.accessToken;
    if (token) headers.Authorization = `Bearer ${token}`;
  }
  return Object.keys(headers).length ? headers : undefined;
};

// The only custom_oauth connector is Google Workspace, on the user's own (BYOK) client.
const resolveOAuthCredentials = async (
  mcpId: string,
  userId?: string,
): Promise<{ clientId?: string; clientSecret?: string }> => {
  if (mcpId !== GOOGLE_CONNECTOR_ID || !userId) return {};
  const stored = await getConnectorAuthData(userId, GOOGLE_CONNECTOR_ID);
  return { clientId: stored?.byok?.clientId, clientSecret: stored?.byok?.clientSecret };
};

export function generatePKCE(): { codeVerifier: string; codeChallenge: string } {
  const codeVerifier = crypto.randomBytes(32).toString('base64url');
  const codeChallenge = crypto.createHash('sha256').update(codeVerifier).digest('base64url');
  return { codeVerifier, codeChallenge };
}

// Last OAuth failure per connector, read by the desktop's connect poll.
// In memory: a restart drops it, and with it any pending flow.
const connectorAuthErrors = new Map<string, string>();
export const setConnectorAuthError = (mcpId: string, message: string): void => { connectorAuthErrors.set(mcpId, message); };
export const clearConnectorAuthError = (mcpId: string): void => { connectorAuthErrors.delete(mcpId); };
export const getConnectorAuthError = (mcpId: string): string | undefined => connectorAuthErrors.get(mcpId);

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

  const { codeVerifier, codeChallenge } = generatePKCE();
  clearConnectorAuthError(mcpId);
  const url = new URL(config.authorizationUrl);
  url.searchParams.set('client_id', clientId);
  url.searchParams.set('redirect_uri', callbackUrl);
  url.searchParams.set('state', buildCustomOAuthState(mcpId, userId, codeVerifier));
  url.searchParams.set('code_challenge', codeChallenge);
  url.searchParams.set('code_challenge_method', 'S256');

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
  codeVerifier?: string,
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
      ...(codeVerifier ? { code_verifier: codeVerifier } : {}),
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
        maxRedirects: 0, // a 307/308 would resend code + client secret to another origin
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
  const slug = getActiveUsername() ?? getLocalIdentity().slug;
  const { oauthKeysPath, credentialsPath } = getGoogleWorkspaceTempPaths(slug);

  if (authData?.oauthKeys) writeJSONAtomic(oauthKeysPath, authData.oauthKeys);
  if (authData?.credentials) writeJSONAtomic(credentialsPath, authData.credentials);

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
  headers?: Record<string, string>;
  authType: MCPAuthType;
}): CustomMCPConfig => {
  const customMcpId = slugify(options.name);
  const isLocal = !!options.command;
  const type: 'local' | 'remote' = isLocal ? 'local' : 'remote';
  const command = isLocal ? [options.command!, ...(options.args || [])] : undefined;

  const customMcpConfig: CustomMCPConfig = {
    id: customMcpId,
    name: options.name,
    url: options.url,
    type,
    authType: options.authType,
    command,
    env: options.env,
    headers: options.headers,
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
  env?: Record<string, string>; headers?: Record<string, string>; authType?: MCPAuthType;
}): CustomMCPConfig | null => {
  const storedCustomMcpConfigs = loadStoredCustomMCPs(username);
  if (!storedCustomMcpConfigs[id]) return null;

  const existingConfig = storedCustomMcpConfigs[id];
  if (updates.name !== undefined) existingConfig.name = updates.name;
  if (updates.url !== undefined) existingConfig.url = updates.url;
  if (updates.command !== undefined) {
    existingConfig.command = [updates.command, ...(updates.args || [])];
  } else if (updates.args !== undefined && existingConfig.command?.length) {
    existingConfig.command = [existingConfig.command[0], ...updates.args];
  }
  if (updates.env !== undefined) existingConfig.env = updates.env;
  if (updates.headers !== undefined) existingConfig.headers = updates.headers;
  if (updates.authType !== undefined) existingConfig.authType = updates.authType;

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
