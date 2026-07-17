// payments/webhook.ts
// POST /api/billing/webhooks/dodo — Dodo posts every payment event here.
// This handler is the ONLY thing that flips User.paidAt — not the frontend,
// not the return URL, not the checkout response. That property is what
// makes the system tamper-proof: a user cannot upgrade themselves by
// hitting any crafted request from the client.
//
// Safety guarantees (in order):
//   1. HMAC signature verified before we even parse the body. A forged
//      request can't get past step 1.
//   2. Timestamp replay window enforced (±5min) — a captured real webhook
//      can't be re-sent days later to double-issue.
//   3. Idempotency via WebhookEvent(eventId) UNIQUE constraint. Dodo retries
//      for up to 72h; the INSERT is the first operation inside the
//      transaction, so a duplicate event triggers a rollback-cheap early-exit.
//   4. All state writes (Payment row + User.paidAt) happen in a single
//      Prisma transaction. A partial failure rolls back cleanly and Dodo
//      retries.
//
// Auth: no session cookie, no bearer token. Authentication IS the HMAC.
// Must be added to shouldRequireApiAuth's exempt list in server-hosted.ts.

import type { FastifyRequest, FastifyReply } from 'fastify';
import { prisma } from '../lib/prisma.js';
import { verifyDodoWebhookSignature } from './dodoClient.js';
import {
  applyLandingPaymentReversal,
  applyLandingPaymentSucceeded,
  normalizePurchaseEmail,
} from './prepaidPurchase.js';
import { recordAndSendPurchaseConfirmation } from '../services/email/purchaseConfirmation.js';
import { createLogger } from '../utils/logger.js';

const log = createLogger('BILLING-WEBHOOK');

// Dodo event type catalogue we care about. Anything else is ack'd with 200
// so Dodo stops retrying, but no state changes.
const EVENT_PAYMENT_SUCCEEDED = 'payment.succeeded';
const EVENT_PAYMENT_FAILED = 'payment.failed';
const EVENT_PAYMENT_CANCELLED = 'payment.cancelled';
const EVENT_REFUND_SUCCEEDED = 'refund.succeeded';
const EVENT_DISPUTE_OPENED = 'dispute.opened';
// Chargeback resolved in the merchant's favor — the charge stands, so access
// must be re-granted. Dodo emits `dispute.won` for this outcome.
const EVENT_DISPUTE_WON = 'dispute.won';

interface DodoEventEnvelope {
  type: string;
  data: {
    payload_type?: string;
    payment_id?: string;
    // Present on payments created via a checkout session — links the payment
    // back to the session id the landing flow is keyed on.
    checkout_session_id?: string;
    status?: string;
    total_amount?: number;
    currency?: string;
    invoice_url?: string;
    metadata?: Record<string, string>;
    customer?: { email?: string };
  };
}

