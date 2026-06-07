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
import { createCloudPairing, reconcileCloudSecret, hasPendingCloudSecret, type CloudSecretStatus } from '../services/cloud/deviceSync.js';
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

const statusRoute = async (req: FastifyRequest, reply: FastifyReply): Promise<void> => {
  const slug = (req as any).authUser?.slug as string | undefined;
  const token = getBootstrapToken();
  let cloudOnline = false;
  let secretStatus: CloudSecretStatus = 'not-paired';
  if (token) {
    try {
      const response = await fetch(`${HOSTED_URL.replace(/\/$/, '')}/api/channels/bridge/_debug`, {
        headers: { Authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(5_000),
      });
      if (response.ok) {
        const body = await response.json() as { selfKinds?: string[]; cloudSyncKeyId?: string | null };
        cloudOnline = !!body.selfKinds?.includes('cloud');
        // Reconcile secret slots against what the container actually holds:
        // promotes a freshly-claimed pending secret (then pushes the current
        // keys under it), and flags mismatches for the UI. Piggybacks on the
        // existing status polls (20s tab / 3s pairing modal) — no extra wire.
        if (slug) secretStatus = reconcileCloudSecret(slug, body.cloudSyncKeyId ?? null);
      }
    } catch { /* hosted unreachable — report offline */ }
  }
  // pendingPairing: a generated code not yet claimed. The pairing modal's
  // success condition is "pending gone AND cloud online" — cloudOnline alone
  // is true the whole time during a re-pair (the OLD container is still
  // connected) and would close the modal before the user can copy the
  // command.
  reply.send({ cloudOnline, secretStatus, pendingPairing: slug ? hasPendingCloudSecret(slug) : false });
};

export const registerCloudDeviceLocalRoutes = (fastify: FastifyInstance): void => {
  fastify.post('/api/cloud/pairing/start', { config: { rateLimit: rl('write') } }, startPairingRoute);
  fastify.get('/api/cloud/status', { config: { rateLimit: rl('read') } }, statusRoute);
};
