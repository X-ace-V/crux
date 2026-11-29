// services/mcp/mcpAuth.ts

import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import axios from 'axios';
import jwt, { type SignOptions } from 'jsonwebtoken';
import { saveConnectorAuthData, hasConnectorAuthData, getConnectorAuthData } from './connectors.js';
import { getUserPaths, getUserDataDir } from '../../config.js';
import { resolveUserSlug } from '../../lib/userSlug.js';
import { getActiveUsername } from '../storage/database.js';
import { safeReadJSON, safeWriteJSON } from '../storage/storage.js';
import { getAnySessionWithClient } from '../session/sessionManager.js';
import { createLogger } from '../../utils/logger.js';
import { backendSecret, PROJECT_ROOT, type BackendSecret } from '../../config/env.js';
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

const PLATFORM_OAUTH_ENV_MAP: Record<string, { clientIdEnv: string; clientSecretEnv: BackendSecret }> = {
  github: { clientIdEnv: 'GITHUB_CLIENT_ID', clientSecretEnv: 'GITHUB_CLIENT_SECRET' },
  gmail:  { clientIdEnv: 'GOOGLE_CLIENT_ID', clientSecretEnv: 'GOOGLE_CLIENT_SECRET' },
};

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
    // Canva's MCP OAuth only allowlists loopback redirect URIs (localhost is
    // auto-approved); our public hosted callback (api.crux.org.in) is rejected
    // with "Invalid redirect URI. It must be from an allowed host." So Canva's
    // DCR + PKCE + callback all run on the LOCAL backend's loopback address
    // (see getOAuthCallbackUrl). That ties the token + session to the user's
    // machine, so the cloud device can't use Canva — localOnly keeps it off
    // cloud, same as chrome/computer-use.
    localOnly: true,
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
    // Controls the user's apps via the OS accessibility layer. On a cloud
    // container it would drive the container, not the user's PC — so never
    // sync/run there.
    localOnly: true,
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
    // Spawns a headless Playwright browser on the user's machine over stdio —
    // a cloud container can't drive it, so keep it desktop-only.
    localOnly: true,
    command: PLAYWRIGHT_MCP_COMMAND,
    setupInstructions:
      'Browser automation via Playwright. Needs Node.js installed; the first connect runs `npx @playwright/mcp@latest`, which downloads the server (and browser binaries on first use) and may take a minute.',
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
    clientSecret: backendSecret(platformSecretEnv.clientSecretEnv),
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

// Tamper-proof `state` for custom_oauth round-trips. Signing with
// BETTER_AUTH_SECRET is what stops OAuth account fixation: an attacker cannot
// mint a state carrying a victim's userId, so they cannot bind their own
// provider account to someone else's Crux account. Mirrors
// auth/channelOAuthState.ts (same lib/secret, distinct `kind` claim).
const CUSTOM_OAUTH_STATE_EXPIRY: SignOptions['expiresIn'] = '10m';
const CUSTOM_OAUTH_STATE_KIND = 'mcp_custom_oauth' as const;

const getCustomOAuthStateSecret = (): string => {
  const secret = backendSecret('BETTER_AUTH_SECRET');
  if (!secret || secret.length < 32) {
    throw new Error(
      'BETTER_AUTH_SECRET must be set to a 32+ character random string for MCP OAuth state.',
    );
  }
  return secret;
};

// Outstanding state ids (jti -> expiry ms). A state is accepted once: verify deletes it.
const CUSTOM_OAUTH_STATE_TTL_MS = 10 * 60 * 1000;
const pendingCustomOAuthStates = new Map<string, number>();

export const buildCustomOAuthState = (mcpId: string, userId?: string): string => {
  const now = Date.now();
  for (const [id, exp] of pendingCustomOAuthStates) if (exp < now) pendingCustomOAuthStates.delete(id);
  const jti = crypto.randomUUID();
  pendingCustomOAuthStates.set(jti, now + CUSTOM_OAUTH_STATE_TTL_MS);
  const claims = { kind: CUSTOM_OAUTH_STATE_KIND, mcp: mcpId, userId, jti };
  const options: SignOptions = { algorithm: 'HS256', expiresIn: CUSTOM_OAUTH_STATE_EXPIRY };
  return jwt.sign(claims, getCustomOAuthStateSecret(), options);
};

