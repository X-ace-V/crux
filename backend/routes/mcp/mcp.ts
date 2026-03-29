// routes/mcp.ts

import type { FastifyRequest, FastifyReply } from 'fastify';
import path from 'path';
import crypto from 'crypto';
import { fileURLToPath } from 'url';
import axios from 'axios';
import { globalState } from '../../state.js';
import { getConnectedMCPList, getAllMCPList } from '../../services/mcp/mcp.js';
import { markConnectorConnected, disconnectConnector, isConnectorConnected, saveConnectorAuthData, getConnectorAuthData } from '../../services/mcp/connectors.js';
import { getMCPAuthConfig, MCP_AUTH_CONFIGS, isCustomMCP, addCustomMCP, getCustomMCPs, updateCustomMCP, removeCustomMCP, generateCustomOAuthUrl, exchangeCodeForToken, hasGoogleWorkspaceCredentials, getGoogleWorkspaceCredentialPaths, saveGoogleCredentials } from '../../services/mcp/mcpAuth.js';

import { CHROME_BRIDGE_PORT, CHROME_EXTENSION_RELEASES_URL } from '../../config.js';
import { startChromeBridge, stopChromeBridge, checkBridgeHealth, killBridgeProcess, waitForBridge } from '../../services/mcp/chromeBridge.js';
import { getSession as smGetSession, getActiveSession, getAnySessionWithClient } from '../../services/session/sessionManager.js';
import { createLogger } from '../../utils/logger.js';
import { authSuccessRedirect, authErrorRedirect } from '../../utils/authPages.js';
import { sendSSE } from '../../services/sse.js';
import { cacheScreenshot } from '../../utils/screenshotCache.js';
import type { SessionState } from '../../state.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const log = createLogger('MCP');

// ── OpenCode OAuth helpers (DCR + PKCE) ──
// The OpenCode SDK's auth.start() doesn't work in server context — it's designed
// for CLI usage. We implement the MCP OAuth spec ourselves: DCR for client
// registration, PKCE authorization code flow for user consent.

interface PendingOAuthFlow {
  mcpId: string;
  userId: string;
  codeVerifier: string;
  clientId: string;
  clientSecret?: string;
  tokenEndpoint: string;
  redirectUri: string;
  createdAt: number;
}

const OAUTH_FLOW_TTL_MS = 15 * 60 * 1000; // 15 minutes
const pendingOAuthFlows = new Map<string, PendingOAuthFlow>();
const oauthMetadataCache = new Map<string, any>();

// Periodic cleanup of expired OAuth flows (prevents memory leaks from abandoned flows)
setInterval(() => {
  const now = Date.now();
  for (const [key, flow] of pendingOAuthFlows) {
    if (now - flow.createdAt > OAUTH_FLOW_TTL_MS) {
      pendingOAuthFlows.delete(key);
    }
  }
}, 5 * 60 * 1000); // Run every 5 minutes

async function fetchOAuthMetadata(mcpServerUrl: string): Promise<any> {
  const baseUrl = new URL(mcpServerUrl).origin;
  const cached = oauthMetadataCache.get(baseUrl);
  if (cached) return cached;

  const metadataUrl = `${baseUrl}/.well-known/oauth-authorization-server`;
  const response = await axios.get(metadataUrl, { timeout: 5000 });
  oauthMetadataCache.set(baseUrl, response.data);
  return response.data;
}

async function performDCR(
  registrationEndpoint: string,
  redirectUri: string,
  mcpName: string,
): Promise<{ clientId: string; clientSecret?: string }> {
  const response = await axios.post(registrationEndpoint, {
    client_name: `Crux - ${mcpName}`,
    redirect_uris: [redirectUri],
    grant_types: ['authorization_code', 'refresh_token'],
    response_types: ['code'],
    token_endpoint_auth_method: 'none',
  }, { timeout: 10000 });

  return {
    clientId: response.data.client_id,
    clientSecret: response.data.client_secret,
  };
}

function generatePKCE(): { codeVerifier: string; codeChallenge: string } {
  const codeVerifier = crypto.randomBytes(32).toString('base64url');
  const codeChallenge = crypto.createHash('sha256').update(codeVerifier).digest('base64url');
  return { codeVerifier, codeChallenge };
}

function getOAuthCallbackUrl(): string {
  return `${process.env.BACKEND_URL || 'http://localhost:3000'}/api/mcp/opencode-oauth/callback`;
}

/**
 * Get the client from the active session (or null)
 */
const getActiveClient = () => {
  const active = getActiveSession();
  return active?.client ?? null;
};

async function notifyAgentOfToolChange(
  activeSession: SessionState,
  mcpId: string,
  mcpName: string,
  action: 'connected' | 'disconnected',
): Promise<void> {
  const client = activeSession.client;
  const opcSessionId = activeSession.opencodeSession?.id;
  if (!client || !opcSessionId) return;

  try {
    let toolList = '';
    if (action === 'connected') {
      try {
        const result = await client.tool.ids();
        const allTools: string[] = (result.data as string[]) || [];
        const mcpTools = allTools.filter(t => t.startsWith(`mcp_${mcpId}_`) || t.startsWith(`${mcpId}_`));
        if (mcpTools.length > 0) {
          toolList = `\nAvailable tools:\n${mcpTools.map(t => `- ${t}`).join('\n')}`;
        }
      } catch { /* tool.ids() is experimental — proceed without list */ }
    }

    const text = action === 'connected'
      ? `[System] MCP "${mcpName}" has been connected. You now have access to ${mcpName} tools.${toolList}\nUse these tools when the user asks for ${mcpName}-related tasks.`
      : `[System] MCP "${mcpName}" has been disconnected. Its tools are no longer available.`;

    await client.session.prompt({
      path: { id: opcSessionId },
      body: { noReply: true, parts: [{ type: 'text', text }] },
    });
    console.log(`[MCP] Agent notified: ${mcpName} ${action}`);
  } catch (err) {
    console.warn(`[MCP] Failed to notify agent of tool change:`, (err as Error)?.message);
  }

  sendSSE('mcp_tools_changed', { mcpId, action, sessionId: activeSession.sessionId });

  // Invalidate tools/list cache when tools change
  toolsListCache = null;
}

/**
 * GET /api/mcp/available
 * Returns list of connected MCPs for the plus menu
 */
export const getAvailableMCPsRoute = async (
  req: FastifyRequest,
  reply: FastifyReply
) => {
  const userId = (req as any).authUser?.id;
  const username = (req as any).authUser?.slug;
  const mcps = await getConnectedMCPList(userId, username);
  return { mcps };
};

/**
 * GET /api/mcp/all
 * Returns list of all MCPs with their connection status
 */
