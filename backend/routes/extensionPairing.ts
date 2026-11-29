// routes/extensionPairing.ts
// Chrome extension pairing (see auth/extensionToken.ts). approve/status/revoke need the
// install token (Electron main + renderer); claim is the extension's only token-free
// route and is gated by its pinned Origin in auth/localRequestGuard.ts.

import type { FastifyInstance, FastifyRequest } from 'fastify';
import { approvePairing, claimPairing, isExtensionPaired, revokeExtensionToken } from '../auth/extensionToken.js';
import { rl } from '../middleware/rateLimit.js';

const pairingId = (req: FastifyRequest): string => {
  const id = (req.body as { id?: unknown } | undefined)?.id;
  return typeof id === 'string' ? id : '';
};

export const registerExtensionPairingRoutes = (fastify: FastifyInstance): void => {
  fastify.post('/api/extension/pair/approve', { config: { rateLimit: rl('write') } }, async (req, reply) => {
    if (!approvePairing(pairingId(req))) return reply.code(400).send({ error: 'Invalid pairing id' });
    return { ok: true };
  });

  fastify.post('/api/extension/pair/claim', { config: { rateLimit: rl('polling') } }, async (req, reply) => {
    const token = claimPairing(pairingId(req));
    if (!token) return reply.code(404).send({ error: 'Not approved' });
    return { token };
  });

  fastify.get('/api/extension/pair', { config: { rateLimit: rl('read') } }, async () => ({ paired: isExtensionPaired() }));

  fastify.delete('/api/extension/pair', { config: { rateLimit: rl('write') } }, async () => {
    revokeExtensionToken();
    return { paired: false };
  });
};
