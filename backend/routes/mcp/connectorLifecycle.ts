// routes/mcp/connectorLifecycle.ts
// MCP connect/disconnect route handlers.

import type { FastifyRequest, FastifyReply } from 'fastify';
import path from 'path';
import crypto from 'crypto';
import { fileURLToPath } from 'url';
import axios from 'axios';
import { getSession as smGetSession, getAnySessionWithClient } from '../../services/session/sessionManager.js';
import { markConnectorConnected, disconnectConnector, isConnectorConnected, saveConnectorAuthData, getConnectorAuthData } from '../../services/mcp/connectors.js';
import { getMCPAuthConfig, isCustomMCP, hasGoogleWorkspaceCredentials, getGoogleWorkspaceCredentialPaths, generateCustomOAuthUrl, hasGoogleByokCredentials, getGoogleCapabilities, isCloudCapableConnector } from '../../services/mcp/mcpAuth.js';
import { notifyConnectorsChanged } from '../../services/cloud/deviceSync.js';
import { isCloudDevice } from '../../config/deviceKind.js';
import { log, MCP_URL_PROBE_TIMEOUT_MS, LOCAL_MCP_TIMEOUT_MS, notifyAgentOfToolChange } from './shared.js';
import { errMsg } from '../../utils/logger.js';
import type { MCPParams } from '../../types/routes.js';
import { fetchOAuthMetadata, performDCR, generatePKCE, getOAuthCallbackUrl, pendingOAuthFlows } from './oauthFlows.js';
import { PROJECT_ROOT } from '../../config/env.js';
import { event } from '../../services/analytics/index.js';
import { getPublicBackendUrl } from '../../utils/publicBackendUrl.js';
import {
  buildChromeBrowserConnectedPrompt,
  connectChromeBrowserMcpForSession,
  isChromeBrowserMcp,
} from '../../services/mcp/chromeBrowserMcp.js';
import { disableBrowserSkillsForSession, enableBrowserSkillsForSession } from '../../services/mcp/browserSkillGate.js';
import { revokeUpstreamAuth } from '../../services/mcp/revokeUpstream.js';
import { applyMcpSchemaProxy } from '../../services/mcp/mcpSchemaProxy.js';
import { isBridgeAlive, waitForBridge } from '../../services/mcp/chromeBridge.js';
import { releaseBrowserControl } from '../../services/mcp/browserControlLock.js';
import { assertPublicHttpUrl } from '../../lib/ssrfGuard.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// POST /api/mcp/:id/connect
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

  // Custom connectors are per-user — a custom MCP def can linger in the shared
  // runtime map after its owner registered it, so only its owner may connect
  // it. Built-ins have no per-user owner and are exempt. Mirrors update/delete.
  if ((config as any).isCustom && !isCustomMCP(username, id)) {
    return reply.code(404).send({ error: `Unknown MCP: ${id}` });
  }

  // Machine-bound connectors (computer-use, Chrome) physically belong on the
  // desktop — refuse them on the cloud device even if a stale client offers them.
  if (isCloudDevice() && !isCloudCapableConnector(id)) {
    return reply.code(400).send({
      error: 'local_only',
      message: `${config.name} only works on your desktop, not the cloud device.`,
    });
  }

  // ── Auth Checks (no session required) ──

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

  if (config.authType === 'mcp_url') {
    if (mcpUrl) {
      try {
        const parsedUrl = new URL(mcpUrl);
        if (!['http:', 'https:'].includes(parsedUrl.protocol)) {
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

  if (config.authType === 'custom_oauth') {
    let needsAuth: boolean;
    if (config.type === 'local') {
      needsAuth = !await hasGoogleWorkspaceCredentials(userId);
    } else {
      // Either a connected flag or existing tokens means OAuth was already completed
      const connected = await isConnectorConnected(userId, id);
      const authData = await getConnectorAuthData(userId, id);
      const hasTokens = !!(authData?.credentials?.accessToken);
      needsAuth = !connected && !hasTokens;
    }

    if (needsAuth) {
      // Google Workspace is BYOK: refuse to start OAuth until the user has
      // saved their own Client ID + Secret. The frontend opens the Setup
      // Guide / BYOK modal on this error code.
      if (id === 'gmail' && !(await hasGoogleByokCredentials(userId))) {
        return reply.code(400).send({
          error: 'byok_required',
          message: 'Google Workspace needs your own OAuth Client ID and Client Secret. Open the Setup Guide, follow the steps, and paste your keys.',
        });
      }

      // Generate URL here (with correct userId) — /oauth/start runs in the
      // system browser which doesn't have the Electron app's auth context
      const callbackUrl = `${getPublicBackendUrl()}/api/mcp/oauth/callback`;
      const providerUrl = await generateCustomOAuthUrl(id, callbackUrl, userId);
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

  // opencode_oauth (e.g. Notion, Canva) — tokens stored in our DB, not the SDK
  if (config.authType === 'opencode_oauth') {
    const authData = await getConnectorAuthData(userId, id);
    const hasTokens = !!(authData?.credentials?.accessToken);
    log.debug(`${id} opencode_oauth check: hasTokens=${hasTokens}`);

    if (!hasTokens) {
      // Same as custom_oauth above — initiate here to get the Electron userId
      try {
        const metadata = await fetchOAuthMetadata(config.url!);
        const redirectUri = getOAuthCallbackUrl(id);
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
          // Force the account chooser so a reconnect can pick a different
          // account instead of silently reusing the logged-in session.
          prompt: 'select_account',
        });
        const providerAuthUrl = `${metadata.authorization_endpoint}?${params.toString()}`;
        log.debug(`${id} opencode_oauth: redirecting to authorization endpoint`);

        return reply.code(400).send({
          error: 'auth_required',
          authUrl: providerAuthUrl,
          message: `OAuth authentication required for ${config.name}. Redirect the user to the authUrl.`,
        });
      } catch (err: unknown) {
        const msg = errMsg(err);
        log.error(`${id} OAuth initiation failed: ${msg}`);
        return reply.code(500).send({
          error: `Failed to initiate OAuth for ${config.name}: ${msg}`,
        });
      }
    }
  }

  // ── Session resolution (needed for MCP transport connection) ──

  const resolvedSession = (sessionId ? smGetSession(sessionId) : null)
    || getAnySessionWithClient();
  const client = resolvedSession?.client;

  if (isChromeBrowserMcp(id) && !(await isBridgeAlive())) {
    const ready = await waitForBridge(5000, 500);
    if (!ready) {
      return reply.code(400).send({
        error: 'browser_extension_required',
        message: config.setupInstructions || 'Install and open the Chrome extension before connecting Chrome.',
      });
    }
  }

  // No session yet — mark as connected in DB so it auto-connects when a session starts.
  if (isChromeBrowserMcp(id)) {
    await markConnectorConnected(userId, id);
    log.info(`${id}: extension bridge detected, marked connected (browser tools attach when selected in chat)`);
    return { success: true, mcpId: id, connected: {}, pending: true };
  }

  if (!client || !resolvedSession) {
    await markConnectorConnected(userId, id);
    notifyConnectorsChanged(username);
    log.info(`${id}: auth complete, marked connected (will auto-connect when session starts)`);
    return { success: true, mcpId: id, connected: {}, pending: true };
  }
  const activeSession = resolvedSession;

  try {
    const alreadyConnected = await isConnectorConnected(userId, id);

    // Fast path: if this MCP is already in the active set, skip all expensive operations
    if (activeSession.activeMcpIds.has(id) && alreadyConnected) {
      log.debug(`${id} is already in the active set, skipping re-connect`);
      return { success: true, mcpId: id, connected: {} };
    }

    if (isChromeBrowserMcp(id)) {
      const chromeTools = await connectChromeBrowserMcpForSession(activeSession, 'desktop');
      enableBrowserSkillsForSession(activeSession.spawnSessionId);
      await markConnectorConnected(userId, id);

      event.record('mcp.connected', { mcp_id: id, mcp_name: config.name }, {
        user_id: userId,
        session_id: activeSession.sessionId,
      });

      if (activeSession.client && activeSession.opencodeSession?.id) {
        await activeSession.client.session.prompt({
          path: { id: activeSession.opencodeSession.id },
          body: {
            noReply: true,
            parts: [{ type: 'text', text: buildChromeBrowserConnectedPrompt(chromeTools) }],
          },
        }).catch((err) => {
        log.warn(`Failed to notify agent of Chrome connect:`, (err as Error)?.message);
        });
      }

      log.info(`Connected: ${id} (active MCP)`);
      return { success: true, mcpId: id, connected: { tools: chromeTools.length } };
    }

    // First-time: probe URL before registering to catch stale/invalid endpoints early
    if (!alreadyConnected) {
      if (config.authType === 'mcp_url') {
        const authData = await getConnectorAuthData(userId, id);
        const probeUrl = authData?.credentials?.mcpUrl as string | undefined;
        if (probeUrl) {
          try {
            // SSRF guard: reject non-public targets before the request, and don't
            // follow redirects (an allowed host could 3xx into internal space).
            await assertPublicHttpUrl(probeUrl);
            const probe = await axios.get(probeUrl, {
              timeout: MCP_URL_PROBE_TIMEOUT_MS,
              headers: { Accept: 'text/event-stream, application/json' },
              validateStatus: () => true,
              maxRedirects: 0,
            });
            const contentType = (probe.headers['content-type'] as string) || '';
            log.debug(`URL probe for ${id}: status=${probe.status}, content-type=${contentType}`);

            if (contentType.includes('text/html')) {
              return reply.code(400).send({
                error: 'invalid_mcp_url',
                message: 'This URL is not a valid MCP server - it returned a web page. Please paste the correct MCP URL from the plugin.',
              });
            }
          } catch (probeErr: any) {
            log.warn(`URL probe failed for ${id}:`, probeErr?.message);
            const errorMessage = probeErr?.name === 'AbortError'
              ? 'The MCP server did not respond in time. The URL may be incorrect or the server may be down.'
              : 'Could not reach the MCP server. The URL may be invalid or the server may be down.';
            return reply.code(400).send({
              error: 'invalid_mcp_url',
              message: errorMessage,
            });
          }
        }
      }
    }

    // MCPs aren't pre-registered at startup — added on-demand here, before connect()
    if (!activeSession.connectedMcpIds.has(id)) {
      let enableConfig: any;

      if (id === 'gmail') {
        const paths = await getGoogleWorkspaceCredentialPaths(userId);
        const capabilities = await getGoogleCapabilities(userId);
        enableConfig = {
          type: 'local',
          // Use the same dist/start.cjs loader the mcpAuth config declares; npx
          // tsx doesn't work in packaged Electron installs (no node_modules tree).
          command: config.command || [process.execPath, path.resolve(PROJECT_ROOT, 'google-workspace', 'dist', 'start.cjs')],
          enabled: true,
          environment: {
            ...(config.env || {}),
            GOOGLE_WORKSPACE_OAUTH_PATH: paths.oauthKeysPath,
            GOOGLE_WORKSPACE_CREDENTIALS_PATH: paths.credentialsPath,
            // Tool gating: the spawned MCP filters its ListTools response by
            // this map so the agent only sees tools whose API + scope are
            // confirmed working. Missing env = fall open.
            ...(capabilities ? { GOOGLE_WORKSPACE_CAPABILITIES: JSON.stringify(capabilities) } : {}),
          },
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
        const isLocal = config.type === 'local';
        enableConfig = {
          enabled: true,
          ...(isLocal
            ? {
                type: 'local',
                command: config.command,
                timeout: LOCAL_MCP_TIMEOUT_MS,
                ...(config.env ? { environment: config.env } : {}),
              }
            : { type: 'remote', url: config.url }),
        };

        if (config.authType === 'custom_oauth' && !isLocal) {
          // SDK OAuth is CLI-only — inject our stored token as a Bearer header instead
          enableConfig.oauth = false;
          const authData = await getConnectorAuthData(userId, id);
          const accessToken = authData?.credentials?.accessToken as string | undefined;
          if (accessToken) {
            enableConfig.headers = { Authorization: `Bearer ${accessToken}` };
            log.debug(`${id}: injecting stored Bearer token for custom_oauth`);
          } else {
            log.warn(`${id}: no stored access token found - connection may fail`);
          }
        } else if (config.authType === 'opencode_oauth') {
          // Same as custom_oauth — our DB tokens, injected as Bearer header
          enableConfig.oauth = false;
          const authData = await getConnectorAuthData(userId, id);
          const accessToken = authData?.credentials?.accessToken as string | undefined;
          if (accessToken) {
            enableConfig.headers = { Authorization: `Bearer ${accessToken}` };
            log.debug(`${id}: injecting stored Bearer token for opencode_oauth`);
          } else {
            log.warn(`${id}: no stored access token found - connection may fail`);
          }
        } else if (!isLocal) {
          // `oauth` is only valid on REMOTE mcp configs — opencode 400-rejects a
          // local add that carries it (and then connect fails "config not
          // found"). Local stdio servers (computer-use, gmail) take none of the
          // auth fields; their secrets go through `environment` instead.
          enableConfig.oauth = false;
        }
      }

      applyMcpSchemaProxy(id, enableConfig);
      await client.mcp.add({
        body: { name: id, config: enableConfig },
      });
      log.info(`Registered ${id} with enabled:true`);
    }

    log.info(`Connecting ${id}...`);
    const result = await client.mcp.connect({
      path: { name: id },
    });

    activeSession.activeMcpIds.add(id);
    activeSession.connectedMcpIds.add(id);
    await markConnectorConnected(userId, id);
    notifyConnectorsChanged(username);

    log.info(`Connected: ${id} (active MCP)`);
    log.debug(`Connect result:`, JSON.stringify(result.data));

    event.record('mcp.connected', { mcp_id: id, mcp_name: config.name }, {
      user_id: userId,
      session_id: activeSession.sessionId,
    });

    await notifyAgentOfToolChange(activeSession, id, config.name, 'connected');

    return { success: true, mcpId: id, connected: result.data };
  } catch (err: unknown) {
    const msg = errMsg(err);
    log.error(`Connect error for ${id}: ${msg}`);
    event.record('mcp.connect_failed', { mcp_id: id, error: msg }, {
      level: 'warn',
      user_id: userId,
    });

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

    // mcp_url connectors (e.g. Framer) may have expired or invalid URLs — prompt for a fresh one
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

// POST /api/mcp/:id/disconnect
export const disconnectMCPRoute = async (
  req: FastifyRequest<{ Params: MCPParams; Body?: { sessionId?: string; sessionOnly?: boolean } }>,
  reply: FastifyReply
) => {
  const { id } = req.params;
  const { sessionId, sessionOnly } = (req.body as any) || {};
  const userId = (req as any).authUser?.id;
  const username = (req as any).authUser?.slug;
  if (!userId) return reply.code(401).send({ error: 'Authentication required' });

  // Fallback chain: caller's session → global active → any session with a client
  const resolvedSession = (sessionId ? smGetSession(sessionId) : null)
    || getAnySessionWithClient();
  const client = resolvedSession?.client;

  try {
    if (client && resolvedSession) {
      await client.mcp.disconnect({ path: { name: id } });

      resolvedSession.activeMcpIds.delete(id);
      resolvedSession.connectedMcpIds.delete(id);
      if (isChromeBrowserMcp(id)) {
        disableBrowserSkillsForSession(resolvedSession.spawnSessionId);
        releaseBrowserControl('desktop', resolvedSession.sessionId);
      }

      const mcpConfig = getMCPAuthConfig(id);
      await notifyAgentOfToolChange(resolvedSession, id, mcpConfig?.name || id, 'disconnected');
    }

    // Persist to DB even without a session — ensures reconnect on next session start.
    // Revoke the provider-side grant first (best-effort) so a reconnect starts
    // fresh instead of silently re-binding the previous account, then drop the
    // local row (clears tokens + any BYOK keys).
    if (!sessionOnly) {
      await revokeUpstreamAuth(userId, id);
      await disconnectConnector(userId, id);
      // Propagate the disconnect to the paired cloud device (drops its copy).
      notifyConnectorsChanged(username);
    }

    log.info(`Disconnected: ${id}`);
    event.record('mcp.disconnected', { mcp_id: id }, {
      user_id: userId,
      session_id: resolvedSession?.sessionId || null,
    });
    return { success: true, mcpId: id, disconnected: {} };
  } catch (err: unknown) {
    log.error(`Disconnect error for ${id}: ${errMsg(err)}`);
    return reply.code(500).send({ error: `Failed to disconnect MCP: ${id}` });
  }
};
