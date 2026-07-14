// routes/auth/cloudPairing.ts
// Hosted endpoints for the self-hosted cloud device (Docker container on the
// user's own Linux VPS). Four routes:
//
//   POST /api/cloud/pairing/register — desktop announces a pending pairing.
//        Auth: desktop JWT bearer. Body: { codeHash, payloadCiphertext }.
//        Hosted stores ONLY sha256(code) + the AES-GCM blob the desktop
//        built (API keys + syncSecret, under a key derived from the code).
//        The code itself never touches hosted — see pairingCrypto.ts.
//
//   POST /api/cloud/pairing/claim — the cloud container redeems a code.
//        No bearer auth: knowing the code IS the credential (~78 bits,
//        15-min TTL, single use, hard rate limit). Returns a 90-day device
//        JWT with device:'cloud' plus the encrypted payload.
//
//   POST /api/cloud/token/refresh — cloud JWT in, fresh cloud JWT out
//        (paid claim re-read from the DB). The container refreshes on boot
//        and weekly so a long-running VPS never silently expires.
//
//   POST /api/cloud/config/push — desktop pushes the latest E2E-encrypted
//        config snapshot (key add/update/delete). Stored as the single
//        newest version + hot-forwarded to the cloud device's live SSE
//        stream as a `config_sync` event. Hosted cannot decrypt it.
//
// All pairing state is in-memory: a pending pairing lives 15 minutes and a
// hosted redeploy simply means the user clicks "pair" again.

import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import { signLocalToken, verifyLocalToken, type LocalTokenClaims } from '../../auth/jwtKeys.js';
import { sendDeviceEvent } from '../../services/channels/bridgeQueue.js';
import { prisma } from '../../lib/prisma.js';
import { rl } from '../../middleware/rateLimit.js';
import { createLogger } from '../../utils/logger.js';
import { logRejectedToken } from '../../auth/rejectedTokenLog.js';

const log = createLogger('CLOUD-PAIR');

const PAIRING_TTL_MS = 15 * 60 * 1000;
const CODE_HASH_RE = /^[0-9a-f]{64}$/;
// models.json snapshots are a few KB; anything near this is abuse.
const MAX_CIPHERTEXT_LENGTH = 256 * 1024;

interface PendingPairing {
  userId: string;
  slug: string;
  payloadCiphertext: string;
  expiresAt: number;
}

const pendingByCodeHash = new Map<string, PendingPairing>();
const pendingHashByUser = new Map<string, string>();

const sweepExpired = (): void => {
  const now = Date.now();
  for (const [hash, pending] of pendingByCodeHash) {
    if (pending.expiresAt <= now) {
      pendingByCodeHash.delete(hash);
      if (pendingHashByUser.get(pending.userId) === hash) pendingHashByUser.delete(pending.userId);
    }
  }
};

const readBearer = (req: FastifyRequest): string | null => {
  const header = req.headers.authorization;
  if (!header || typeof header !== 'string') return null;
  const [scheme, token] = header.split(' ');
  if (scheme?.toLowerCase() !== 'bearer' || !token) return null;
  return token;
};

const authenticateDevice = (
  req: FastifyRequest,
  reply: FastifyReply,
  expected?: 'desktop' | 'cloud',
): LocalTokenClaims | null => {
  const token = readBearer(req);
  const claims = token ? verifyLocalToken(token) : null;
  if (!claims) {
    logRejectedToken('cloud/pairing', token);
    reply.code(401).send({ error: 'Invalid or expired token' });
    return null;
  }
  if (expected && (claims.device ?? 'desktop') !== expected) {
    reply.code(403).send({ error: `route requires a ${expected} token` });
    return null;
  }
  return claims;
};

const registerRoute = (req: FastifyRequest, reply: FastifyReply): void => {
  const claims = authenticateDevice(req, reply, 'desktop');
  if (!claims) return;

  // Cloud agent is a Crux Pro feature. The JWT's paid claim is re-issued by
  // the frontend after purchase, so this is current; the claim route below
  // re-checks against the DB as the authoritative gate.
  if (!claims.paid) {
    reply.code(402).send({ error: 'Crux Pro required to pair a cloud agent' });
    return;
  }

  const body = req.body as { codeHash?: unknown; payloadCiphertext?: unknown } | undefined;
  const codeHash = typeof body?.codeHash === 'string' ? body.codeHash.toLowerCase() : '';
  const payloadCiphertext = typeof body?.payloadCiphertext === 'string' ? body.payloadCiphertext : '';
  if (!CODE_HASH_RE.test(codeHash) || !payloadCiphertext || payloadCiphertext.length > MAX_CIPHERTEXT_LENGTH) {
    reply.code(400).send({ error: 'codeHash (sha256 hex) and payloadCiphertext required' });
    return;
  }

  sweepExpired();
  // One pending pairing per user — regenerating the code invalidates the
  // previous one so an old screenshot of a code can't be redeemed later.
  const previousHash = pendingHashByUser.get(claims.userId);
  if (previousHash) pendingByCodeHash.delete(previousHash);

  pendingByCodeHash.set(codeHash, {
    userId: claims.userId,
    slug: claims.slug,
    payloadCiphertext,
    expiresAt: Date.now() + PAIRING_TTL_MS,
  });
  pendingHashByUser.set(claims.userId, codeHash);
  log.info(`pairing registered for ${claims.slug} (expires in ${PAIRING_TTL_MS / 60000}min)`);
  reply.send({ ok: true, expiresAt: Date.now() + PAIRING_TTL_MS });
};

