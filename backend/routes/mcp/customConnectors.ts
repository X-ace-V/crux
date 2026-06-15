// routes/mcp/customConnectors.ts
// Custom MCP CRUD routes (add, list, update, delete user-defined connectors).

import type { FastifyRequest, FastifyReply } from 'fastify';
import { markConnectorConnected, disconnectConnector } from '../../services/mcp/connectors.js';
import { getMCPAuthConfig, MCP_AUTH_CONFIGS, isCustomMCP, addCustomMCP, getCustomMCPs, updateCustomMCP, removeCustomMCP } from '../../services/mcp/mcpAuth.js';
import { notifyConnectorsChanged } from '../../services/cloud/deviceSync.js';
import { log, getActiveClient } from './shared.js';
import type { MCPParams } from '../../types/routes.js';

interface AddCustomMCPBody {
  name: string;
  url?: string;
  command?: string;
  args?: string[];
  env?: Record<string, string>;
  clientId?: string;
  clientSecret?: string;
  // User-picked scope from the add form (true = local only). Advisory: the
  // service OR's it with auto-detection, so a localhost URL marked "public"
  // is still forced local.
  localOnly?: boolean;
}

interface UpdateCustomMCPBody {
  name?: string;
  url?: string;
  command?: string;
  args?: string[];
  env?: Record<string, string>;
  clientId?: string;
  clientSecret?: string;
  localOnly?: boolean;
}

// Strip clientSecret/command from API responses — internal-only fields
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
  const { name, url, command, args, env, clientId, clientSecret, localOnly } = req.body || {};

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
    const config = addCustomMCP(username, { name, url, command, args, env, clientId, clientSecret, localOnly });
    await markConnectorConnected(userId, id);
    // Remote custom MCPs sync to the cloud device; local-stdio ones are filtered
    // out by getConnectorsSnapshot (machine-bound), so this is safe for both.
    notifyConnectorsChanged(username);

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
  const { name, url, command, args, env, clientId, clientSecret, localOnly } = req.body || {};

  if (!isCustomMCP(username, id)) {
    return reply.code(404).send({ error: `Custom MCP not found: ${id}` });
  }

  const updated = updateCustomMCP(username, id, { name, url, command, args, env, clientId, clientSecret, localOnly });
  if (!updated) {
    return reply.code(500).send({ error: 'Failed to update custom MCP' });
  }
  notifyConnectorsChanged(username);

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

  const client = getActiveClient();
  if (client) {
    try {
      await client.mcp.disconnect({ path: { name: id } });
    } catch { /* may not be connected */ }
  }

  removeCustomMCP(username, id);
  await disconnectConnector(userId, id);
  notifyConnectorsChanged(username);

  log.info(`Deleted custom MCP: ${id}`);
  return { success: true };
};