export const billingWebhookRoute = async (
  req: FastifyRequest,
  reply: FastifyReply,
): Promise<void> => {
  // ── 1. HMAC verification (must see the exact raw bytes Dodo signed) ──
  const webhookId = req.headers['webhook-id'];
  const webhookTimestamp = req.headers['webhook-timestamp'];
  const webhookSignature = req.headers['webhook-signature'];

  if (
    typeof webhookId !== 'string' ||
    typeof webhookTimestamp !== 'string' ||
    typeof webhookSignature !== 'string'
  ) {
    reply.code(400).send({ error: 'Missing webhook headers' });
    return;
  }

  // HMAC must be verified against the exact bytes Dodo signed, not a
  // re-serialization of the parsed body (whitespace/key-order/unicode drift
  // would break verification). server-hosted.ts stashes the raw request
  // string on `req.rawBody` for this route; fall back to re-stringifying only
  // if the capture is somehow absent.
  const capturedRaw = (req as unknown as { rawBody?: string }).rawBody;
  const rawBody =
    typeof capturedRaw === 'string'
      ? capturedRaw
      : typeof req.body === 'string'
        ? req.body
        : JSON.stringify(req.body);

  const ok = verifyDodoWebhookSignature({
    id: webhookId,
    timestamp: webhookTimestamp,
    signatureHeader: webhookSignature,
    rawBody,
  });
  if (!ok) {
    log.warn(`Webhook signature verification failed for id=${webhookId}`);
    reply.code(401).send({ error: 'Invalid signature' });
    return;
  }

  const event = (typeof req.body === 'string' ? JSON.parse(req.body) : req.body) as DodoEventEnvelope;
  if (!event?.type) {
    reply.code(400).send({ error: 'Missing event.type' });
    return;
  }

  // ── 2. Idempotent transaction ──
  try {
    const result = await prisma.$transaction(async (tx) => {
      // First operation — UNIQUE violation here means we already processed
      // this exact webhook delivery and should bail cleanly.
      try {
        await tx.webhookEvent.create({
          data: { eventId: webhookId, eventType: event.type },
        });
      } catch (err: any) {
        if (err?.code === 'P2002') {
          // Prisma unique constraint violation — idempotent success
          return { duplicate: true };
        }
        throw err;
      }

      const data = event.data ?? {};
      const paymentId = data.payment_id;
      const userId = data.metadata?.cruxUserId;
      const landingEmail = data.metadata?.landingEmail || data.customer?.email;

      if (event.type === EVENT_PAYMENT_SUCCEEDED) {
        if (!paymentId) {
          log.warn(`payment.succeeded missing paymentId`);
          return { skipped: true, reason: 'missing_fields' };
        }

        if (!userId && landingEmail) {
          return applyLandingPaymentSucceeded(tx, {
            email: normalizePurchaseEmail(landingEmail),
            paymentId,
            amount: data.total_amount ?? 0,
            currency: data.currency ?? 'USD',
            invoiceUrl: data.invoice_url ?? null,
            rawEvent: event,
          });
        }

        if (!userId) {
          log.warn(`payment.succeeded missing metadata.cruxUserId or landingEmail`);
          return { skipped: true, reason: 'missing_owner' };
        }

        // Defensive: confirm the user still exists (protects against deleted
        // accounts between checkout and webhook delivery)
        const user = await tx.user.findUnique({ where: { id: userId } });
        if (!user) {
          log.warn(`payment.succeeded for deleted user ${userId} - ignoring`);
          return { skipped: true, reason: 'user_deleted' };
        }

        // Upsert the Payment row (the webhook may be retried after a partial
        // failure that inserted the WebhookEvent but not the Payment; we
        // also defend against Dodo sending two slightly different events
        // for the same underlying payment_id).
        await tx.payment.upsert({
          where: { dodoOrderId: paymentId },
          create: {
            userId,
            dodoOrderId: paymentId,
            amount: data.total_amount ?? 0,
            currency: data.currency ?? 'USD',
            status: 'paid',
            invoiceUrl: data.invoice_url ?? null,
            rawEvent: event as any,
          },
          update: {
            status: 'paid',
            invoiceUrl: data.invoice_url ?? undefined,
            rawEvent: event as any,
          },
        });

        // Only flip paidAt if it's not already set — a user who already
        // paid and paid a second time (e.g. test + live) should not have
        // their original purchase date bumped.
        if (!user.paidAt) {
          await tx.user.update({
            where: { id: userId },
            data: { paidAt: new Date() },
          });
        }
        // email is returned so the confirmation send can run AFTER commit.
        return { applied: 'paid', userId, email: user.email };
      }

      // Failed/cancelled payment: record it on the landing prepaid row so the
      // site's /status poll can stop immediately and tell the buyer instead of
      // spinning until timeout. Guarded to 'checkout_created' so a stale or
      // out-of-order failure event can never downgrade a purchase the
      // succeeded webhook already marked paid/claimed. (In-app checkouts need
      // nothing here: their Payment row + User.paidAt only ever appear on
      // success, so a failure is already a no-op for them.)
      if (event.type === EVENT_PAYMENT_FAILED || event.type === EVENT_PAYMENT_CANCELLED) {
        if (!paymentId) {
          return { skipped: true, reason: 'missing_payment_id' };
        }
        const newStatus = event.type === EVENT_PAYMENT_FAILED ? 'failed' : 'cancelled';
        // Checkout-session purchases mint their payment id at pay time, so the
        // pending landing row doesn't hold it yet — match on the payment's
        // checkout_session_id (verified present on session payments), with the
        // OTP-verified landing email as fallback (landing events only: in-app
        // failures carry cruxUserId and must never flip a same-email landing
        // row). The dodoPaymentId match keeps legacy in-flight checkouts
        // working. In-app sessions never create prepaid rows, so their session
        // ids can't match anything here.
        const updated = await tx.prepaidPurchase.updateMany({
          where: {
            status: 'checkout_created',
            OR: [
              { dodoPaymentId: paymentId },
              ...(data.checkout_session_id
                ? [{ checkoutSessionId: data.checkout_session_id }]
                : []),
              ...(!userId && landingEmail
                ? [{ email: normalizePurchaseEmail(landingEmail) }]
                : []),
            ],
          },
          data: { status: newStatus, rawEvent: event as any },
        });
        return updated.count > 0
          ? { applied: newStatus }
          : { skipped: true, reason: 'no_pending_prepaid_row' };
      }

      // Refund/dispute: policy is "paid forever for v1", so the user's money
      // coming back via chargeback is the one case we still revoke — they
      // effectively didn't pay. Refunds we initiate ourselves also land here.
      if (event.type === EVENT_REFUND_SUCCEEDED || event.type === EVENT_DISPUTE_OPENED) {
        if (!paymentId) {
          return { skipped: true, reason: 'missing_payment_id' };
        }
        const newStatus = event.type === EVENT_REFUND_SUCCEEDED ? 'refunded' : 'disputed';
        const existing = await tx.payment.findUnique({ where: { dodoOrderId: paymentId } });
        if (existing) {
          await tx.payment.update({
            where: { dodoOrderId: paymentId },
            data: { status: newStatus, rawEvent: event as any },
          });
          // Only revoke access when this was the user's LAST still-paid charge.
          // A user who paid twice and gets one charge refunded/disputed remains
          // paid on the other; clearing paidAt unconditionally would lock them
          // out. This payment was just flipped away from 'paid' above, so it is
          // excluded from the check.
          const remainingPaid = await tx.payment.findFirst({
            where: { userId: existing.userId, status: 'paid' },
          });
          if (!remainingPaid) {
            await tx.user.update({
              where: { id: existing.userId },
              data: { paidAt: null },
            });
          }
        }
        const landingReversal = await applyLandingPaymentReversal(tx, paymentId, newStatus, event);
        if (landingReversal && !existing) return landingReversal;
        return { applied: newStatus };
      }

      // Dispute resolved in the merchant's favor: the charge stands. Restore the
      // Payment to 'paid' and re-grant access (dispute.opened previously revoked
      // it). Without this, a customer who wins their chargeback stays locked out
      // forever because no other event ever re-sets paidAt.
      if (event.type === EVENT_DISPUTE_WON) {
        if (!paymentId) {
          return { skipped: true, reason: 'missing_payment_id' };
        }
        const existing = await tx.payment.findUnique({ where: { dodoOrderId: paymentId } });
        if (existing) {
          await tx.payment.update({
            where: { dodoOrderId: paymentId },
            data: { status: 'paid', rawEvent: event as any },
          });
          // Re-grant only if the user still holds a valid paid Payment (this one
          // now qualifies) and isn't already flagged paid from another charge.
          const user = await tx.user.findUnique({
            where: { id: existing.userId },
            select: { paidAt: true },
          });
          if (user && !user.paidAt) {
            const stillPaid = await tx.payment.findFirst({
              where: { userId: existing.userId, status: 'paid' },
            });
            if (stillPaid) {
              await tx.user.update({
                where: { id: existing.userId },
                data: { paidAt: new Date() },
              });
            }
          }
        }
        return { applied: 'dispute_won' };
      }

      // Any other event type: acknowledge so Dodo stops retrying but no state change.
      return { ignored: event.type };
    });

    log.info(`Processed webhook id=${webhookId} type=${event.type} ${JSON.stringify(result)}`);

    // Send the confirmation email OUTSIDE the transaction so nothing about the
    // email (missing table, dead SMTP, slow send) can roll back the payment or
    // force a Dodo retry. Only on a fresh paid/claimed result (never on
    // duplicates, refunds, or disputes). Fire-and-forget: recordAndSend never
    // throws and leaves a retryable row on failure.
    const outcome = result as { applied?: string; email?: string } | undefined;
    const paymentId = event.data?.payment_id;
    const email = outcome?.email || event.data?.metadata?.landingEmail || event.data?.customer?.email;
    if (
      paymentId &&
      email &&
      (outcome?.applied === 'paid' || outcome?.applied === 'claimed')
    ) {
      void recordAndSendPurchaseConfirmation({
        paymentId,
        email,
        invoiceUrl: event.data?.invoice_url ?? null,
      });
    }

    reply.code(200).send({ ok: true });
  } catch (err) {
    log.error(`Webhook processing failed for id=${webhookId}:`, (err as Error)?.message || err);
    // Return 500 so Dodo retries — we DO want the retry here because the
    // transaction rolled back and no state is stale.
    reply.code(500).send({ error: 'Processing failed, retry' });
  }
};