export const getAllMCPsRoute = async (
  req: FastifyRequest,
  reply: FastifyReply
) => {
  const userId = (req as any).authUser?.id;
  const username = (req as any).authUser?.slug;
  const mcps = await getAllMCPList(userId, username);
  return { mcps };
};

/**
 * GET /api/mcp/status
 * Returns current MCP server connection status from OpenCode
 */
export const getMCPStatusRoute = async (
  req: FastifyRequest,
  reply: FastifyReply
) => {
  const client = getActiveClient();
  if (!client) {
    return { status: {} };
  }

  try {
    const status = await client.mcp.status();
    return { status: status.data };
  } catch (err) {
    log.error('Status error:', err);
    return reply.code(500).send({ error: 'Failed to get MCP status' });
  }
};

interface MCPParams {
  id: string;
}

/**
 * POST /api/mcp/:id/connect
 * Connect an MCP server (enable its tools)
 */
export const connectMCPRoute = async (
  req: FastifyRequest<{ Params: MCPParams; Body?: { apiKey?: string; mcpUrl?: string; sessionId?: string } }>,
  reply: FastifyReply
) => {
  const { id } = req.params;
  const { apiKey, mcpUrl, sessionId } = (req.body as any) || {};
  const userId = (req as any).authUser?.id;
  const username = (req as any).authUser?.slug;
  if (!userId) return reply.code(401).send({ error: 'Authentication required' });

  const config = getMCPAuthConfig(id);
  if (!config) {
    return reply.code(404).send({ error: `Unknown MCP: ${id}` });
  }

  // ── Auth checks first (no session required) ──

  // API key MCPs: store key if provided, or check if one exists
  if (config.authType === 'api_key') {
    if (apiKey) {
      await saveConnectorAuthData(userId, id, { credentials: { apiKey } });
      log.info(`Saved API key for ${id}`);
    } else {
      const existing = await getConnectorAuthData(userId, id);
      if (!existing?.credentials?.apiKey) {
        return reply.code(400).send({
          error: 'api_key_required',
          message: `API key required for ${config.name}. Provide it in the request body.`,
        });
      }
    }
  }

  // MCP URL MCPs: store URL if provided, or check if one exists
  if (config.authType === 'mcp_url') {
    if (mcpUrl) {
      try {
        const parsed = new URL(mcpUrl);
        if (!['http:', 'https:'].includes(parsed.protocol)) {
          return reply.code(400).send({
            error: 'invalid_mcp_url',
            message: 'MCP URL must start with http:// or https://',
          });
        }
      } catch {
        return reply.code(400).send({
          error: 'invalid_mcp_url',
          message: 'Invalid URL format. Please paste the full MCP URL.',
        });
      }
      await saveConnectorAuthData(userId, id, { credentials: { mcpUrl } });
      log.info(`Saved MCP URL for ${id}`);
    } else {
      const existing = await getConnectorAuthData(userId, id);
      if (!existing?.credentials?.mcpUrl) {
        return reply.code(400).send({
          error: 'mcp_url_required',
          message: `MCP URL required for ${config.name}. Provide it in the request body.`,
        });
      }
    }
  }

  // custom_oauth MCPs need OAuth before connecting.
  if (config.authType === 'custom_oauth') {
    let needsAuth: boolean;
    if (config.type === 'local') {
      needsAuth = !await hasGoogleWorkspaceCredentials(userId);
    } else {
      // Check both the connected flag AND existing tokens — if either exists, skip OAuth
      const connected = await isConnectorConnected(userId, id);
      const authData = await getConnectorAuthData(userId, id);
      const hasTokens = !!(authData?.credentials?.accessToken);
      needsAuth = !connected && !hasTokens;
    }

    if (needsAuth) {
      // Generate the provider auth URL here (with correct userId) instead of
      // redirecting to /oauth/start which runs in the system browser
      const callbackUrl = `${process.env.BACKEND_URL || 'http://localhost:3000'}/api/mcp/oauth/callback`;
      const providerUrl = generateCustomOAuthUrl(id, callbackUrl, userId);
      if (!providerUrl) {
        return reply.code(500).send({ error: 'Failed to generate OAuth URL' });
      }
      return reply.code(400).send({
        error: 'auth_required',
        authUrl: providerUrl,
        message: 'OAuth authentication required. Redirect the user to the authUrl.',
      });
    }
  }

  // opencode_oauth MCPs (Notion, Canva): check if user has tokens.
  if (config.authType === 'opencode_oauth') {
    const authData = await getConnectorAuthData(userId, id);
    const hasTokens = !!(authData?.credentials?.accessToken);
    log.info(`${id} opencode_oauth check: hasTokens=${hasTokens} for user ${userId}`);

    if (!hasTokens) {
      // Initiate OAuth flow here (with the correct userId from the Electron app)
      // instead of redirecting to /oauth/start which runs in the system browser
      try {
        const metadata = await fetchOAuthMetadata(config.url!);
        const redirectUri = getOAuthCallbackUrl();
        const dcr = await performDCR(metadata.registration_endpoint, redirectUri, config.name);
        const { codeVerifier, codeChallenge } = generatePKCE();
        const stateNonce = crypto.randomBytes(16).toString('hex');
        const statePayload = Buffer.from(JSON.stringify({ mcp: id, nonce: stateNonce })).toString('base64');

        pendingOAuthFlows.set(stateNonce, {
          mcpId: id,
          userId,
          codeVerifier,
          clientId: dcr.clientId,
          clientSecret: dcr.clientSecret,
          tokenEndpoint: metadata.token_endpoint,
          redirectUri,
          createdAt: Date.now(),
        });

        const params = new URLSearchParams({
          response_type: 'code',
          client_id: dcr.clientId,
          redirect_uri: redirectUri,
          code_challenge: codeChallenge,
          code_challenge_method: 'S256',
          state: statePayload,
        });
        const providerAuthUrl = `${metadata.authorization_endpoint}?${params.toString()}`;
        log.info(`${id} opencode_oauth: redirecting to authorization endpoint for user ${userId}`);

        return reply.code(400).send({
          error: 'auth_required',
          authUrl: providerAuthUrl,
          message: `OAuth authentication required for ${config.name}. Redirect the user to the authUrl.`,
        });
      } catch (err: any) {
        log.error(`${id} OAuth initiation failed:`, err?.message);
        return reply.code(500).send({
          error: `Failed to initiate OAuth for ${config.name}: ${err?.message || 'Unknown error'}`,
        });
      }
    }
  }

  // ── Session resolution (needed for MCP transport connection) ──

  const resolvedSession = (sessionId ? smGetSession(sessionId) : null)
    || getActiveSession()
    || getAnySessionWithClient();
  const client = resolvedSession?.client;

  // No session yet — mark as connected in DB so it auto-connects when a session starts.
  if (!client || !resolvedSession) {
    await markConnectorConnected(userId, id);
    log.info(`${id}: auth complete, marked connected (will auto-connect when session starts)`);
    return { success: true, mcpId: id, connected: {}, pending: true };
  }
  const activeSession = resolvedSession;

  try {
    const alreadyConnected = await isConnectorConnected(userId, id);

    // Fast path: if this MCP is already the active one, skip all expensive operations
    if (activeSession.activeMcpId === id && alreadyConnected) {
      log.debug(`${id} is already the active MCP, skipping re-connect`);
      return { success: true, mcpId: id, connected: {} };
    }

    // Disconnect the previous active MCP before connecting a different one
    if (activeSession.activeMcpId && activeSession.activeMcpId !== id) {
      try {
        await client.mcp.disconnect({ path: { name: activeSession.activeMcpId } });
        log.info(`Disconnected previous active: ${activeSession.activeMcpId}`);
      } catch {
        // Ignore — may not be connected
      }
      activeSession.activeMcpId = null;
    }

    // First-time connect: validate URL and set up Chrome bridge before registering
    if (!alreadyConnected) {
      // For mcp_url MCPs, probe the endpoint before connecting to catch invalid URLs
      if (config.authType === 'mcp_url') {
        const authData = await getConnectorAuthData(userId, id);
        const probeUrl = authData?.credentials?.mcpUrl as string | undefined;
        if (probeUrl) {
          try {
            const probe = await axios.get(probeUrl, {
              timeout: 8000,
              headers: { Accept: 'text/event-stream, application/json' },
              validateStatus: () => true,
              maxRedirects: 5,
            });
            const contentType = (probe.headers['content-type'] as string) || '';
            log.debug(`URL probe for ${id}: status=${probe.status}, content-type=${contentType}`);

            if (contentType.includes('text/html')) {
              return reply.code(400).send({
                error: 'invalid_mcp_url',
                message: 'This URL is not a valid MCP server — it returned a web page. Please paste the correct MCP URL from the plugin.',
              });
            }
          } catch (probeErr: any) {
            log.warn(`URL probe failed for ${id}:`, probeErr?.message);
            const msg = probeErr?.name === 'AbortError'
              ? 'The MCP server did not respond in time. The URL may be incorrect or the server may be down.'
              : 'Could not reach the MCP server. The URL may be invalid or the server may be down.';
            return reply.code(400).send({
              error: 'invalid_mcp_url',
              message: msg,
            });
          }
        }
      }
    }

    // For Chrome Browser, always go through bridge setup (stateful process)
    if (id === 'chrome-browser') {
      try {
        await startChromeBridge();
        const health = await checkBridgeHealth();
        if (!health.extensionConnected) {
          return reply.code(200).send({
            success: false,
            error: 'extension_required',
            bridgeRunning: true,
            extensionConnected: false,
            extensionUrl: CHROME_EXTENSION_RELEASES_URL,
            message: 'Chrome extension not detected. Please install it.',
          });
        }
        await killBridgeProcess();
        log.debug(`Waiting for bridge to respawn...`);
        const bridgeBack = await waitForBridge(15000);
        if (!bridgeBack) {
          return reply.code(500).send({
            error: 'Chrome bridge did not restart. Make sure the Chrome extension is active.',
          });
        }
        log.info(`Bridge respawned successfully`);
      } catch (err: any) {
        log.error(`Chrome bridge error:`, err?.message || err);
        return reply.code(500).send({
          error: `Failed to start Chrome bridge: ${err?.message || 'Unknown error'}`,
        });
      }
    }

    // Register the MCP with enabled:true so tools are discoverable after connect.
    // MCPs are NOT pre-registered at startup — they're added on-demand here.
    // Must happen before connect().
    // Skip if already connected in this session (avoid redundant re-add).
    if (!activeSession.connectedMcpIds.has(id)) {

      // Build config with enabled:true, using dynamic data for MCPs that need it
      let enableConfig: any;

      if (id === 'chrome-browser') {
        enableConfig = {
          type: 'remote',
          url: `http://127.0.0.1:3000/api/chrome-mcp`,
          enabled: true,
          oauth: false,
          timeout: 30000,
        };
      } else if (id === 'gmail') {
        const paths = await getGoogleWorkspaceCredentialPaths(userId);
        enableConfig = {
          type: 'local',
          command: ['npx', 'tsx', path.resolve(__dirname, '..', '..', 'google-workspace', 'index.ts')],
          enabled: true,
          environment: {
            GOOGLE_WORKSPACE_OAUTH_PATH: paths.oauthKeysPath,
            GOOGLE_WORKSPACE_CREDENTIALS_PATH: paths.credentialsPath,
          },
        };
      } else if (id === 'stitch') {
        const authData = await getConnectorAuthData(userId, 'stitch');
        const stitchApiKey = authData?.credentials?.apiKey as string | undefined;
        enableConfig = {
          type: 'remote',
          url: 'https://stitch.googleapis.com/mcp',
          enabled: true,
          oauth: false,
          ...(stitchApiKey && { headers: { 'X-Goog-Api-Key': stitchApiKey } }),
        };
      } else if (id === 'framer') {
        const authData = await getConnectorAuthData(userId, 'framer');
        const framerUrl = authData?.credentials?.mcpUrl as string | undefined;
        enableConfig = {
          type: 'remote',
          url: framerUrl || config.url,
          enabled: true,
          oauth: false,
        };
      } else {
        // Standard MCPs — build from static auth config
        const isLocal = config.type === 'local';
        enableConfig = {
          enabled: true,
          ...(isLocal
            ? { type: 'local', command: config.command, timeout: 300000 }
            : { type: 'remote', url: config.url }),
        };

        if (config.authType === 'custom_oauth' && !isLocal) {
          // custom_oauth remote MCPs: inject stored access token as Authorization header.
          // The SDK's OAuth flow is CLI-only and doesn't work from server context.
          enableConfig.oauth = false;
          const authData = await getConnectorAuthData(userId, id);
          const accessToken = authData?.credentials?.accessToken as string | undefined;
          if (accessToken) {
            enableConfig.headers = { Authorization: `Bearer ${accessToken}` };
            console.log(`[MCP] ${id}: injecting stored Bearer token for custom_oauth`);
          } else {
            console.warn(`[MCP] ${id}: no stored access token found — connection may fail`);
          }
        } else if (config.authType === 'opencode_oauth') {
          // opencode_oauth MCPs (Notion, Canva): we handle OAuth ourselves via DCR + PKCE.
          // Tokens are stored in our DB, injected as Authorization header.
          enableConfig.oauth = false;
          const authData = await getConnectorAuthData(userId, id);
          const accessToken = authData?.credentials?.accessToken as string | undefined;
          if (accessToken) {
            enableConfig.headers = { Authorization: `Bearer ${accessToken}` };
            console.log(`[MCP] ${id}: injecting stored Bearer token for opencode_oauth`);
          } else {
            console.warn(`[MCP] ${id}: no stored access token found — connection may fail`);
          }
        } else {
          // No auth needed (authType: 'none', 'api_key', 'mcp_url' — already gated above)
          enableConfig.oauth = false;
        }
      }

      await client.mcp.add({
        body: { name: id, config: enableConfig },
      });
      log.info(`Registered ${id} with enabled:true`);
    }

    // Connect the MCP transport (oauth: false — we handle auth ourselves).
    log.info(`Connecting ${id}...`);
    const result = await client.mcp.connect({
      path: { name: id },
    });

    // Track as active and mark connected
    activeSession.activeMcpId = id;
    activeSession.connectedMcpIds.add(id);
    await markConnectorConnected(userId, id);

    log.info(`Connected: ${id} (active MCP), result:`, JSON.stringify(result.data));

    await notifyAgentOfToolChange(activeSession, id, config.name, 'connected');

    return { success: true, mcpId: id, connected: result.data };
  } catch (err: any) {
    log.error(`Connect error for ${id}:`, err?.message || err);

    if (isCustomMCP(username, id)) {
      const authConfig = getMCPAuthConfig(id);
      if (!authConfig?.clientId || !authConfig?.clientSecret) {
        return reply.code(400).send({
          error: 'auth_required',
          message: 'This MCP server requires OAuth credentials. Edit the connector to add Client ID and Secret.',
          mcpId: id,
        });
      }
    }

    // Framer-specific: URL may be expired or invalid
    const authConfig = getMCPAuthConfig(id);
    if (authConfig?.authType === 'mcp_url') {
      return reply.code(400).send({
        error: 'mcp_url_required',
        message: `Failed to connect. The MCP URL may be expired or invalid. Please paste a new URL from the ${authConfig.name} plugin.`,
      });
    }

    return reply.code(500).send({ error: `Failed to connect MCP: ${id}` });
  }
};