const claimRoute = async (req: FastifyRequest, reply: FastifyReply): Promise<void> => {
  const body = req.body as { codeHash?: unknown } | undefined;
  const codeHash = typeof body?.codeHash === 'string' ? body.codeHash.toLowerCase() : '';
  if (!CODE_HASH_RE.test(codeHash)) {
    reply.code(400).send({ error: 'codeHash (sha256 hex) required' });
    return;
  }

  sweepExpired();
  const pending = pendingByCodeHash.get(codeHash);
  if (!pending) {
    // Uniform error whether the code never existed, expired, or was already
    // used — don't give an online oracle anything to distinguish.
    reply.code(404).send({ error: 'pairing code not found or expired' });
    return;
  }
  // Single use — consume before any await so two racing claims can't both win.
  pendingByCodeHash.delete(codeHash);
  if (pendingHashByUser.get(pending.userId) === codeHash) pendingHashByUser.delete(pending.userId);

  let paid = false;
  try {
    const row = await prisma.user.findUnique({ where: { id: pending.userId }, select: { paidAt: true } });
    paid = row?.paidAt != null;
  } catch (err) {
    log.error(`claim: paid lookup failed for ${pending.slug}: ${(err as Error)?.message}`);
    reply.code(500).send({ error: 'could not complete pairing' });
    return;
  }

  // Authoritative Pro gate (DB, not JWT) — covers refunds/disputes between
  // code generation and the container redeeming it.
  if (!paid) {
    reply.code(402).send({ error: 'Crux Pro required to pair a cloud agent' });
    return;
  }

  const token = signLocalToken({ userId: pending.userId, slug: pending.slug, paid, device: 'cloud' });
  log.info(`cloud device paired for ${pending.slug} (paid=${paid})`);
  reply.send({
    token,
    userId: pending.userId,
    slug: pending.slug,
    payloadCiphertext: pending.payloadCiphertext,
  });
};

const refreshRoute = async (req: FastifyRequest, reply: FastifyReply): Promise<void> => {
  const claims = authenticateDevice(req, reply, 'cloud');
  if (!claims) return;

  let paid = claims.paid;
  try {
    const row = await prisma.user.findUnique({ where: { id: claims.userId }, select: { paidAt: true } });
    paid = row?.paidAt != null;
  } catch (err) {
    // Keep the old entitlement rather than downgrading on a transient DB blip.
    log.warn(`refresh: paid lookup failed for ${claims.slug}, keeping paid=${paid}`);
  }

  const token = signLocalToken({ userId: claims.userId, slug: claims.slug, paid, device: 'cloud' });
  log.info(`cloud token refreshed for ${claims.slug} (paid=${paid})`);
  reply.send({ token });
};

const configPushRoute = async (req: FastifyRequest, reply: FastifyReply): Promise<void> => {
  const claims = authenticateDevice(req, reply, 'desktop');
  if (!claims) return;

  const body = req.body as { ciphertext?: unknown; version?: unknown } | undefined;
  const ciphertext = typeof body?.ciphertext === 'string' ? body.ciphertext : '';
  const version = typeof body?.version === 'number' && Number.isFinite(body.version) ? Math.floor(body.version) : 0;
  if (!ciphertext || ciphertext.length > MAX_CIPHERTEXT_LENGTH || version <= 0) {
    reply.code(400).send({ error: 'ciphertext and version required' });
    return;
  }

  try {
    // Mailbox holds only the newest snapshot; never move version backwards
    // (an out-of-order push from a laptop waking from sleep must not clobber
    // a newer one).
    const existing = await prisma.cloudDeviceConfig.findUnique({ where: { cruxUserId: claims.userId } });
    if (existing && Number(existing.version) >= version) {
      reply.send({ ok: true, stored: false, reason: 'stale version' });
      return;
    }
    await prisma.cloudDeviceConfig.upsert({
      where: { cruxUserId: claims.userId },
      create: { cruxUserId: claims.userId, ciphertext, version: BigInt(version) },
      update: { ciphertext, version: BigInt(version) },
    });
  } catch (err) {
    log.error(`config push store failed for ${claims.slug}: ${(err as Error)?.message}`);
    reply.code(500).send({ error: 'could not store config' });
    return;
  }

  const delivered = sendDeviceEvent(claims.userId, 'cloud', 'config_sync', { ciphertext, version });
  log.info(`config push from ${claims.slug} v${version} (cloud ${delivered ? 'online - delivered live' : 'offline - will catch up on connect'})`);
  reply.send({ ok: true, stored: true, deliveredLive: delivered });
};

export const registerCloudDeviceRoutes = (fastify: FastifyInstance): void => {
  fastify.post('/api/cloud/pairing/register', { config: { rateLimit: rl('write') } }, registerRoute);
  // The strictest budget available — claim is the only unauthenticated route
  // here and single-use codes mean a legitimate caller needs exactly one hit.
  fastify.post('/api/cloud/pairing/claim', { config: { rateLimit: rl('auth') } }, claimRoute);
  fastify.post('/api/cloud/token/refresh', { config: { rateLimit: rl('write') } }, refreshRoute);
  fastify.post('/api/cloud/config/push', { config: { rateLimit: rl('write') } }, configPushRoute);
};
