// routes/oauth.ts
// Connector status routes (OAuth is now handled by OpenCode MCP)

import type { FastifyRequest, FastifyReply } from 'fastify';
import {
  disconnectConnector,
  getAllConnectors,
  isConnectorConnected,
} from '../services/mcp/connectors.js';

// --- Types ---

interface ServiceParams {
  service: string;
}

// --- Routes ---

/**
 * GET /api/connectors
 * Returns all connectors and their connection status.
 * Phase 6: authData is NOT included — only safe fields returned.
 */
export const getConnectorsRoute = async (
  req: FastifyRequest,
  reply: FastifyReply
) => {
  const userId = (req as any).authUser?.id;
  if (!userId) return reply.code(401).send({ error: 'Authentication required' });

  const connectors = await getAllConnectors(userId);
  return { connectors };
};

/**
 * POST /api/connectors/:service/disconnect
 * Disconnects a service
 */
export const disconnectRoute = async (
  req: FastifyRequest<{ Params: ServiceParams }>,
  reply: FastifyReply
) => {
  const { service } = req.params;
  const userId = (req as any).authUser?.id;
  if (!userId) return reply.code(401).send({ error: 'Authentication required' });

  const success = await disconnectConnector(userId, service);

  if (success) {
    return { success: true, message: `${service} disconnected` };
  }

  return reply.code(404).send({ error: `Connector not found: ${service}` });
};

/**
 * GET /api/connectors/:service/status
 * Check connection status of a service
 */
export const getStatusRoute = async (
  req: FastifyRequest<{ Params: ServiceParams }>,
  reply: FastifyReply
) => {
  const { service } = req.params;
  const userId = (req as any).authUser?.id;
  if (!userId) return reply.code(401).send({ error: 'Authentication required' });

  const connected = await isConnectorConnected(userId, service);

  return {
    service,
    connected,
  };
};
