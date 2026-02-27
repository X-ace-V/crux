// routes/mcp.ts

import type { FastifyRequest, FastifyReply } from 'fastify';
import path from 'path';
import { fileURLToPath } from 'url';
import { state } from '../state.js';
import { getConnectedMCPList, getAllMCPList } from '../services/mcp.js';
import { markConnectorConnected, disconnectConnector, isConnectorConnected } from '../services/connectors.js';
import { getMCPAuthConfig, requiresAuth, MCP_AUTH_CONFIGS, isCustomMCP, addCustomMCP, getCustomMCPs, updateCustomMCP, removeCustomMCP, generateCustomOAuthUrl, exchangeCodeForToken, hasGoogleWorkspaceCredentials, getGoogleWorkspaceCredentialPaths, saveGoogleCredentials } from '../services/mcpAuth.js';
import { CDP_PORT, BROWSER_USE_SERVER } from '../config.js';
import { launchBrowserWithCDP, closeBrowser } from '../services/browserLauncher.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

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
  if (!state.client) {
    return reply.code(400).send({ error: 'OpenCode client not initialized' });
  }

  try {
    const status = await state.client.mcp.status();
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
 *
 * For MCPs that require auth, this triggers OpenCode's OAuth flow.
 * OpenCode uses the clientId/clientSecret we configured for custom OAuth MCPs (like GitHub)
 * or DCR for standard OAuth MCPs (like Notion).
 *
 * Only one MCP's tools are loaded at a time. If another MCP is currently active,
 * it gets disconnected first before connecting the new one.
 */
export const connectMCPRoute = async (
  req: FastifyRequest<{ Params: MCPParams }>,
  reply: FastifyReply
) => {
  const { id } = req.params;

  if (!state.client) {
    return reply.code(400).send({ error: 'OpenCode client not initialized' });
  }

  const config = getMCPAuthConfig(id);
  if (!config) {
    return reply.code(404).send({ error: `Unknown MCP: ${id}` });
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
    if (state.activeMcpId && state.activeMcpId !== id) {
      try {
        await state.client.mcp.disconnect({ path: { name: state.activeMcpId } });
        console.log(`[MCP] Disconnected previous active: ${state.activeMcpId}`);
      } catch {
        // Ignore — may not be connected
      }
      state.activeMcpId = null;
    }

    // Only trigger auth if MCP requires it AND is not already connected
    // Skip auth for already authenticated MCPs (faster reconnection)
    // Skip mcp.auth.authenticate() for local MCPs — they handle auth via env vars
    const alreadyConnected = isConnectorConnected(id);

    if (requiresAuth(id) && !alreadyConnected && config.type !== 'local') {
      console.log(`[MCP] ${id} requires auth and not connected, calling mcp.auth.authenticate()...`);
      try {
        const authResult = await state.client.mcp.auth.authenticate({
          path: { name: id },
        });
        console.log(`[MCP] ${id} auth result:`, authResult.data);
      } catch (authErr: any) {
        console.error(`[MCP] ${id} auth error:`, authErr?.message || authErr);
        // Don't fail yet - auth might have actually worked
      }
    } else if (alreadyConnected) {
      console.log(`[MCP] ${id} already authenticated, skipping auth`);
    }

    // For browser-use, launch Chrome with CDP before connecting MCP
    if (id === 'browseruse') {
      try {
        console.log(`[MCP] Launching browser with CDP on port ${CDP_PORT}...`);
        const browserProc = await launchBrowserWithCDP(CDP_PORT);
        if (browserProc) state.browserProcess = browserProc;

        // Dynamically re-register MCP with CDP URL env var
        await state.client.mcp.add({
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

    // For Gmail, dynamically re-register with env vars so the MCP process gets credential paths
    if (id === 'gmail') {
      const paths = getGoogleWorkspaceCredentialPaths();
      try {
        await state.client.mcp.add({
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

    // Connect the MCP
    console.log(`[MCP] Connecting ${id}...`);
    const result = await state.client.mcp.connect({
      path: { name: id },
    });

    // Track as active and mark connected
    state.activeMcpId = id;
    markConnectorConnected(id);

    console.log(`[MCP] Connected: ${id} (active MCP)`);
    return { success: true, mcpId: id, connected: result.data };
  } catch (err: any) {
    console.error(`[MCP] Connect error for ${id}:`, err?.message || err);

    // Graceful auth error for custom MCPs without credentials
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

  if (!state.client) {
    return reply.code(400).send({ error: 'OpenCode client not initialized' });
  }

  try {
    const result = await state.client.mcp.disconnect({
      path: { name: id },
    });

    // Clear active tracking if this was the active MCP
    if (state.activeMcpId === id) {
      state.activeMcpId = null;
    }

    // For browser-use: Chrome stays open for user, only MCP tools are disconnected
    if (id === 'browseruse' && state.browserProcess) {
      // Don't close Chrome — user may want to keep using it
      state.browserProcess = null;
    }

    // Mark as disconnected in our connector tracking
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
 * Redirects user to the OAuth provider consent screen for the given MCP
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
 * Universal OAuth callback — decodes MCP ID from `state` param,
 * exchanges code for tokens, saves credentials for local MCPs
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

  // Decode MCP ID from state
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

    // For local MCPs, save tokens to disk so the MCP process can read them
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

/**
 * POST /api/mcp/custom
 * Add a new custom MCP server
 */
export const addCustomMCPRoute = async (
  req: FastifyRequest<{ Body: AddCustomMCPBody }>,
  reply: FastifyReply
) => {
  const { name, url, clientId, clientSecret } = req.body || {};

  if (!name || !url) {
    return reply.code(400).send({ error: 'name and url are required' });
  }

  // Generate slug ID and check for collision
  const id = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  if (MCP_AUTH_CONFIGS[id]) {
    return reply.code(409).send({ error: `An MCP with id "${id}" already exists` });
  }

  try {
    const config = addCustomMCP({ name, url, clientId, clientSecret });

    // Mark as connected so it appears in the plus menu immediately
    markConnectorConnected(id);

    // Register dynamically with OpenCode if client is running
    if (state.client) {
      try {
        await state.client.mcp.add({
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
        console.warn(`[MCP] Failed to dynamically register ${id} (will be included on next restart):`, err);
      }
    }

    return { success: true, mcp: config };
  } catch (err) {
    console.error('[MCP] Add custom MCP error:', err);
    return reply.code(500).send({ error: 'Failed to add custom MCP' });
  }
};

/**
 * GET /api/mcp/custom
 * List all custom MCPs
 */
export const getCustomMCPsRoute = async (
  req: FastifyRequest,
  reply: FastifyReply
) => {
  const mcps = getCustomMCPs();
  return { mcps };
};

/**
 * PUT /api/mcp/custom/:id
 * Update a custom MCP server
 */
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

/**
 * DELETE /api/mcp/custom/:id
 * Remove a custom MCP server
 */
export const deleteCustomMCPRoute = async (
  req: FastifyRequest<{ Params: MCPParams }>,
  reply: FastifyReply
) => {
  const { id } = req.params;

  if (!isCustomMCP(id)) {
    return reply.code(400).send({ error: `Cannot delete: "${id}" is not a custom MCP` });
  }

  // Disconnect if connected
  if (state.client) {
    try {
      await state.client.mcp.disconnect({ path: { name: id } });
    } catch {
      // Ignore — may not be connected
    }
  }

  // Remove from persistence and in-memory config
  removeCustomMCP(id);

  // Remove from connector tracking
  disconnectConnector(id);

  console.log(`[MCP] Deleted custom MCP: ${id}`);
  return { success: true };
};