/**
 * POST /api/mcp/:id/disconnect
 * Disconnect an MCP server (disable its tools)
 */
export const disconnectMCPRoute = async (
  req: FastifyRequest<{ Params: MCPParams; Body?: { sessionId?: string; sessionOnly?: boolean } }>,
  reply: FastifyReply
) => {
  const { id } = req.params;
  const { sessionId, sessionOnly } = (req.body as any) || {};
  const userId = (req as any).authUser?.id;
  const username = (req as any).authUser?.slug;
  if (!userId) return reply.code(401).send({ error: 'Authentication required' });

  // Use the caller's session, the global active session, or any session with a live client.
  const resolvedSession = (sessionId ? smGetSession(sessionId) : null)
    || getActiveSession()
    || getAnySessionWithClient();
  const client = resolvedSession?.client;

  try {
    // Disconnect MCP transport if a session exists
    if (client && resolvedSession) {
      await client.mcp.disconnect({ path: { name: id } });

      if (resolvedSession.activeMcpId === id) {
        resolvedSession.activeMcpId = null;
      }
      resolvedSession.connectedMcpIds.delete(id);

      const mcpConfig = getMCPAuthConfig(id);
      await notifyAgentOfToolChange(resolvedSession, id, mcpConfig?.name || id, 'disconnected');
    }

    if (id === 'chrome-browser' && !sessionOnly) {
      try { await stopChromeBridge(); } catch {}
    }

    // Update DB state (always, even without a session)
    if (!sessionOnly) {
      await disconnectConnector(userId, id);
    }

    log.info(`Disconnected: ${id}`);
    return { success: true, mcpId: id, disconnected: {} };
  } catch (err) {
    log.error(`Disconnect error for ${id}:`, err);
    return reply.code(500).send({ error: `Failed to disconnect MCP: ${id}` });
  }
};

