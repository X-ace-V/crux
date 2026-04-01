// routes/mcp/connectorStatus.ts
// Read-only MCP listing and status routes.

import type { FastifyRequest, FastifyReply } from 'fastify';
import { getConnectedMCPList, getAllMCPList } from '../../services/mcp/mcp.js';
import { log, getActiveClient } from './shared.js';

// GET /api/mcp/available — connected MCPs for the plus menu
export const getAvailableMCPsRoute = async (
  req: FastifyRequest,
  reply: FastifyReply
) => {
  const userId = (req as any).authUser?.id;
  const username = (req as any).authUser?.slug;
  const mcps = await getConnectedMCPList(userId, username);
  return { mcps };
};

// GET /api/mcp/all
export const getAllMCPsRoute = async (
  req: FastifyRequest,
  reply: FastifyReply
) => {
  const userId = (req as any).authUser?.id;
  const username = (req as any).authUser?.slug;
  const mcps = await getAllMCPList(userId, username);
  return { mcps };
};

// GET /api/mcp/status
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
