// routes/mcp.ts

import type { FastifyRequest, FastifyReply } from 'fastify';
import { getConnectedMCPList, getMCPConfigByIds } from '../services/mcp.js';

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

interface MCPConfigBody {
  mcpIds: string[];
}

/**
 * POST /api/mcp/config
 * Returns MCP config for selected MCPs
 */
export const getMCPConfigRoute = async (
  req: FastifyRequest<{ Body: MCPConfigBody }>,
  reply: FastifyReply
) => {
  const { mcpIds } = req.body;

  if (!mcpIds || !Array.isArray(mcpIds)) {
    return reply.code(400).send({ error: 'mcpIds array is required' });
  }

  const config = getMCPConfigByIds(mcpIds);
  return { config };
};
