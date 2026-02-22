// routes/mcp.ts

import type { FastifyRequest, FastifyReply } from 'fastify';
import { state } from '../state.js';
import { getConnectedMCPList, getAllMCPList } from '../services/mcp.js';
import { markConnectorConnected, disconnectConnector, isConnectorConnected } from '../services/connectors.js';
import { getMCPAuthConfig, requiresAuth, MCP_AUTH_CONFIGS } from '../services/mcpAuth.js';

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
 * Automatically disconnects all other MCPs first (one MCP at a time)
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

  try {
    // Disconnect ALL MCPs first (one MCP at a time policy)
    const allMcpIds = Object.keys(MCP_AUTH_CONFIGS);
    for (const mcpId of allMcpIds) {
      try {
        await state.client.mcp.disconnect({ path: { name: mcpId } });
        console.log(`[MCP] Disconnected: ${mcpId}`);
      } catch {
        // Ignore errors - MCP might not be connected
      }
    }

    // Only trigger auth if MCP requires it AND is not already connected
    // Skip auth for already authenticated MCPs (faster reconnection)
    const alreadyConnected = isConnectorConnected(id);

    if (requiresAuth(id) && !alreadyConnected) {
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

    // Connect the MCP
    console.log(`[MCP] Connecting ${id}...`);
    const result = await state.client.mcp.connect({
      path: { name: id },
    });

    // Mark as connected in our connector tracking
    markConnectorConnected(id);

    console.log(`[MCP] Connected: ${id} (only this MCP is now active)`);
    return { success: true, mcpId: id, connected: result.data };
  } catch (err: any) {
    console.error(`[MCP] Connect error for ${id}:`, err?.message || err);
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

    // Mark as disconnected in our connector tracking
    disconnectConnector(id);

    console.log(`[MCP] Disconnected: ${id}`);
    return { success: true, mcpId: id, disconnected: result.data };
  } catch (err) {
    console.error(`[MCP] Disconnect error for ${id}:`, err);
    return reply.code(500).send({ error: `Failed to disconnect MCP: ${id}` });
  }
};
