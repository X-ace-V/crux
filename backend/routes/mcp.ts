// routes/mcp.ts

import type { FastifyRequest, FastifyReply } from 'fastify';
import path from 'path';
import { fileURLToPath } from 'url';
import { globalState } from '../state.js';
import { getConnectedMCPList, getAllMCPList } from '../services/mcp.js';
import { markConnectorConnected, disconnectConnector, isConnectorConnected, saveConnectorAuthData, getConnectorAuthData } from '../services/connectors.js';
import { getMCPAuthConfig, requiresAuth, MCP_AUTH_CONFIGS, isCustomMCP, addCustomMCP, getCustomMCPs, updateCustomMCP, removeCustomMCP, generateCustomOAuthUrl, exchangeCodeForToken, hasGoogleWorkspaceCredentials, getGoogleWorkspaceCredentialPaths, saveGoogleCredentials } from '../services/mcpAuth.js';
import { CDP_PORT, BROWSER_USE_SERVER } from '../config.js';
import { launchBrowserWithCDP, closeBrowser } from '../services/browserLauncher.js';
import { getSession as smGetSession, getActiveSession } from '../services/sessionManager.js';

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
  const mcps = getConnectedMCPList();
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
  const mcps = getAllMCPList();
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
  req: FastifyRequest<{ Params: MCPParams; Body?: { apiKey?: string } }>,
  reply: FastifyReply
) => {
  const { id } = req.params;
  const { apiKey } = (req.body as any) || {};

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
      saveConnectorAuthData(id, { credentials: { apiKey } });
      console.log(`[MCP] Saved API key for ${id}`);
    } else {
      const existing = getConnectorAuthData(id);
      if (!existing?.credentials?.apiKey) {
        return reply.code(400).send({
          error: 'api_key_required',
          message: `API key required for ${config.name}. Provide it in the request body.`,
        });
      }
    }
  }

  // Local MCPs with custom_oauth need credentials on disk before spawning
  if (config.type === 'local' && config.authType === 'custom_oauth' && !hasGoogleWorkspaceCredentials()) {
    return reply.code(400).send({
      error: 'auth_required',
      authUrl: `/api/mcp/${id}/oauth/start`,
      message: 'OAuth authentication required. Redirect the user to the authUrl.',
    });
  }

  try {
    // Disconnect only the previously active MCP (if any and different from requested)
    if (activeSession.activeMcpId && activeSession.activeMcpId !== id) {
      try {
        await client.mcp.disconnect({ path: { name: activeSession.activeMcpId } });
        console.log(`[MCP] Disconnected previous active: ${activeSession.activeMcpId}`);
      } catch {
        // Ignore — may not be connected
      }
      activeSession.activeMcpId = null;
    }

    const alreadyConnected = isConnectorConnected(id);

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

    // For browser-use, launch Chrome with CDP before connecting MCP
    if (id === 'browseruse') {
      try {
        console.log(`[MCP] Launching browser with CDP on port ${CDP_PORT}...`);
        const browserProc = await launchBrowserWithCDP(CDP_PORT);
        if (browserProc) activeSession.browserProcess = browserProc;

        await client.mcp.add({
          body: {
            name: 'browseruse',
            config: {
              type: 'local',
              command: ['python', BROWSER_USE_SERVER],
              enabled: false,
              environment: {
                BROWSER_CDP_URL: `http://localhost:${CDP_PORT}`,
              },
            },
          },
        });
        console.log(`[MCP] Registered browseruse MCP with CDP URL`);
      } catch (err: any) {
        console.error(`[MCP] Browser launch error:`, err?.message || err);
        return reply.code(500).send({
          error: `Failed to launch browser: ${err?.message || 'Unknown error'}`,
        });
      }
    }

    // For Gmail, dynamically re-register with env vars
    if (id === 'gmail') {
      const paths = getGoogleWorkspaceCredentialPaths();
      try {
        await client.mcp.add({
          body: {
            name: 'gmail',
            config: {
              type: 'local',
              command: ['npx', 'tsx', path.resolve(__dirname, '..', 'google-workspace', 'index.ts')],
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
      const authData = getConnectorAuthData('stitch');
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

    // Connect the MCP
    console.log(`[MCP] Connecting ${id}...`);
    const result = await client.mcp.connect({
      path: { name: id },
    });

    // Track as active and mark connected
    activeSession.activeMcpId = id;
    markConnectorConnected(id);

    console.log(`[MCP] Connected: ${id} (active MCP)`);
    return { success: true, mcpId: id, connected: result.data };
  } catch (err: any) {
    console.error(`[MCP] Connect error for ${id}:`, err?.message || err);

    if (isCustomMCP(id)) {
      const authConfig = getMCPAuthConfig(id);
      if (!authConfig?.clientId || !authConfig?.clientSecret) {
        return reply.code(400).send({
          error: 'auth_required',
          message: 'This MCP server requires OAuth credentials. Edit the connector to add Client ID and Secret.',
          mcpId: id,
        });
      }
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

    if (id === 'browseruse' && activeSession.browserProcess) {
      activeSession.browserProcess = null;
    }

    disconnectConnector(id);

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
      saveGoogleCredentials({
        access_token: tokens.accessToken,
        refresh_token: tokens.refreshToken || '',
        scope: tokens.scope || '',
        token_type: tokens.tokenType || 'Bearer',
        expiry_date: tokens.expiresIn ? Date.now() + tokens.expiresIn * 1000 : Date.now() + 3600 * 1000,
      });
    }

    markConnectorConnected(mcpId);
    console.log(`[MCP OAuth] ${mcpId} connected successfully`);

    return reply.type('text/html').send(`
      <html><body>
        <h2>${config.name} connected successfully!</h2>
        <p>You can close this window.</p>
        <script>setTimeout(() => window.close(), 1500);</script>
      </body></html>
    `);
  } catch (err) {
    console.error(`[MCP OAuth] Token exchange failed for ${mcpId}:`, err);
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
  url: string;
  clientId?: string;
  clientSecret?: string;
}

interface UpdateCustomMCPBody {
  name?: string;
  url?: string;
  clientId?: string;
  clientSecret?: string;
}

export const addCustomMCPRoute = async (
  req: FastifyRequest<{ Body: AddCustomMCPBody }>,
  reply: FastifyReply
) => {
  const { name, url, clientId, clientSecret } = req.body || {};

  if (!name || !url) {
    return reply.code(400).send({ error: 'name and url are required' });
  }

  const id = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  if (MCP_AUTH_CONFIGS[id]) {
    return reply.code(409).send({ error: `An MCP with id "${id}" already exists` });
  }

  try {
    const config = addCustomMCP({ name, url, clientId, clientSecret });
    markConnectorConnected(id);

    // Register dynamically with OpenCode on the active session
    const client = getActiveClient();
    if (client) {
      try {
        await client.mcp.add({
          body: {
            name: id,
            config: {
              type: 'remote',
              url,
              enabled: false,
              oauth: clientId && clientSecret ? { clientId, clientSecret } : false,
            },
          },
        });
        console.log(`[MCP] Dynamically registered custom MCP: ${id}`);
      } catch (err) {
        console.warn(`[MCP] Failed to dynamically register ${id}:`, err);
      }
    }

    return { success: true, mcp: config };
  } catch (err) {
    console.error('[MCP] Add custom MCP error:', err);
    return reply.code(500).send({ error: 'Failed to add custom MCP' });
  }
};

export const getCustomMCPsRoute = async (
  req: FastifyRequest,
  reply: FastifyReply
) => {
  const mcps = getCustomMCPs();
  return { mcps };
};

export const updateCustomMCPRoute = async (
  req: FastifyRequest<{ Params: MCPParams; Body: UpdateCustomMCPBody }>,
  reply: FastifyReply
) => {
  const { id } = req.params;
  const { name, url, clientId, clientSecret } = req.body || {};

  if (!isCustomMCP(id)) {
    return reply.code(404).send({ error: `Custom MCP not found: ${id}` });
  }

  const updated = updateCustomMCP(id, { name, url, clientId, clientSecret });
  if (!updated) {
    return reply.code(500).send({ error: 'Failed to update custom MCP' });
  }

  return { success: true, mcp: updated };
};

export const deleteCustomMCPRoute = async (
  req: FastifyRequest<{ Params: MCPParams }>,
  reply: FastifyReply
) => {
  const { id } = req.params;

  if (!isCustomMCP(id)) {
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

  removeCustomMCP(id);
  disconnectConnector(id);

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
    const { buildPlayerHTML } = await import('../services/remotionProxy.js');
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
  const { url } = req.query;
  if (!url) {
    return reply.code(400).send({ error: 'url query parameter required' });
  }

  try {
    const headers: Record<string, string> = {};

    // For Google/Stitch image URLs, attach the API key
    if (url.includes('googleapis.com') || url.includes('googleusercontent.com')) {
      const authData = getConnectorAuthData('stitch');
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
