// routes/models-local.ts
// Local LLM endpoints: auto-scan well-known ports, validate manually entered
// URLs, and manage saved endpoints (which surface as opencode providers).

import type { FastifyRequest, FastifyReply } from 'fastify';
import { scanLocalEndpoints, probeEndpoint } from '../services/providers/localModels.js';
import {
  listLocalEndpoints,
  getLocalEndpoint,
  addLocalEndpoint,
  updateLocalEndpointModels,
  deleteLocalEndpoint,
} from '../services/storage/localEndpoints.js';
import { stopUserSessions } from '../services/session/sessionManager.js';
import { isLocalRuntime } from '../config/runtime.js';
import { createLogger } from '../utils/logger.js';

const log = createLogger('MODELS_LOCAL');

// Probing/scanning reaches loopback + LAN hosts, which is the intended feature
// on desktop but an SSRF/port-scan primitive against internal hosts when hosted.
// Gate the probe-driven endpoints to the local runtime.
const requireLocalRuntime = (reply: FastifyReply): boolean => {
  if (!isLocalRuntime()) {
    reply.code(403).send({ error: 'Local model scanning is only available in the desktop app.' });
    return false;
  }
  return true;
};

// Opencode servers freeze their provider config at spawn, so any running
// session (including the pre-warmed boot session) predates an endpoint change
// and would fail with provider-not-found. Stop them all — the next message
// respawns with fresh config and replays the conversation from the DB.
const invalidateUserOpencodeSessions = async (req: FastifyRequest): Promise<void> => {
  const userId = (req as any).authUser?.id;
  if (!userId) return;
  const stopped = await stopUserSessions(userId);
  if (stopped > 0) log.info(`Stopped ${stopped} session(s) after local endpoint change`);
};

const requireUsername = (req: FastifyRequest, reply: FastifyReply): string | null => {
  const username = (req as any).authUser?.slug;
  if (!username) {
    reply.code(401).send({ error: 'Authentication required' });
    return null;
  }
  return username;
};

// POST /api/models/local/scan — sweep local ports and auto-connect everything
// found. addLocalEndpoint dedupes by baseUrl, so re-scanning refreshes model
// lists instead of duplicating endpoints.
export const scanLocalModelsRoute = async (req: FastifyRequest, reply: FastifyReply) => {
  const username = requireUsername(req, reply);
  if (!username) return;
  if (!requireLocalRuntime(reply)) return;

  const found = await scanLocalEndpoints();
  const endpoints = found.map((endpoint) => addLocalEndpoint(username, endpoint));
  if (endpoints.length > 0) {
    await invalidateUserOpencodeSessions(req);
  }
  return reply.send({ endpoints });
};

interface ValidateBody {
  url: string;
}

// POST /api/models/local/validate — probe a user-entered URL, return models found.
export const validateLocalEndpointRoute = async (
  req: FastifyRequest<{ Body: ValidateBody }>,
  reply: FastifyReply,
) => {
  if (!requireUsername(req, reply)) return;
  if (!requireLocalRuntime(reply)) return;

  const { url } = req.body;
  if (!url || typeof url !== 'string' || !url.trim()) {
    return reply.code(400).send({ error: 'URL is required' });
  }

  const probed = await probeEndpoint(url);
  if (!probed) {
    return reply.code(400).send({
      error: 'No model server found at that URL. Check the server is running and the address includes the right port.',
    });
  }

  return reply.send({ endpoint: probed });
};

// GET /api/models/local/endpoints — list saved endpoints.
export const listLocalEndpointsRoute = async (req: FastifyRequest, reply: FastifyReply) => {
  const username = requireUsername(req, reply);
  if (!username) return;

  return reply.send({ endpoints: listLocalEndpoints(username) });
};

interface AddEndpointBody {
  url: string;
  name?: string;
}

// POST /api/models/local/endpoints — validate then persist an endpoint.
export const addLocalEndpointRoute = async (
  req: FastifyRequest<{ Body: AddEndpointBody }>,
  reply: FastifyReply,
) => {
  const username = requireUsername(req, reply);
  if (!username) return;
  if (!requireLocalRuntime(reply)) return;

  const { url, name } = req.body;
  if (!url || typeof url !== 'string' || !url.trim()) {
    return reply.code(400).send({ error: 'URL is required' });
  }

  const probed = await probeEndpoint(url);
  if (!probed) {
    return reply.code(400).send({
      error: 'No model server found at that URL. Check the server is running and the address includes the right port.',
    });
  }

  const endpoint = addLocalEndpoint(username, { ...probed, name: name?.trim() || undefined });
  log.info(`Saved local endpoint ${endpoint.id} for ${username}`);
  await invalidateUserOpencodeSessions(req);
  return reply.send({ success: true, endpoint });
};

interface EndpointParams {
  id: string;
}

// POST /api/models/local/endpoints/:id/refresh — re-probe and update the model list.
export const refreshLocalEndpointRoute = async (
  req: FastifyRequest<{ Params: EndpointParams }>,
  reply: FastifyReply,
) => {
  if (!requireLocalRuntime(reply)) return;
  const username = requireUsername(req, reply);
  if (!username) return;

  const endpoint = getLocalEndpoint(req.params.id, username);
  if (!endpoint) {
    return reply.code(404).send({ error: `No local endpoint "${req.params.id}"` });
  }

  const probed = await probeEndpoint(endpoint.baseUrl);
  if (!probed) {
    return reply.code(502).send({ error: `${endpoint.name} is not responding at ${endpoint.baseUrl}` });
  }

  const updated = updateLocalEndpointModels(endpoint.id, probed.models, username);
  await invalidateUserOpencodeSessions(req);
  return reply.send({ success: true, endpoint: updated });
};

// DELETE /api/models/local/endpoints/:id
export const deleteLocalEndpointRoute = async (
  req: FastifyRequest<{ Params: EndpointParams }>,
  reply: FastifyReply,
) => {
  const username = requireUsername(req, reply);
  if (!username) return;

  const deleted = deleteLocalEndpoint(req.params.id, username);
  if (!deleted) {
    return reply.code(404).send({ error: `No local endpoint "${req.params.id}"` });
  }

  await invalidateUserOpencodeSessions(req);
  return reply.send({ success: true });
};