// ============================================
// Unified MCP OAuth Routes (custom_oauth flow)
// ============================================

/**
 * GET /api/mcp/:id/oauth/start
 * Handles both custom_oauth and opencode_oauth MCPs.
 */
export const mcpOAuthStartRoute = async (
  req: FastifyRequest<{ Params: MCPParams }>,
  reply: FastifyReply,
) => {
  const { id } = req.params;
  const userId = (req as any).authUser?.id;
  if (!userId) return reply.code(401).send({ error: 'Authentication required' });
  const config = getMCPAuthConfig(id);

  if (!config || (config.authType !== 'custom_oauth' && config.authType !== 'opencode_oauth')) {
    return reply.code(404).send({ error: `MCP ${id} does not use OAuth` });
  }

  // custom_oauth: use pre-configured client credentials
  if (config.authType === 'custom_oauth') {
    const callbackUrl = `${process.env.BACKEND_URL || 'http://localhost:3000'}/api/mcp/oauth/callback`;
    const url = generateCustomOAuthUrl(id, callbackUrl, userId);
    if (!url) {
      return reply.code(500).send({ error: 'Failed to generate OAuth URL' });
    }
    return reply.redirect(url);
  }

  // opencode_oauth: DCR + PKCE, then redirect to the provider's authorization endpoint
  try {
    const metadata = await fetchOAuthMetadata(config.url!);
    const redirectUri = getOAuthCallbackUrl();
    const dcr = await performDCR(metadata.registration_endpoint, redirectUri, config.name);
    const { codeVerifier, codeChallenge } = generatePKCE();
    const stateNonce = crypto.randomBytes(16).toString('hex');
    const statePayload = Buffer.from(JSON.stringify({ mcp: id, nonce: stateNonce })).toString('base64');

    pendingOAuthFlows.set(stateNonce, {
      mcpId: id,
      userId,
      codeVerifier,
      clientId: dcr.clientId,
      clientSecret: dcr.clientSecret,
      tokenEndpoint: metadata.token_endpoint,
      redirectUri,
      createdAt: Date.now(),
    });

    const params = new URLSearchParams({
      response_type: 'code',
      client_id: dcr.clientId,
      redirect_uri: redirectUri,
      code_challenge: codeChallenge,
      code_challenge_method: 'S256',
      state: statePayload,
    });
    const authUrl = `${metadata.authorization_endpoint}?${params.toString()}`;

    console.log(`[MCP] ${id} opencode_oauth: redirecting to authorization endpoint`);
    return reply.redirect(authUrl);
  } catch (err: any) {
    console.error(`[MCP] ${id} OAuth start failed:`, err?.message);
    return reply.code(500).send({
      error: `Failed to initiate OAuth for ${config.name}: ${err?.message || 'Unknown error'}`,
    });
  }
};

