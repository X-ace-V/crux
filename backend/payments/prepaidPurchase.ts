import { prisma } from '../lib/prisma.js';

type PrismaTransaction = Omit<
  typeof prisma,
  '$connect' | '$disconnect' | '$on' | '$transaction' | '$use' | '$extends'
>;

export const normalizePurchaseEmail = (email: string): string => email.toLowerCase().trim();

interface LandingPaymentInput {
  email: string;
  paymentId: string;
  amount: number;
  currency: string;
  invoiceUrl?: string | null;
  rawEvent: unknown;
}

export const applyLandingPaymentSucceeded = async (
  tx: PrismaTransaction,
  input: LandingPaymentInput,
): Promise<{ applied: 'paid' | 'claimed'; userId?: string; email: string }> => {
  const email = normalizePurchaseEmail(input.email);
  const now = new Date();

  const user = await tx.user.findUnique({
    where: { email },
    select: { id: true, paidAt: true },
  });

  if (user) {
    await tx.payment.upsert({
      where: { dodoOrderId: input.paymentId },
      create: {
        userId: user.id,
        dodoOrderId: input.paymentId,
        amount: input.amount,
        currency: input.currency,
        status: 'paid',
        invoiceUrl: input.invoiceUrl ?? null,
        rawEvent: input.rawEvent as any,
      },
      update: {
        status: 'paid',
        invoiceUrl: input.invoiceUrl ?? undefined,
        rawEvent: input.rawEvent as any,
      },
    });

    if (!user.paidAt) {
      await tx.user.update({
        where: { id: user.id },
        data: { paidAt: now },
      });
    }

    await tx.prepaidPurchase.upsert({
      where: { email },
      create: {
        email,
        dodoPaymentId: input.paymentId,
        amount: input.amount,
        currency: input.currency,
        status: 'claimed',
        invoiceUrl: input.invoiceUrl ?? null,
        rawEvent: input.rawEvent as any,
        claimedUserId: user.id,
        claimedAt: now,
      },
      update: {
        dodoPaymentId: input.paymentId,
        amount: input.amount,
        currency: input.currency,
        status: 'claimed',
        invoiceUrl: input.invoiceUrl ?? undefined,
        rawEvent: input.rawEvent as any,
        claimedUserId: user.id,
        claimedAt: now,
      },
    });

    return { applied: 'claimed', userId: user.id, email };
  }

  await tx.prepaidPurchase.upsert({
    where: { email },
    create: {
      email,
      dodoPaymentId: input.paymentId,
      amount: input.amount,
      currency: input.currency,
      status: 'paid',
      invoiceUrl: input.invoiceUrl ?? null,
      rawEvent: input.rawEvent as any,
    },
    update: {
      dodoPaymentId: input.paymentId,
      amount: input.amount,
      currency: input.currency,
      status: 'paid',
      invoiceUrl: input.invoiceUrl ?? undefined,
      rawEvent: input.rawEvent as any,
    },
  });

  return { applied: 'paid', email };
};

export const applyLandingPaymentReversal = async (
  tx: PrismaTransaction,
  paymentId: string,
  status: 'refunded' | 'disputed',
  rawEvent: unknown,
): Promise<{ applied: 'refunded' | 'disputed'; email: string } | null> => {
  const purchase = await tx.prepaidPurchase.findUnique({
    where: { dodoPaymentId: paymentId },
  });

  if (!purchase) return null;

  await tx.prepaidPurchase.update({
    where: { id: purchase.id },
    data: {
      status,
      rawEvent: rawEvent as any,
    },
  });

  if (purchase.claimedUserId) {
    // Flip this charge away from 'paid' BEFORE checking for other live charges,
    // so the remaining-paid lookup can't count the charge being reversed.
    await tx.payment.updateMany({
      where: { dodoOrderId: paymentId },
      data: {
        status,
        rawEvent: rawEvent as any,
      },
    });
    // Only revoke access when this was the user's last still-paid charge. A
    // user who paid twice and reverses one keeps access on the other. Mirrors
    // the guard in webhook.ts's Payment branch.
    const remainingPaid = await tx.payment.findFirst({
      where: { userId: purchase.claimedUserId, status: 'paid' },
    });
    if (!remainingPaid) {
      await tx.user.update({
        where: { id: purchase.claimedUserId },
        data: { paidAt: null },
      });
    }
  }

  return { applied: status, email: purchase.email };
};

export const claimPrepaidPurchaseForUser = async (
  userId: string,
  email: string,
): Promise<{ claimed: boolean; paymentId?: string }> => {
  const normalizedEmail = normalizePurchaseEmail(email);
  const now = new Date();

  return prisma.$transaction(async (tx) => {
    const purchase = await tx.prepaidPurchase.findUnique({
      where: { email: normalizedEmail },
    });

    if (
      !purchase ||
      purchase.status !== 'paid' ||
      purchase.claimedUserId ||
      !purchase.dodoPaymentId
    ) {
      return { claimed: false };
    }

    await tx.payment.upsert({
      where: { dodoOrderId: purchase.dodoPaymentId },
      create: {
        userId,
        dodoOrderId: purchase.dodoPaymentId,
        amount: purchase.amount,
        currency: purchase.currency,
        status: 'paid',
        invoiceUrl: purchase.invoiceUrl,
        rawEvent: purchase.rawEvent as any,
      },
      update: {
        userId,
        status: 'paid',
        invoiceUrl: purchase.invoiceUrl ?? undefined,
        rawEvent: purchase.rawEvent as any,
      },
    });

    await tx.user.update({
      where: { id: userId },
      data: { paidAt: now },
    });

    await tx.prepaidPurchase.update({
      where: { id: purchase.id },
      data: {
        status: 'claimed',
        claimedUserId: userId,
        claimedAt: now,
      },
    });

    return { claimed: true, paymentId: purchase.dodoPaymentId };
  });
};
