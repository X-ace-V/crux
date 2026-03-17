// routes/mcp.ts

import type { FastifyRequest, FastifyReply } from 'fastify';
import path from 'path';
import { fileURLToPath } from 'url';
import { globalState } from '../../state.js';
import { getConnectedMCPList, getAllMCPList } from '../../services/mcp/mcp.js';
import { markConnectorConnected, disconnectConnector, isConnectorConnected, saveConnectorAuthData, getConnectorAuthData } from '../../services/mcp/connectors.js';
import { getMCPAuthConfig, requiresAuth, MCP_AUTH_CONFIGS, isCustomMCP, addCustomMCP, getCustomMCPs, updateCustomMCP, removeCustomMCP, generateCustomOAuthUrl, exchangeCodeForToken, hasGoogleWorkspaceCredentials, getGoogleWorkspaceCredentialPaths, saveGoogleCredentials } from '../../services/mcp/mcpAuth.js';

import { CHROME_BRIDGE_PORT, CHROME_EXTENSION_RELEASES_URL } from '../../config.js';
import { startChromeBridge, stopChromeBridge, checkBridgeHealth, killBridgeProcess, waitForBridge } from '../../services/mcp/chromeBridge.js';
import { getSession as smGetSession, getActiveSession } from '../../services/session/sessionManager.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

/**
 * Get the client from the active session (or null)
 */
