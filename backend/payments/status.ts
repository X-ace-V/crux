// payments/status.ts
// GET /api/billing/status — the frontend polls this on the Billing tab and
// after payment redirect. Returns the current user's Crux Pro state.
// GET /api/billing/payments — payment history for the logged-in user,
// used to render the Invoice table on the Billing tab.
//
// Auth: goes through the normal onRequest hook (better-auth session cookie).
// Scoped to req.authUser.id — no way to query another user's data.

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
    price: { amount: 1000, currency: 'USD', display: '$10' },
    // true when the backend will stub checkout instead of calling Dodo —
    // frontend uses this to show the "instant unlock" hint in dev.
    devStub: !isDodoEnabled(),
  });
};

export const billingPaymentsRoute = async (
  req: FastifyRequest,
  reply: FastifyReply,
): Promise<void> => {
  const userId = (req as any).authUser?.id as string | undefined;
  if (!userId) {
    reply.code(401).send({ error: 'Authentication required' });
    return;
  }

  const rows = await prisma.payment.findMany({
    where: { userId },
    select: {
      id: true,
      amount: true,
      currency: true,
      status: true,
      invoiceUrl: true,
      createdAt: true,
    },
    orderBy: { createdAt: 'desc' },
  });

  reply.send({
    payments: rows.map((p) => ({
      id: p.id,
      amount: p.amount,
      currency: p.currency,
      status: p.status,
      invoiceUrl: p.invoiceUrl,
      createdAt: p.createdAt.toISOString(),
    })),
  });
};
