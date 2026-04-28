// payments/checkout.ts
// POST /api/billing/checkout — creates a Dodo checkout session for the
// logged-in user and returns the hosted-checkout URL the frontend opens
// in the native browser via shell.openExternal.
//
// Dev stub (PAYMENTS_DEV_STUB=true): skips Dodo entirely and marks the
// user paid in the same transaction, returning { devPaid: true }. Useful
// for building the UI flow without a Dodo account yet.

import type { FastifyRequest, FastifyReply } from 'fastify';
import { prisma } from '../lib/prisma.js';
import { createDodoCheckoutSession, isDodoEnabled } from './dodoClient.js';
import { createLogger } from '../utils/logger.js';
import { getPrimaryCorsOrigin } from '../utils/corsOrigins.js';

const log = createLogger('BILLING-CHECKOUT');

const getFrontendOrigin = (): string => {
  // Frontend serves the post-payment return page. Defaults to the Vite dev
  // origin; in packaged Electron the main window loads file:// but the
  // return URL only needs to land somewhere the user's browser can reach.
  return getPrimaryCorsOrigin();
};

const markPaidStub = async (userId: string): Promise<Date> => {
  // Dev stub still goes through a transaction + writes a Payment row so the
  // state shape matches real payments. Uses a synthetic dodoOrderId so the
  // unique constraint is satisfied.
  const now = new Date();
  const devOrderId = `dev_${userId}_${now.getTime()}`;

  await prisma.$transaction(async (tx) => {
    await tx.user.update({
      where: { id: userId },
      data: { paidAt: now },
    });
    await tx.payment.create({
      data: {
        userId,
        dodoOrderId: devOrderId,
        amount: 0,
        currency: 'USD',
        status: 'paid',
        rawEvent: { devStub: true, note: 'PAYMENTS_DEV_STUB bypass' },
      },
    });
  });
  return now;
};

export const billingCheckoutRoute = async (
  req: FastifyRequest,
  reply: FastifyReply,
): Promise<void> => {
  const authUser = (req as any).authUser;
  if (!authUser?.id) {
    reply.code(401).send({ error: 'Authentication required' });
    return;
  }

  const userRow = await prisma.user.findUnique({
    where: { id: authUser.id },
    select: { id: true, email: true, name: true, paidAt: true },
  });
  if (!userRow) {
    reply.code(404).send({ error: 'User not found' });
    return;
  }

  if (userRow.paidAt) {
    reply.code(409).send({ error: 'Already paid', paidAt: userRow.paidAt.toISOString() });
    return;
  }

  // ── Dev: always stub, no Dodo call — hard-gated by NODE_ENV ──
  if (!isDodoEnabled()) {
    const paidAt = await markPaidStub(userRow.id);
    log.info(`[DEV-STUB] Marked user ${userRow.email} as paid without Dodo (NODE_ENV=${process.env.NODE_ENV})`);
    reply.send({ devPaid: true, paidAt: paidAt.toISOString() });
    return;
  }

  // ── Prod: real Dodo flow ──
  const productId = process.env.DODO_PRODUCT_ID;
  if (!productId) {
    log.error('DODO_PRODUCT_ID not set — cannot create checkout session');
    reply.code(500).send({ error: 'Payments not configured' });
    return;
  }

  try {
    const session = await createDodoCheckoutSession({
      productId,
      customerEmail: userRow.email,
      customerName: userRow.name ?? undefined,
      metadata: { cruxUserId: userRow.id },
      returnUrl: `${getFrontendOrigin()}/settings/billing?status=returning`,
    });
    log.info(`Created Dodo checkout for ${userRow.email} (paymentId=${session.paymentId})`);
    reply.send({ checkoutUrl: session.checkoutUrl });
  } catch (err) {
    log.error('Checkout creation failed:', (err as Error)?.message || err);
    reply.code(502).send({ error: 'Could not create checkout session' });
  }
};