const getActiveClient = () => {
  const active = getActiveSession();
  return active?.client ?? null;
};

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
    return reply.code(400).send({ error: 'OpenCode client not initialized' });
  }

  try {
    const status = await client.mcp.status();
    return { status: status.data };
  } catch (err) {
    console.error('[MCP] Status error:', err);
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
  req: FastifyRequest<{ Params: MCPParams; Body?: { apiKey?: string; mcpUrl?: string } }>,
  reply: FastifyReply
) => {
  const { id } = req.params;
  const { apiKey, mcpUrl } = (req.body as any) || {};
  const userId = (req as any).authUser?.id;
  const username = (req as any).authUser?.slug;
  if (!userId) return reply.code(401).send({ error: 'Authentication required' });

  const activeSession = getActiveSession();
  const client = activeSession?.client;
  if (!client) {
    return reply.code(400).send({ error: 'OpenCode client not initialized' });
  }

  const config = getMCPAuthConfig(id);
  if (!config) {
    return reply.code(404).send({ error: `Unknown MCP: ${id}` });
  }

  // API key MCPs: store key if provided, or check if one exists
  if (config.authType === 'api_key') {
    if (apiKey) {
      await saveConnectorAuthData(userId, id, { credentials: { apiKey } });
      console.log(`[MCP] Saved API key for ${id}`);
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
      // Validate URL format only — actual connectivity is tested when connecting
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
      console.log(`[MCP] Saved MCP URL for ${id}`);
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

  // Local MCPs with custom_oauth need credentials on disk before spawning
  if (config.type === 'local' && config.authType === 'custom_oauth' && !await hasGoogleWorkspaceCredentials(userId)) {
    return reply.code(400).send({
      error: 'auth_required',
      authUrl: `/api/mcp/${id}/oauth/start`,
      message: 'OAuth authentication required. Redirect the user to the authUrl.',
    });
  }

  try {
    const alreadyConnected = await isConnectorConnected(userId, id);

    // Fast path: if this MCP is already the active one, skip all expensive operations
    if (activeSession.activeMcpId === id && alreadyConnected) {
      console.log(`[MCP] ${id} is already the active MCP, skipping re-connect`);
      return { success: true, mcpId: id, connected: {} };
    }

    // Disconnect the previous active MCP before connecting a different one
    if (activeSession.activeMcpId && activeSession.activeMcpId !== id) {
      try {
        await client.mcp.disconnect({ path: { name: activeSession.activeMcpId } });
        console.log(`[MCP] Disconnected previous active: ${activeSession.activeMcpId}`);
      } catch {
        // Ignore — may not be connected
      }
      activeSession.activeMcpId = null;
    }

    if (requiresAuth(id) && !alreadyConnected && config.type !== 'local') {
      console.log(`[MCP] ${id} requires auth and not connected, calling mcp.auth.authenticate()...`);
      try {
        const authResult = await client.mcp.auth.authenticate({
          path: { name: id },
        });
        console.log(`[MCP] ${id} auth result:`, authResult.data);
      } catch (authErr: any) {
        console.error(`[MCP] ${id} auth error:`, authErr?.message || authErr);
      }
    } else if (alreadyConnected) {
      console.log(`[MCP] ${id} already authenticated, skipping auth`);
    }

    // Only register/re-register MCPs if they haven't been connected before
    if (!alreadyConnected) {
      // For Gmail, dynamically re-register with env vars
      if (id === 'gmail') {
        const paths = await getGoogleWorkspaceCredentialPaths(userId);
        try {
          await client.mcp.add({
            body: {
              name: 'gmail',
              config: {
                type: 'local',
                command: ['npx', 'tsx', path.resolve(__dirname, '..', '..', 'google-workspace', 'index.ts')],
                enabled: false,
                environment: {
                  GOOGLE_WORKSPACE_OAUTH_PATH: paths.oauthKeysPath,
                  GOOGLE_WORKSPACE_CREDENTIALS_PATH: paths.credentialsPath,
                },
              },
            },
          });
          console.log(`[MCP] Registered Gmail MCP with credential paths`);
        } catch (err) {
          console.warn(`[MCP] Gmail MCP re-register (may already exist):`, err);
        }
      }

      // For Stitch, dynamically register with API key header
      if (id === 'stitch') {
        const authData = await getConnectorAuthData(userId, 'stitch');
        const stitchApiKey = authData?.credentials?.apiKey as string | undefined;
        if (stitchApiKey) {
          try {
            await client.mcp.add({
              body: {
                name: 'stitch',
                config: {
                  type: 'remote',
                  url: 'https://stitch.googleapis.com/mcp',
                  enabled: false,
                  headers: { 'X-Goog-Api-Key': stitchApiKey },
                  oauth: false,
                },
              },
            });
            console.log(`[MCP] Registered Stitch MCP with API key header`);
          } catch (err) {
            console.warn(`[MCP] Stitch MCP re-register (may already exist):`, err);
          }
        }
      }

      // For Framer, dynamically register with user-provided MCP URL
      if (id === 'framer') {
        const authData = await getConnectorAuthData(userId, 'framer');
        const framerUrl = authData?.credentials?.mcpUrl as string | undefined;
        if (framerUrl) {
          try {
            await client.mcp.add({
              body: {
                name: 'framer',
                config: {
                  type: 'remote',
                  url: framerUrl,
                  enabled: false,
                  oauth: false,
                },
              },
            });
            console.log(`[MCP] Registered Framer MCP with URL: ${framerUrl.substring(0, 50)}...`);
          } catch (err) {
            console.warn(`[MCP] Framer MCP re-register (may already exist):`, err);
          }
        }
      }

      // For mcp_url MCPs, probe the endpoint before connecting to catch invalid URLs
      if (config.authType === 'mcp_url') {
        const authData = await getConnectorAuthData(userId, id);
        const probeUrl = authData?.credentials?.mcpUrl as string | undefined;
        if (probeUrl) {
          try {
            const controller = new AbortController();
            const timeout = setTimeout(() => controller.abort(), 8000);
            const probe = await fetch(probeUrl, {
              signal: controller.signal,
              headers: { Accept: 'text/event-stream, application/json' },
            });
            clearTimeout(timeout);
            const contentType = probe.headers.get('content-type') || '';
            controller.abort(); // We only needed the headers, not the body
            console.log(`[MCP] URL probe for ${id}: status=${probe.status}, content-type=${contentType}`);

            if (contentType.includes('text/html')) {
              return reply.code(400).send({
                error: 'invalid_mcp_url',
                message: 'This URL is not a valid MCP server — it returned a web page. Please paste the correct MCP URL from the plugin.',
              });
            }
          } catch (probeErr: any) {
            console.warn(`[MCP] URL probe failed for ${id}:`, probeErr?.message);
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
        // The bridge's MCP Server singleton only supports ONE transport at a time.
        // There's no API to reset it — killing the process is the only way.
        // Chrome will respawn it via native messaging when the extension reconnects.
        await killBridgeProcess();
        console.log(`[MCP] Waiting for bridge to respawn...`);
        const bridgeBack = await waitForBridge(15000);
        if (!bridgeBack) {
          return reply.code(500).send({
            error: 'Chrome bridge did not restart. Make sure the Chrome extension is active.',
          });
        }
        console.log(`[MCP] Bridge respawned successfully`);

        await client.mcp.add({
          body: {
            name: 'chrome-browser',
            config: {
              type: 'remote',
              url: `http://127.0.0.1:3000/api/chrome-mcp`,
              enabled: false,
              oauth: false,
              timeout: 30000,
            },
          },
        });
        console.log(`[MCP] Registered chrome-browser MCP via proxy (timeout: 30s)`);
      } catch (err: any) {
        console.error(`[MCP] Chrome bridge error:`, err?.message || err);
        return reply.code(500).send({
          error: `Failed to start Chrome bridge: ${err?.message || 'Unknown error'}`,
        });
      }
    }

    // Connect the MCP
    console.log(`[MCP] Connecting ${id}...`);
    const result = await client.mcp.connect({
      path: { name: id },
    });

    // Track as active and mark connected
    activeSession.activeMcpId = id;
    activeSession.connectedMcpIds.add(id);
    await markConnectorConnected(userId, id);

    console.log(`[MCP] Connected: ${id} (active MCP), result:`, JSON.stringify(result.data));

    return { success: true, mcpId: id, connected: result.data };
  } catch (err: any) {
    console.error(`[MCP] Connect error for ${id}:`, err?.message || err);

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
  req: FastifyRequest<{ Params: MCPParams }>,
  reply: FastifyReply
) => {
  const { id } = req.params;
  const userId = (req as any).authUser?.id;
  const username = (req as any).authUser?.slug;
  if (!userId) return reply.code(401).send({ error: 'Authentication required' });

  const activeSession = getActiveSession();
  const client = activeSession?.client;
  if (!client) {
    return reply.code(400).send({ error: 'OpenCode client not initialized' });
  }

  try {
    const result = await client.mcp.disconnect({
      path: { name: id },
    });

    if (activeSession.activeMcpId === id) {
      activeSession.activeMcpId = null;
    }
    activeSession.connectedMcpIds.delete(id);

    if (id === 'chrome-browser') {
      try { await stopChromeBridge(); } catch {}
    }

    await disconnectConnector(userId, id);

    console.log(`[MCP] Disconnected: ${id}`);
    return { success: true, mcpId: id, disconnected: result.data };
  } catch (err) {
    console.error(`[MCP] Disconnect error for ${id}:`, err);
    return reply.code(500).send({ error: `Failed to disconnect MCP: ${id}` });
  }
};

// ============================================
// Unified MCP OAuth Routes (custom_oauth flow)
// ============================================

/**
 * GET /api/mcp/:id/oauth/start
 */
export const mcpOAuthStartRoute = async (
  req: FastifyRequest<{ Params: MCPParams }>,
  reply: FastifyReply,
) => {
  const { id } = req.params;
  const userId = (req as any).authUser?.id;
  const username = (req as any).authUser?.slug;
  if (!userId) return reply.code(401).send({ error: 'Authentication required' });
  const config = getMCPAuthConfig(id);

  if (!config || config.authType !== 'custom_oauth') {
    return reply.code(404).send({ error: `MCP ${id} does not use custom OAuth` });
  }

  const callbackUrl = `${process.env.BACKEND_URL || 'http://localhost:3000'}/api/mcp/oauth/callback`;
  const url = generateCustomOAuthUrl(id, callbackUrl);

  if (!url) {
    return reply.code(500).send({ error: 'Failed to generate OAuth URL' });
  }

  return reply.redirect(url);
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
    console.error('[MCP OAuth] Auth error:', error);
    return reply.type('text/html').send(`
      <html><body>
        <h2>Authentication failed</h2>
        <p>${error}</p>
        <script>setTimeout(() => window.close(), 3000);</script>
      </body></html>
    `);
  }

  if (!code || !stateParam) {
    return reply.code(400).send({ error: 'Missing authorization code or state' });
  }

  let mcpId: string;
  try {
    const decoded = JSON.parse(Buffer.from(stateParam, 'base64').toString('utf-8'));
    mcpId = decoded.mcp;
  } catch {
    return reply.code(400).send({ error: 'Invalid state parameter' });
  }

  // Extract userId from auth cookie (the callback is opened in the user's browser)
  const userId = (req as any).authUser?.id;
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
    }

    await markConnectorConnected(userId, mcpId);
    console.log(`[MCP OAuth] ${mcpId} connected successfully`);

    return reply.type('text/html').send(`
      <html><body>
        <h2>${config.name} connected successfully!</h2>
        <p>You can close this window.</p>
        <script>setTimeout(() => window.close(), 1500);</script>
      </body></html>
    `);
  } catch (err) {
    console.error(`[MCP OAuth] Token exchange failed for ${mcpId}:`, (err as Error)?.message || 'Unknown error');
    return reply.type('text/html').send(`
      <html><body>
        <h2>Authentication failed</h2>
        <p>Could not exchange authorization code for tokens.</p>
        <script>setTimeout(() => window.close(), 3000);</script>
      </body></html>
    `);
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

// Helper to sanitize custom MCP responses (Phase 6)
const sanitizeCustomMCP = (mcp: any) => {
  const { clientSecret, ...rest } = mcp;
  return { ...rest, hasClientSecret: !!clientSecret };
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

    // Register dynamically with OpenCode on the active session
    const client = getActiveClient();
    if (client) {
      try {
        if (command) {
          // Local MCP (stdio transport)
          await client.mcp.add({
            body: {
              name: id,
              config: {
                type: 'local',
                command: [command, ...(args || [])],
                enabled: false,
                environment: env || undefined,
              },
            },
          });
        } else {
          // Remote MCP (SSE/streamable-HTTP transport)
          await client.mcp.add({
            body: {
              name: id,
              config: {
                type: 'remote',
                url: url!,
                enabled: false,
                oauth: clientId && clientSecret ? { clientId, clientSecret } : false,
              },
            },
          });
        }
        console.log(`[MCP] Dynamically registered custom MCP: ${id} (${command ? 'local' : 'remote'})`);
      } catch (err) {
        console.warn(`[MCP] Failed to dynamically register ${id}:`, err);
      }
    }

    return { success: true, mcp: sanitizeCustomMCP(config) };
  } catch (err) {
    console.error('[MCP] Add custom MCP error:', err);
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

  console.log(`[MCP] Deleted custom MCP: ${id}`);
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
    console.error('[MCP] Remotion compile error:', err?.message || err);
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

  try {
    const headers: Record<string, string> = {};

    // For Google/Stitch image URLs, attach the API key
    if (url.includes('googleapis.com') || url.includes('googleusercontent.com')) {
      const authData = await getConnectorAuthData(userId, 'stitch');
      const apiKey = authData?.credentials?.apiKey as string | undefined;
      if (apiKey) {
        headers['X-Goog-Api-Key'] = apiKey;
      }
    }

    const response = await fetch(url, { headers });

    if (!response.ok) {
      return reply.code(response.status).send({ error: `Upstream returned ${response.status}` });
    }

    const contentType = response.headers.get('content-type') || 'image/png';
    reply.header('Content-Type', contentType);
    reply.header('Cache-Control', 'public, max-age=3600');

    // Stream the response body to the client
    if (response.body) {
      return reply.send(response.body);
    }

    // Fallback: buffer the response
    const buffer = Buffer.from(await response.arrayBuffer());
    return reply.send(buffer);
  } catch (err: any) {
    console.error('[MCP] Image proxy error:', err?.message || err);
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
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        'Accept': req.headers.accept as string || 'application/json, text/event-stream',
      };
      // Forward mcp-session-id if present
      if (req.headers['mcp-session-id']) {
        headers['mcp-session-id'] = req.headers['mcp-session-id'] as string;
      }
      if (req.headers['mcp-protocol-version']) {
        headers['mcp-protocol-version'] = req.headers['mcp-protocol-version'] as string;
      }

      const bridgeRes = await fetch(BRIDGE_MCP_URL, {
        method: 'POST',
        headers,
        body: JSON.stringify(req.body),
        signal: AbortSignal.timeout(30000),
      });

      // Forward status and all headers
      reply.code(bridgeRes.status);
      for (const [key, value] of bridgeRes.headers.entries()) {
        // Skip transfer-encoding as Fastify handles it
        if (key.toLowerCase() === 'transfer-encoding') continue;
        reply.header(key, value);
      }

      const contentType = bridgeRes.headers.get('content-type') || '';

      if (contentType.includes('text/event-stream') && bridgeRes.body) {
        // SSE stream — pipe through raw response
        reply.hijack();
        const raw = reply.raw;
        raw.writeHead(bridgeRes.status, {
          'Content-Type': 'text/event-stream',
          'Cache-Control': 'no-cache',
          'Connection': 'keep-alive',
          'mcp-session-id': bridgeRes.headers.get('mcp-session-id') || '',
        });

        const reader = bridgeRes.body.getReader();
        const pump = async () => {
          try {
            while (true) {
              const { done, value } = await reader.read();
              if (done) { raw.end(); break; }
              raw.write(value);
            }
          } catch {
            raw.end();
          }
        };
        pump();
        return;
      }

      // JSON response
      const text = await bridgeRes.text();
      return reply.send(text);
    } catch (err: any) {
      console.error('[ChromeMcpProxy] POST error:', err?.message);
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

      const bridgeRes = await fetch(BRIDGE_MCP_URL, {
        method: 'DELETE',
        headers,
        signal: AbortSignal.timeout(10000),
      });

      reply.code(bridgeRes.status);
      const text = await bridgeRes.text();
      return reply.send(text);
    } catch (err: any) {
      console.error('[ChromeMcpProxy] DELETE error:', err?.message);
      return reply.code(502).send({ error: 'Bridge proxy error' });
    }
  });

  console.log('[MCP] Chrome bridge MCP proxy registered at /api/chrome-mcp');
};