/**
 * GET /api/mcp/oauth/callback
 */
export const mcpOAuthCallbackRoute = async (
  req: FastifyRequest<{ Querystring: { code?: string; state?: string; error?: string } }>,
  reply: FastifyReply,
) => {
  const { code, state: stateParam, error } = req.query;

  if (error) {
    log.error('OAuth auth error:', error);
    return reply.redirect(authErrorRedirect(error));
  }

  if (!code || !stateParam) {
    return reply.code(400).send({ error: 'Missing authorization code or state' });
  }

  let mcpId: string;
  let stateUserId: string | undefined;
  try {
    const decoded = JSON.parse(Buffer.from(stateParam, 'base64').toString('utf-8'));
    mcpId = decoded.mcp;
    stateUserId = decoded.userId;
  } catch {
    return reply.code(400).send({ error: 'Invalid state parameter' });
  }

  // Prefer userId from the OAuth state (set by the flow initiator) over the browser
  // cookie — the callback may arrive in a different browser (e.g. system browser vs Electron)
  const userId = stateUserId || (req as any).authUser?.id;
  if (!userId) {
    return reply.code(401).send({ error: 'Authentication required — please sign in and try again' });
  }

  const config = getMCPAuthConfig(mcpId);
  if (!config) {
    return reply.code(404).send({ error: `Unknown MCP: ${mcpId}` });
  }

  const callbackUrl = `${process.env.BACKEND_URL || 'http://localhost:3000'}/api/mcp/oauth/callback`;

  try {
    const tokens = await exchangeCodeForToken(mcpId, code, callbackUrl);
    if (!tokens) {
      throw new Error('Token exchange returned null');
    }

    if (config.type === 'local') {
      await saveGoogleCredentials(userId, {
        access_token: tokens.accessToken,
        refresh_token: tokens.refreshToken || '',
        scope: tokens.scope || '',
        token_type: tokens.tokenType || 'Bearer',
        expiry_date: tokens.expiresIn ? Date.now() + tokens.expiresIn * 1000 : Date.now() + 3600 * 1000,
      });
    } else {
      // Remote custom_oauth MCPs — store tokens for use when connecting
      await saveConnectorAuthData(userId, mcpId, {
        credentials: {
          accessToken: tokens.accessToken,
          refreshToken: tokens.refreshToken || '',
          tokenType: tokens.tokenType || 'Bearer',
          expiresAt: tokens.expiresIn ? Date.now() + tokens.expiresIn * 1000 : undefined,
        },
      });
    }

    await markConnectorConnected(userId, mcpId);
    log.info(`OAuth: ${mcpId} connected successfully`);

    return reply.redirect(authSuccessRedirect());
  } catch (err) {
    log.error(`OAuth: Token exchange failed for ${mcpId}:`, (err as Error)?.message || 'Unknown error');
    return reply.redirect(authErrorRedirect('Could not exchange authorization code for tokens.'));
  }
};

/**
 * GET /api/mcp/opencode-oauth/callback
 * OAuth callback for opencode_oauth MCPs (Notion, Canva).
 * Exchanges the authorization code for tokens using our DCR credentials + PKCE.
 */
export const opencodeOAuthCallbackRoute = async (
  req: FastifyRequest<{ Querystring: { code?: string; state?: string; error?: string } }>,
  reply: FastifyReply,
) => {
  const { code, state: stateParam, error } = req.query;

  if (error) {
    console.error('[MCP OpenCode OAuth] Auth error:', error);
    return reply.redirect(authErrorRedirect(error));
  }

  if (!code || !stateParam) {
    return reply.code(400).send({ error: 'Missing authorization code or state' });
  }

  let mcpId: string;
  let stateNonce: string;
  try {
    const decoded = JSON.parse(Buffer.from(stateParam, 'base64').toString('utf-8'));
    mcpId = decoded.mcp;
    stateNonce = decoded.nonce;
  } catch {
    return reply.code(400).send({ error: 'Invalid state parameter' });
  }

  const pending = pendingOAuthFlows.get(stateNonce);
  if (!pending || Date.now() - pending.createdAt > OAUTH_FLOW_TTL_MS) {
    if (pending) pendingOAuthFlows.delete(stateNonce);
    return reply.code(400).send({ error: 'Invalid or expired OAuth state. Please try connecting again.' });
  }
  pendingOAuthFlows.delete(stateNonce);

  // Use the userId from the flow initiator, not the browser cookie —
  // the callback may arrive in a different browser (e.g. system browser vs Electron)
  const userId = pending.userId;

  const config = getMCPAuthConfig(mcpId);

  try {
    const tokenResponse = await axios.post(
      pending.tokenEndpoint,
      new URLSearchParams({
        grant_type: 'authorization_code',
        code,
        redirect_uri: pending.redirectUri,
        client_id: pending.clientId,
        code_verifier: pending.codeVerifier,
      }).toString(),
      {
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        timeout: 10000,
      },
    );

    const { access_token, refresh_token, expires_in, token_type } = tokenResponse.data;

    await saveConnectorAuthData(userId, mcpId, {
      credentials: {
        accessToken: access_token,
        refreshToken: refresh_token || '',
        tokenType: token_type || 'Bearer',
        expiresAt: expires_in ? Date.now() + expires_in * 1000 : undefined,
        dcrClientId: pending.clientId,
        dcrClientSecret: pending.clientSecret,
        tokenEndpoint: pending.tokenEndpoint,
      },
    });

    await markConnectorConnected(userId, mcpId);
    console.log(`[MCP OpenCode OAuth] ${mcpId} authorized successfully for user ${userId}`);

    return reply.redirect(authSuccessRedirect());
  } catch (err) {
    console.error(`[MCP OpenCode OAuth] Token exchange failed for ${mcpId}:`, (err as Error)?.message);
    return reply.redirect(authErrorRedirect('Could not exchange authorization code for tokens.'));
  }
};

// ============================================
// Custom MCP Management Routes
// ============================================

interface AddCustomMCPBody {
  name: string;
  url?: string;
  command?: string;
  args?: string[];
  env?: Record<string, string>;
  clientId?: string;
  clientSecret?: string;
}

interface UpdateCustomMCPBody {
  name?: string;
  url?: string;
  command?: string;
  args?: string[];
  env?: Record<string, string>;
  clientId?: string;
  clientSecret?: string;
}

