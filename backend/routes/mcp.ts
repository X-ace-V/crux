// routes/mcp.ts

import type { FastifyRequest, FastifyReply } from 'fastify';
import { state } from '../state.js';
import { getConnectedMCPList, MCP_URLS } from '../services/mcp.js';
import { markConnectorConnected, disconnectConnector } from '../services/connectors.js';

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
 * GET /api/mcp/status
 * Returns current MCP server connection status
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

  try {
    // Disconnect ALL MCPs first (one MCP at a time policy)
    const allMcpIds = Object.keys(MCP_URLS);
    for (const mcpId of allMcpIds) {
      try {
        await state.client.mcp.disconnect({ path: { name: mcpId } });
        console.log(`[MCP] Disconnected: ${mcpId}`);
      } catch {
        // Ignore errors - MCP might not be connected
      }
    }

    // Now connect the requested MCP
    const result = await state.client.mcp.connect({
      path: { name: id },
    });

    console.log(`[MCP] Connected: ${id} (only this MCP is now active)`);
    return { success: true, mcpId: id, connected: result.data };
  } catch (err) {
    console.error(`[MCP] Connect error for ${id}:`, err);
    return reply.code(500).send({ error: `Failed to connect MCP: ${id}` });
  }
};

/**
 * POST /api/mcp/:id/auth
 * Authenticate with an MCP server (triggers OAuth flow)
 * Used for MCPs like Notion that have their own OAuth via OpenCode
 */
export const authMCPRoute = async (
  req: FastifyRequest<{ Params: MCPParams }>,
  reply: FastifyReply
) => {
  const { id } = req.params;

  if (!state.client) {
    return reply.code(400).send({ error: 'OpenCode client not initialized' });
  }

  try {
    console.log(`[MCP] Starting OAuth for: ${id}`);

    // Trigger MCP OAuth flow (opens browser)
    const result = await state.client.mcp.auth.authenticate({
      path: { name: id },
    });

    // Mark as connected in connectors.json
    markConnectorConnected(id);

    console.log(`[MCP] OAuth completed for: ${id}`);
    return { success: true, mcpId: id, authenticated: result.data };
  } catch (err) {
    console.error(`[MCP] Auth error for ${id}:`, err);
    return reply.code(500).send({ error: `Failed to authenticate MCP: ${id}` });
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

    console.log(`[MCP] Disconnected: ${id}`);
    return { success: true, mcpId: id, disconnected: result.data };
  } catch (err) {
    console.error(`[MCP] Disconnect error for ${id}:`, err);
    return reply.code(500).send({ error: `Failed to disconnect MCP: ${id}` });
  }
};
