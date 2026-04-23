// routes/pair.ts
// Extension ↔ desktop pairing bridge. Eliminates the second sign-in when a
// user already has the Crux desktop app installed.
//
// Flow (see Option B in the design doc):
//   1. Extension POSTs /api/pair/start → receives a random pairingId.
//   2. Extension opens crux://pair?id=<pairingId> in a throwaway tab.
//      OS routes the protocol URL to the desktop app.
//   3. Desktop app shows a consent dialog. On approve, desktop POSTs
//      /api/pair/complete with the user's session cookie + the pairingId.
//      This route mints a fresh JWT for the authenticated user and stashes
//      it against the pairingId.
//   4. Extension polls /api/pair/poll?id=<pairingId> every second. Once the
//      pairing is complete, the token is returned **exactly once** then the
//      record is deleted (one-shot delivery prevents replay).
//
// Safety properties:
//   - pairingId is 32 random bytes → unguessable.
//   - Consent dialog on the desktop is mandatory; a malicious website
//     triggering crux://pair still has to get past the user.
//   - Only an authenticated desktop session can mint tokens.
//   - 5-minute TTL + MAX_PENDING cap keeps the in-memory store bounded.
//   - Records are deleted on first successful poll → no replay.
//
// Scale note: in-memory storage means this only works on a single hosted
// instance. If we horizontally scale the hosted backend, move to Postgres
// or Redis.

import type { FastifyRequest, FastifyReply, FastifyInstance } from 'fastify';
import crypto from 'crypto';
import { signLocalToken } from '../auth/jwtKeys.js';
import { prisma } from '../lib/prisma.js';
import { rl } from '../middleware/rateLimit.js';
import { createLogger } from '../utils/logger.js';

const log = createLogger('PAIR');

const PAIRING_TTL_MS = 5 * 60 * 1000;
const PAIRING_ID_BYTES = 32;
const MAX_PENDING_PAIRINGS = 10_000;

interface PairingRecord {
  createdAt: number;
  token?: string;
  user?: { id: string; email: string; name: string; slug: string };
}

const pairings = new Map<string, PairingRecord>();

// Lazy eviction on each write — simpler than a global timer, and writes are
// infrequent enough that O(n) sweep is fine at our scale.
const evictExpired = (): void => {
  const now = Date.now();
  for (const [id, rec] of pairings.entries()) {
    if (now - rec.createdAt > PAIRING_TTL_MS) pairings.delete(id);
  }
};

const startRoute = async (_req: FastifyRequest, reply: FastifyReply) => {
  evictExpired();
  if (pairings.size >= MAX_PENDING_PAIRINGS) {
    return reply.code(503).send({ error: 'Too many pending pairings, try again later' });
  }
  const pairingId = crypto.randomBytes(PAIRING_ID_BYTES).toString('hex');
  pairings.set(pairingId, { createdAt: Date.now() });
  return { pairingId, expiresInSec: PAIRING_TTL_MS / 1000 };
};

const completeRoute = async (
  req: FastifyRequest<{ Body: { pairingId?: string } }>,
  reply: FastifyReply,
) => {
  const { pairingId } = req.body ?? {};
  if (typeof pairingId !== 'string' || pairingId.length === 0) {
    return reply.code(400).send({ error: 'Missing pairingId' });
  }

  evictExpired();
  const rec = pairings.get(pairingId);
  if (!rec) {
    return reply.code(404).send({ error: 'Pairing not found or expired' });
  }
  if (rec.token) {
    // Someone already completed this pairing. Don't overwrite — an extension
    // has already consumed it, or is about to.
    return reply.code(409).send({ error: 'Pairing already completed' });
  }

  const authUser = (req as any).authUser;
  if (!authUser?.id || !authUser?.slug) {
    return reply.code(401).send({ error: 'Authentication required' });
  }

  // Look up display name/email + Crux Pro status in one query. The pairing
  // token the extension receives carries the same `paid` claim the desktop's
  // JWT does, so the extension-bound agent respects the same gate.
  let userInfo: PairingRecord['user'];
  let paid = false;
  try {
    const user = await prisma.user.findUnique({
      where: { id: authUser.id },
      select: { id: true, email: true, name: true, paidAt: true },
    });
    if (user) {
      // Prisma types `name` as nullable; fall back to the email local part so
      // the extension's WelcomeScreen always has something to render.
      const displayName = user.name || user.email.split('@')[0] || '';
      userInfo = { id: user.id, email: user.email, name: displayName, slug: authUser.slug };
      paid = user.paidAt != null;
    }
  } catch (err) {
    log.warn('failed to fetch user info during pairing:', (err as Error)?.message);
  }

  const token = signLocalToken({ userId: authUser.id, slug: authUser.slug, paid });

  rec.token = token;
  rec.user = userInfo;
  pairings.set(pairingId, rec);

  log.info(`pairing completed for user ${authUser.slug}`);
  return { ok: true };
};

const pollRoute = async (
  req: FastifyRequest<{ Querystring: { id?: string } }>,
  reply: FastifyReply,
) => {
  const id = req.query.id;
  if (typeof id !== 'string' || id.length === 0) {
    return reply.code(400).send({ error: 'Missing id' });
  }

  evictExpired();
  const rec = pairings.get(id);
  if (!rec) {
    return reply.code(404).send({ error: 'Pairing not found or expired' });
  }
  if (!rec.token) {
    return { status: 'pending' as const };
  }

  // One-shot delivery — delete after returning so a leaked pairing ID can't
  // be replayed by a second poller racing the legitimate extension.
  pairings.delete(id);
  return { status: 'complete' as const, token: rec.token, user: rec.user };
};

export const registerPairRoutes = (fastify: FastifyInstance): void => {
  // /api/pair/start and /api/pair/poll run without auth — the pairingId is
  // the capability. /api/pair/complete requires the desktop's session cookie
  // (handled by the global onRequest hook in server-hosted.ts).
  fastify.post('/api/pair/start', { config: { rateLimit: rl('write') } }, startRoute);
  fastify.post('/api/pair/complete', { config: { rateLimit: rl('write') } }, completeRoute);
  fastify.get('/api/pair/poll', { config: { rateLimit: rl('read') } }, pollRoute);
};