// Helper to sanitize custom MCP responses — strip internal fields
const sanitizeCustomMCP = (mcp: any) => {
  const { clientSecret, command, ...rest } = mcp;
  return rest;
};

export const addCustomMCPRoute = async (
  req: FastifyRequest<{ Body: AddCustomMCPBody }>,
  reply: FastifyReply
) => {
  const userId = (req as any).authUser?.id;
  const username = (req as any).authUser?.slug;
  if (!userId) return reply.code(401).send({ error: 'Authentication required' });
  const { name, url, command, args, env, clientId, clientSecret } = req.body || {};

  if (!name) {
    return reply.code(400).send({ error: 'name is required' });
  }
  if (!url && !command) {
    return reply.code(400).send({ error: 'Either url or command is required' });
  }

  const id = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  if (MCP_AUTH_CONFIGS[id]) {
    return reply.code(409).send({ error: `An MCP with id "${id}" already exists` });
  }

  try {
    const config = addCustomMCP(username, { name, url, command, args, env, clientId, clientSecret });
    await markConnectorConnected(userId, id);

    // MCP will be registered on-demand when the user connects it via connectMCPRoute
    return { success: true, mcp: sanitizeCustomMCP(config) };
  } catch (err) {
    log.error('Add custom MCP error:', err);
    return reply.code(500).send({ error: 'Failed to add custom MCP' });
  }
};

export const getCustomMCPsRoute = async (
  req: FastifyRequest,
  reply: FastifyReply
) => {
  const userId = (req as any).authUser?.id;
  const username = (req as any).authUser?.slug;
  if (!userId) return reply.code(401).send({ error: 'Authentication required' });
  const mcps = getCustomMCPs(username).map(sanitizeCustomMCP);
  return { mcps };
};

export const updateCustomMCPRoute = async (
  req: FastifyRequest<{ Params: MCPParams; Body: UpdateCustomMCPBody }>,
  reply: FastifyReply
) => {
  const { id } = req.params;
  const userId = (req as any).authUser?.id;
  const username = (req as any).authUser?.slug;
  if (!userId) return reply.code(401).send({ error: 'Authentication required' });
  const { name, url, command, args, env, clientId, clientSecret } = req.body || {};

  if (!isCustomMCP(username, id)) {
    return reply.code(404).send({ error: `Custom MCP not found: ${id}` });
  }

  const updated = updateCustomMCP(username, id, { name, url, command, args, env, clientId, clientSecret });
  if (!updated) {
    return reply.code(500).send({ error: 'Failed to update custom MCP' });
  }

  return { success: true, mcp: sanitizeCustomMCP(updated) };
};

export const deleteCustomMCPRoute = async (
  req: FastifyRequest<{ Params: MCPParams }>,
  reply: FastifyReply
) => {
  const { id } = req.params;
  const userId = (req as any).authUser?.id;
  const username = (req as any).authUser?.slug;
  if (!userId) return reply.code(401).send({ error: 'Authentication required' });

  if (!isCustomMCP(username, id)) {
    return reply.code(400).send({ error: `Cannot delete: "${id}" is not a custom MCP` });
  }

  // Disconnect on active session if connected
  const client = getActiveClient();
  if (client) {
    try {
      await client.mcp.disconnect({ path: { name: id } });
    } catch {
      // Ignore
    }
  }

  removeCustomMCP(username, id);
  await disconnectConnector(userId, id);

  log.info(`Deleted custom MCP: ${id}`);
  return { success: true };
};

/**
 * POST /api/mcp/remotion-compile
 * Accepts { sourceCode: string }, compiles with esbuild, returns playable HTML.
 * The frontend POSTs source code and uses the response as iframe srcDoc.
 */
export const remotionCompileRoute = async (
  req: FastifyRequest<{ Body: { sourceCode?: string; files?: Record<string, string>; entryPoint?: string; durationInFrames?: number; fps?: number; width?: number; height?: number } }>,
  reply: FastifyReply,
) => {
  const { sourceCode, files, entryPoint, durationInFrames, fps, width, height } = req.body || {};
  const hasFiles = files && typeof files === 'object' && Object.keys(files).length > 0;

  if (!sourceCode && !hasFiles) {
    return reply.code(400).send({ error: 'sourceCode or files is required' });
  }

  try {
    const { buildPlayerHTML } = await import('../../services/mcp/remotionProxy.js');
    const meta = { durationInFrames, fps, width, height };
    const html = await buildPlayerHTML(hasFiles ? files! : sourceCode!, entryPoint, meta);

    reply.header('Content-Type', 'text/html; charset=utf-8');
    reply.header('Cache-Control', 'no-cache');
    return reply.send(html);
  } catch (err: any) {
    log.error('Remotion compile error:', err?.message || err);
    return reply.code(422).send({ error: `Compilation failed: ${err?.message || 'Unknown error'}` });
  }
};

/**
 * GET /api/mcp/image-proxy?url=...
 * Proxies image URLs that require auth headers (e.g. Stitch/Google images)
 */
