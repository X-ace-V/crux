// routes/cloudDevice.ts
// LOCAL-runtime routes for managing the user's self-hosted cloud device from
// the desktop app:
//
//   POST /api/cloud/pairing/start — generate a one-time pairing code. The
//        desktop builds the E2E payload (current API keys + a fresh
//        syncSecret), registers sha256(code)+ciphertext with hosted, and
//        returns the CODE to the renderer — the only place it ever appears.
//        The user copies it into `docker run -e CRUX_PAIR_CODE=...` on
//        their VPS.
//
//   GET  /api/cloud/status — whether a pairing was ever created here and
//        whether a cloud device is currently online (live question to
//        hosted's bridge debug endpoint).
//
// Auth: the standard local-token hook in server-local.ts already gates
// /api/cloud/* before these handlers run.

import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import { createCloudPairing } from '../services/cloud/deviceSync.js';
import { getBootstrapToken } from '../auth/localTokenValidator.js';
import { HOSTED_URL } from '../config/hostedUrl.js';
import { rl } from '../middleware/rateLimit.js';
import { createLogger, errMsg } from '../utils/logger.js';

const log = createLogger('CLOUD-DEVICE');

const startPairingRoute = async (req: FastifyRequest, reply: FastifyReply): Promise<void> => {
  const slug = (req as any).authUser?.slug as string | undefined;
  if (!slug) {
    reply.code(401).send({ error: 'Authentication required' });
    return;
  }
  try {
    const { code, expiresAt } = await createCloudPairing(slug);
    reply.send({ code, expiresAt });
  } catch (err) {
    log.error(`pairing start failed for ${slug}: ${errMsg(err)}`);
    reply.code(502).send({ error: 'Could not create pairing - check your connection and try again' });
  }
};

const statusRoute = async (_req: FastifyRequest, reply: FastifyReply): Promise<void> => {
  const token = getBootstrapToken();
  let cloudOnline = false;
  if (token) {
    try {
      const response = await fetch(`${HOSTED_URL.replace(/\/$/, '')}/api/channels/bridge/_debug`, {
        headers: { Authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(5_000),
      });
      if (response.ok) {
        const body = await response.json() as { selfKinds?: string[] };
        cloudOnline = !!body.selfKinds?.includes('cloud');
      }
    } catch { /* hosted unreachable — report offline */ }
  }
  reply.send({ cloudOnline });
};

export const registerCloudDeviceLocalRoutes = (fastify: FastifyInstance): void => {
  fastify.post('/api/cloud/pairing/start', { config: { rateLimit: rl('write') } }, startPairingRoute);
  fastify.get('/api/cloud/status', { config: { rateLimit: rl('read') } }, statusRoute);
};