// Returns { mcp, userId } from a valid signed state, or null if the state is
// forged, tampered, expired, or already used (one-time). userId is undefined when the flow initiator had
// no session (callback then falls back to the browser cookie).
export const verifyCustomOAuthState = (state: string): { mcp: string; userId?: string } | null => {
  try {
    const decoded = jwt.verify(state, getCustomOAuthStateSecret(), { algorithms: ['HS256'] });
    if (typeof decoded !== 'object' || decoded === null) return null;
    const claims = decoded as Record<string, unknown>;
    if (claims.kind !== CUSTOM_OAUTH_STATE_KIND) return null;
    if (typeof claims.mcp !== 'string') return null;
    if (typeof claims.jti !== 'string' || !pendingCustomOAuthStates.delete(claims.jti)) return null;
    return { mcp: claims.mcp, userId: typeof claims.userId === 'string' ? claims.userId : undefined };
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

const loadStoredCustomMCPs = (username: string): Record<string, CustomMCPConfig> => {
  const userPaths = getUserPaths(username);
  return safeReadJSON<Record<string, CustomMCPConfig>>(userPaths.customMcpsPath, {});
};

const saveStoredCustomMCPs = (username: string, customMcpConfigs: Record<string, CustomMCPConfig>): void => {
  const userPaths = getUserPaths(username);
  safeWriteJSON(userPaths.customMcpsPath, customMcpConfigs);
};

// ── Reachability classification (single source of truth for localOnly) ──
//
// A custom MCP is "machine-bound" (localOnly) when it can only ever run on the
// user's own machine, so it must never sync to or run on the cloud device:
//   - stdio transport — spawns an arbitrary binary the cloud container lacks; OR
//   - an HTTP/SSE URL whose host is loopback / link-local / private-LAN / *.local
//     — the cloud would resolve that to ITS OWN network, not the user's box.
// Note this is SEPARATE from the transport `type`: a localhost URL is still a
// 'remote' (HTTP) transport, but it is NOT cloud-reachable, so localOnly must be
// true while type stays 'remote'. Conflating the two (the old `type === 'local'`
// check) let a localhost-URL custom MCP sync to cloud and silently break.

/** Extract a lowercased hostname from a possibly scheme-less URL string. */
const extractUrlHost = (rawUrl: string): string | null => {
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  try {
    const hasScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed);
    // URL.hostname strips IPv6 brackets, so "[::1]" → "::1".
    const host = new URL(hasScheme ? trimmed : `http://${trimmed}`).hostname.toLowerCase();
    return host || null;
  } catch {
    return null;
  }
};

/** True for loopback, link-local, private-LAN, and *.local / *.localhost hosts. */
const isLoopbackOrPrivateHost = (host: string): boolean => {
  if (!host) return false;
  // Hostnames
  if (host === 'localhost' || host.endsWith('.localhost')) return true;
  if (host.endsWith('.local')) return true;                  // mDNS / Bonjour
  // IPv4
  if (host === '0.0.0.0') return true;                       // unspecified / "all interfaces"
  if (/^127\./.test(host)) return true;                      // 127.0.0.0/8 loopback
  if (/^10\./.test(host)) return true;                       // 10.0.0.0/8 private
  if (/^192\.168\./.test(host)) return true;                 // 192.168.0.0/16 private
  if (/^172\.(1[6-9]|2\d|3[01])\./.test(host)) return true;  // 172.16.0.0/12 private
  if (/^169\.254\./.test(host)) return true;                 // 169.254.0.0/16 link-local
  // IPv6 (brackets already stripped by URL.hostname)
  if (host === '::1' || host === '::') return true;          // loopback / unspecified
  if (/^f[cd][0-9a-f]{2}:/i.test(host)) return true;         // fc00::/7 unique-local
  if (/^fe80:/i.test(host)) return true;                     // fe80::/10 link-local
  return false;
};

/**
 * Decide whether a custom MCP must stay on the desktop (never reach the cloud).
 * Used by every path that registers a custom MCP into the runtime map
 * (add / update / init / synced-from-desktop), so the localOnly flag is derived
 * identically on the desktop AND recomputed on the cloud device — the cloud
 * never trusts an inbound flag, it re-derives from the definition.
 */
export const isMachineBoundCustomMCP = (cfg: {
  type?: 'local' | 'remote';
  command?: string[];
  url?: string;
}): boolean => {
  if (cfg.command && cfg.command.length > 0) return true; // stdio
  if (cfg.type === 'local') return true;
  if (cfg.url) {
    const host = extractUrlHost(cfg.url);
    if (host && isLoopbackOrPrivateHost(host)) return true;
  }
  return false;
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
    // Effective reachability: honor the user's stored choice, but re-OR with
    // detection so a synced/legacy def whose loopback URL was mislabeled
    // "public" can never be downgraded to cloud-capable on this device.
    localOnly: customMcpConfig.localOnly === true || isMachineBoundCustomMCP(customMcpConfig),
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
  // Use the slug from the bound DB context — it's already resolved (the read
  // above used it) and needs NO Neon round-trip. resolveUserSlug() does a
  // Prisma/Neon query that THROWS on the packaged desktop backend (no cloud DB
  // reachable), which previously aborted this function before it could write
  // the credential files → the gmail MCP server started with no creds and the
  // connection failed in production. Fall back to resolveUserSlug only if the
  // context is somehow unbound.
  const slug = getActiveUsername() ?? await resolveUserSlug(userId);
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
  // The scope the user picked in the add form (true = "local only"). Treated as
  // intent: we OR it with auto-detection, so a user who marks a localhost URL
  // "public" (localOnly:false) still ends up local-only.
  localOnly?: boolean;
}): CustomMCPConfig => {
  const customMcpId = slugify(options.name);
  const authType: MCPAuthType = options.clientId && options.clientSecret ? 'custom_oauth' : 'none';
  const isLocal = !!options.command;
  const type: 'local' | 'remote' = isLocal ? 'local' : 'remote';
  const command = isLocal ? [options.command!, ...(options.args || [])] : undefined;
  // Resolve the stored truth now: user choice OR machine-bound detection.
  const resolvedLocalOnly = (options.localOnly ?? false)
    || isMachineBoundCustomMCP({ type, command, url: options.url });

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
    localOnly: resolvedLocalOnly,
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
  localOnly?: boolean;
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

  // Re-resolve reachability. The intent floor is the explicit choice if the
  // request carried one, else the previously-stored value — so a name-only
  // edit never silently downgrades a local-only MCP to cloud. Detection is
  // always OR'd on top, so making something public requires BOTH an explicit
  // localOnly:false AND a non-loopback URL.
  const intentFloor = updates.localOnly !== undefined
    ? updates.localOnly
    : (existingConfig.localOnly ?? false);
  existingConfig.localOnly = intentFloor || isMachineBoundCustomMCP(existingConfig);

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