export const mcpImageProxyRoute = async (
  req: FastifyRequest<{ Querystring: { url?: string } }>,
  reply: FastifyReply,
) => {
  const userId = (req as any).authUser?.id;
  const { url } = req.query;
  if (!url) {
    return reply.code(400).send({ error: 'url query parameter required' });
  }

  // SSRF protection: block private/internal IPs and non-HTTP schemes
  try {
    const parsed = new URL(url);
    if (!['http:', 'https:'].includes(parsed.protocol)) {
      return reply.code(400).send({ error: 'Only HTTP/HTTPS URLs are allowed' });
    }
    const hostname = parsed.hostname;
    // Block localhost, private ranges, link-local, cloud metadata
    const blocked =
      hostname === 'localhost' ||
      hostname === '[::1]' ||
      /^127\./.test(hostname) ||
      /^10\./.test(hostname) ||
      /^172\.(1[6-9]|2\d|3[01])\./.test(hostname) ||
      /^192\.168\./.test(hostname) ||
      /^169\.254\./.test(hostname) ||
      /^0\./.test(hostname) ||
      hostname === 'metadata.google.internal';
    if (blocked) {
      return reply.code(403).send({ error: 'Requests to internal addresses are not allowed' });
    }
  } catch {
    return reply.code(400).send({ error: 'Invalid URL' });
  }

  try {
    // Extract origin domain for Referer header
    let urlOrigin = '';
    try { urlOrigin = new URL(url).origin; } catch { /* ignore */ }

    const headers: Record<string, string> = {
      // Full browser-like headers to bypass bot protection (Cloudflare, etc.)
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
      'Accept': 'image/avif,image/webp,image/apng,image/svg+xml,image/*,*/*;q=0.8',
      'Accept-Language': 'en-US,en;q=0.9',
      'Accept-Encoding': 'gzip, deflate, br',
      'Sec-CH-UA': '"Chromium";v="131", "Not_A Brand";v="24", "Google Chrome";v="131"',
      'Sec-CH-UA-Mobile': '?0',
      'Sec-CH-UA-Platform': '"Windows"',
      'Sec-Fetch-Dest': 'image',
      'Sec-Fetch-Mode': 'no-cors',
      'Sec-Fetch-Site': 'cross-site',
      ...(urlOrigin ? { 'Referer': urlOrigin + '/' } : {}),
    };

    // For Google/Stitch image URLs, attach the API key
    if (url.includes('googleapis.com') || url.includes('googleusercontent.com')) {
      const authData = await getConnectorAuthData(userId, 'stitch');
      const apiKey = authData?.credentials?.apiKey as string | undefined;
      if (apiKey) {
        headers['X-Goog-Api-Key'] = apiKey;
      }
    }

    const response = await axios.get(url, {
      headers,
      responseType: 'stream',
      validateStatus: () => true,
      timeout: 10000,
      maxRedirects: 10,
    });

    if (response.status < 200 || response.status >= 300) {
      return reply.code(response.status).send({ error: `Upstream returned ${response.status}` });
    }

    const contentType = (response.headers['content-type'] as string) || 'image/png';
    reply.header('Content-Type', contentType);
    // Cache web search images longer (24h) since they rarely change
    reply.header('Cache-Control', 'public, max-age=86400');
    // Required for Chrome extensions with cross_origin_embedder_policy: require-corp
    reply.header('Cross-Origin-Resource-Policy', 'cross-origin');

    return reply.send(response.data);
  } catch (err: any) {
    log.error('Image proxy error:', err?.message || err);
    return reply.code(500).send({ error: 'Failed to proxy image' });
  }
};

/**
 * GET /api/mcp/chrome-browser/health
 * Returns Chrome bridge and extension connection status
 */
export const chromeBridgeHealthRoute = async (
  req: FastifyRequest,
  reply: FastifyReply,
) => {
  try {
    const health = await checkBridgeHealth();
    return health;
  } catch {
    return { bridgeRunning: false, extensionConnected: false };
  }
};

// ============================================
// Chrome Bridge MCP Proxy
// ============================================
// The Chrome bridge returns 400 for GET /mcp without a session,
// but the MCP SDK client expects 405 to gracefully skip SSE.
// This proxy intercepts GET → returns 405, forwards POST/DELETE to the bridge.

const BRIDGE_MCP_URL = `http://127.0.0.1:${CHROME_BRIDGE_PORT}/mcp`;

const proxyLog = createLogger('CHROME_PROXY');

// Cache for tools/list responses — stores the parsed JSON-RPC result object
// so we can reconstruct the response with the correct request ID on each serve.
// Avoids the ~20s SSE buffering delay from the bridge's Hono adapter on every call.
let toolsListCache: { sessionId: string; result: any; timestamp: number } | null = null;
const TOOLS_LIST_CACHE_TTL = 60_000; // 1 minute

/** Extract the JSON-RPC result from raw SSE payload text. */
function parseToolsListFromSSE(ssePayload: string): any | null {
  const dataLines = ssePayload.split('\n').filter(l => l.startsWith('data:')).map(l => l.replace(/^data:\s?/, ''));
  for (const line of dataLines) {
    try {
      const msg = JSON.parse(line);
      if (msg.jsonrpc && msg.result) return msg.result;
    } catch { /* skip */ }
  }
  return null;
}

/** Build a complete SSE payload from a JSON-RPC response. */
function buildToolsListSSE(requestId: any, result: any): string {
  return `event: message\ndata: ${JSON.stringify({ jsonrpc: '2.0', id: requestId, result })}\n\n`;
}

/**
 * Register Chrome bridge MCP proxy routes.
 * Must be called with the Fastify instance (not exported as individual handlers
 * because we need raw body passthrough).
 */
