// payments/status.ts
// GET /api/billing/status — the frontend polls this on the Billing tab and
// after payment redirect. Returns the current user's Crux Pro state.
//
// Auth: goes through the normal onRequest hook (better-auth session cookie).
// Scoped to req.authUser.id — no way to query another user's status.

import type { FastifyRequest, FastifyReply } from 'fastify';
import { prisma } from '../lib/prisma.js';
import { isDodoEnabled } from './dodoClient.js';

export const billingStatusRoute = async (
  req: FastifyRequest,
  reply: FastifyReply,
): Promise<void> => {
  const userId = (req as any).authUser?.id as string | undefined;
  if (!userId) {
    reply.code(401).send({ error: 'Authentication required' });
    return;
  }

  const row = await prisma.user.findUnique({
    where: { id: userId },
    select: { paidAt: true },
  });

  reply.send({
    paid: row?.paidAt != null,
    paidAt: row?.paidAt ? row.paidAt.toISOString() : null,
    price: { amount: 1500, currency: 'USD', display: '$15' },
    // true when the backend will stub checkout instead of calling Dodo —
    // frontend uses this to show the "instant unlock" hint in dev.
    devStub: !isDodoEnabled(),
  });
};