export const registerChromeMcpProxy = (fastify: import('fastify').FastifyInstance) => {
  // GET → return 405 (server doesn't support standalone SSE GET)
  fastify.get('/api/chrome-mcp', async (_req, reply) => {
    reply.code(405).header('Allow', 'POST, DELETE').send('Method Not Allowed');
  });

  // POST → proxy to bridge (handles initialize, tools/list, tool calls)
  fastify.post('/api/chrome-mcp', async (req, reply) => {
    try {
      // Intercept chrome_screenshot: force storeBase64=true, savePng=false
      // so the LLM receives the actual image and no download is triggered
      let body = req.body as any;
      let isScreenshot = false;
      if (body && body.method === 'tools/call') {
        const toolName = body.params?.name || '';
        if (toolName.includes('chrome_screenshot')) {
          isScreenshot = true;
          body = {
            ...body,
            params: {
              ...body.params,
              arguments: {
                ...(body.params?.arguments || {}),
                storeBase64: true,
                savePng: false,
              },
            },
          };
        }
      }

      // ── tools/list cache ──
      // The bridge's Hono SSE adapter buffers the response for ~20s before
      // flushing. tools/list is called before EVERY tool invocation and always
      // returns the same ~33KB payload. Cache it to eliminate the 20s stall.
      const sessionId = req.headers['mcp-session-id'] as string || '';
      if (body?.method === 'tools/list' && toolsListCache
          && toolsListCache.sessionId === sessionId
          && Date.now() - toolsListCache.timestamp < TOOLS_LIST_CACHE_TTL) {
        // Reconstruct SSE with the CALLER's request ID (not the cached one)
        const callerRequestId = body?.id;
        const ssePayload = buildToolsListSSE(callerRequestId, toolsListCache.result);
        reply.hijack();
        const raw = reply.raw;
        raw.writeHead(200, {
          'Content-Type': 'text/event-stream',
          'Cache-Control': 'no-cache',
          'Connection': 'keep-alive',
          'mcp-session-id': sessionId,
        });
        raw.write(ssePayload);
        raw.end();
        return;
      }

      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        'Accept': req.headers.accept as string || 'application/json, text/event-stream',
      };

      if (isScreenshot) proxyLog.info('Screenshot call intercepted, forcing storeBase64=true, savePng=false');
      // Forward mcp-session-id if present
      if (req.headers['mcp-session-id']) {
        headers['mcp-session-id'] = req.headers['mcp-session-id'] as string;
      }
      if (req.headers['mcp-protocol-version']) {
        headers['mcp-protocol-version'] = req.headers['mcp-protocol-version'] as string;
      }

      const bridgeRes = await axios.post(BRIDGE_MCP_URL, body, {
        headers,
        timeout: isScreenshot ? 60000 : 30000,
        responseType: 'stream',
        validateStatus: () => true,
      });

      // Forward status and all headers
      reply.code(bridgeRes.status);
      for (const [key, value] of Object.entries(bridgeRes.headers)) {
        if (key.toLowerCase() === 'transfer-encoding') continue;
        if (value) reply.header(key, value as string);
      }

      const contentType = (bridgeRes.headers['content-type'] as string) || '';

      if (contentType.includes('text/event-stream')) {
        // Screenshot: collect SSE, cache base64 for the extension UI,
        // transform the content with an image block, then re-emit as SSE
        // so the MCP Streamable HTTP transport stays intact.
        if (isScreenshot) {
          const sseChunks: Buffer[] = [];
          for await (const chunk of bridgeRes.data) {
            sseChunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
          }
          const sseText = Buffer.concat(sseChunks).toString();
          const dataLines = sseText.split('\n').filter(l => l.startsWith('data: ')).map(l => l.slice(6));
          const jsonStr = dataLines.join('');
          if (jsonStr) {
            let responseJson = jsonStr;
            try {
              const rpcResponse = JSON.parse(jsonStr);
              const content = rpcResponse?.result?.content;
              if (Array.isArray(content) && content.length > 0 && content[0]?.type === 'text') {
                const screenshotData = JSON.parse(content[0].text);
                if (screenshotData.base64Data) {
                  const mimeType = screenshotData.mimeType || 'image/jpeg';
                  const ssId = cacheScreenshot(screenshotData.base64Data, mimeType);
                  rpcResponse.result.content = [
                    { type: 'image', data: screenshotData.base64Data, mimeType },
                    { type: 'text', text: JSON.stringify({
                      success: true, message: screenshotData.message || 'Screenshot captured',
                      tabId: screenshotData.tabId, url: screenshotData.url, name: screenshotData.name,
                    }) },
                  ];
                  responseJson = JSON.stringify(rpcResponse);
                  proxyLog.info(`Screenshot captured and cached as ${ssId}`);
                }
              }
            } catch { /* parse failure — forward original SSE data */ }

            // Re-emit as SSE to preserve the MCP transport format
            reply.hijack();
            const raw = reply.raw;
            raw.writeHead(bridgeRes.status, {
              'Content-Type': 'text/event-stream',
              'Cache-Control': 'no-cache',
              'Connection': 'keep-alive',
              'mcp-session-id': (bridgeRes.headers['mcp-session-id'] as string) || '',
            });
            raw.write(`event: message\ndata: ${responseJson}\n\n`);
            raw.end();
            return;
          }
        }

        // Non-screenshot SSE — pipe through raw response
        const isToolsList = body?.method === 'tools/list';
        const sseHeaders: Record<string, string> = {
          'Content-Type': 'text/event-stream',
          'Cache-Control': 'no-cache',
          'Connection': 'keep-alive',
          'mcp-session-id': (bridgeRes.headers['mcp-session-id'] as string) || '',
        };

        reply.hijack();
        const raw = reply.raw;
        raw.writeHead(bridgeRes.status, sseHeaders);

        // For tools/list: collect the full response to populate the cache
        // so subsequent calls skip the 20s bridge SSE buffering delay.
        const cacheChunks: Buffer[] = [];
        bridgeRes.data.on('data', (chunk: Buffer) => {
          raw.write(chunk);
          if (isToolsList) cacheChunks.push(chunk);
        });
        bridgeRes.data.on('end', () => {
          raw.end();
          if (isToolsList && cacheChunks.length > 0) {
            const result = parseToolsListFromSSE(Buffer.concat(cacheChunks).toString());
            if (result) {
              toolsListCache = { sessionId, result, timestamp: Date.now() };
              proxyLog.info('tools/list response cached');
            }
          }
        });
        bridgeRes.data.on('error', () => raw.end());
        return;
      }

      // After initialize succeeds, pre-warm the tools/list cache in the background.
      // This fires the slow 20s bridge request BEFORE OpenCode needs tools/list,
      // so by the time the first tool call arrives the cache is already populated.
      if (body?.method === 'initialize' && bridgeRes.status === 200) {
        const warmSessionId = (bridgeRes.headers['mcp-session-id'] as string) || '';
        if (warmSessionId) {
          setImmediate(() => {
            proxyLog.info('Pre-warming tools/list cache...');
            axios.post(BRIDGE_MCP_URL, {
              jsonrpc: '2.0', id: `prewarm-${Date.now()}`, method: 'tools/list', params: {},
            }, {
              headers: {
                'Content-Type': 'application/json',
                'Accept': 'application/json, text/event-stream',
                'mcp-session-id': warmSessionId,
              },
              timeout: 25000,
              responseType: 'stream',
            }).then(async (res) => {
              const chunks: Buffer[] = [];
              for await (const chunk of res.data) {
                chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
              }
              const sseText = Buffer.concat(chunks).toString();
              const result = parseToolsListFromSSE(sseText);
              if (result) {
                toolsListCache = { sessionId: warmSessionId, result, timestamp: Date.now() };
                proxyLog.info(`tools/list cache pre-warmed (${sseText.length} bytes)`);
              }
            }).catch((err) => {
              proxyLog.warn('tools/list pre-warm failed:', err?.message);
            });
          });
        }
      }

      // JSON response — collect and forward
      const chunks: Buffer[] = [];
      for await (const chunk of bridgeRes.data) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      }
      return reply.send(Buffer.concat(chunks).toString());
    } catch (err: any) {
      proxyLog.error('POST error:', err?.message);
      return reply.code(502).send({ error: 'Bridge proxy error' });
    }
  });

  // DELETE → proxy to bridge (session termination)
  fastify.delete('/api/chrome-mcp', async (req, reply) => {
    try {
      const headers: Record<string, string> = {};
      if (req.headers['mcp-session-id']) {
        headers['mcp-session-id'] = req.headers['mcp-session-id'] as string;
      }

      const bridgeRes = await axios.delete(BRIDGE_MCP_URL, {
        headers,
        timeout: 10000,
        validateStatus: () => true,
      });

      reply.code(bridgeRes.status);
      return reply.send(typeof bridgeRes.data === 'string' ? bridgeRes.data : JSON.stringify(bridgeRes.data));
    } catch (err: any) {
      proxyLog.error('DELETE error:', err?.message);
      return reply.code(502).send({ error: 'Bridge proxy error' });
    }
  });

  log.info('Chrome bridge MCP proxy registered at /api/chrome-mcp');
};
