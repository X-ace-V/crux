// services/email/purchaseConfirmation.ts
// Delivers the one-time "thank you for your purchase" email exactly once per
// Dodo payment, with a bounded background retry. Backed by the
// PurchaseConfirmationEmail table (one row per paymentId).
//
// Design:
//   - Everything here runs AFTER the payment transaction has committed. Nothing
//     in this module touches that transaction, so a missing table, a DB hiccup,
//     or a dead SMTP server can only ever cost an email, never a payment.
//   - recordAndSendPurchaseConfirmation() upserts the tracking row (idempotent
//     on paymentId) and then sends. The row flips to 'sent' only on a confirmed
//     successful send, so an unmarked 'pending' row is precisely "paid but not
//     yet emailed" = the retry queue.
//   - The worker sweeps pending rows on an interval and retries up to
//     MAX_ATTEMPTS, then parks the row as 'failed'. Every path swallows its own
//     errors: a mail failure can never crash the process or fail a webhook.

import { prisma } from '../../lib/prisma.js';
import { sendPurchaseConfirmationEmail } from './mailer.js';
import { createLogger } from '../../utils/logger.js';

const log = createLogger('PURCHASE-CONFIRM');

// At most 3 send attempts per purchase (the immediate post-commit send is
// attempt #1; the sweep supplies the remaining retries).
const MAX_ATTEMPTS = 3;
// Delay the first sweep so startup isn't blocked (mirrors authGc).
const STARTUP_DELAY_MS = 90_000;
// How often the retry sweep runs.
const SWEEP_INTERVAL_MS = 5 * 60 * 1000;
// Minimum gap between attempts on a single row, so a row that just failed its
// immediate send isn't retried by the very next sweep tick.
const RETRY_GAP_MS = 5 * 60 * 1000;
// Safety cap on rows processed per sweep, so a backlog can't stall the loop.
const SWEEP_BATCH = 100;

interface ConfirmationInput {
  paymentId: string;
  email: string;
  invoiceUrl?: string | null;
}

// Public entry point, called right AFTER a payment commits. Persists the
// tracking row (idempotent) then sends immediately. Never throws — a failure
// here leaves a 'pending' row that the sweep will retry.
export const recordAndSendPurchaseConfirmation = async (
  input: ConfirmationInput,
): Promise<void> => {
  const email = input.email?.trim().toLowerCase();
  if (!input.paymentId || !email) return;

  try {
    await prisma.purchaseConfirmationEmail.upsert({
      where: { paymentId: input.paymentId },
      create: {
        paymentId: input.paymentId,
        email,
        invoiceUrl: input.invoiceUrl ?? null,
      },
      update: {
        // `?? undefined` => a missing invoice never overwrites one we already
        // have; a present invoice backfills a row created without one. status
        // and attempts are left untouched so we never re-send or lose progress.
        invoiceUrl: input.invoiceUrl ?? undefined,
      },
    });
  } catch (err) {
    // e.g. table not migrated yet, or DB unreachable. The payment already
    // succeeded; just skip the email rather than let anything bubble up.
    log.error(
      `Could not record confirmation for ${input.paymentId}:`,
      (err as Error)?.message || err,
    );
    return;
  }

  await attemptSend(input.paymentId);
};

// Load a tracked row and try to send it. Marks 'sent' only on confirmed
// success. Never throws. Used by both the immediate send and the retry sweep.
const attemptSend = async (paymentId: string): Promise<void> => {
  try {
    const row = await prisma.purchaseConfirmationEmail.findUnique({
      where: { paymentId },
    });
    if (!row) return;
    if (row.status === 'sent') return;          // already delivered
    if (row.attempts >= MAX_ATTEMPTS) return;   // gave up already

    // Reserve the attempt BEFORE sending: if the process dies mid-send, the
    // attempt still counts against the budget (no infinite retry) and the next
    // sweep is spaced correctly off lastAttemptAt.
    const attempts = row.attempts + 1;
    await prisma.purchaseConfirmationEmail.update({
      where: { paymentId },
      data: { attempts, lastAttemptAt: new Date() },
    });

    try {
      await sendPurchaseConfirmationEmail(row.email, { invoiceUrl: row.invoiceUrl });
      await prisma.purchaseConfirmationEmail.update({
        where: { paymentId },
        data: { status: 'sent', sentAt: new Date() },
      });
      log.info(`Confirmation sent for payment ${paymentId} (attempt ${attempts}/${MAX_ATTEMPTS})`);
    } catch (err) {
      const giveUp = attempts >= MAX_ATTEMPTS;
      // Leave 'pending' so the sweep retries; park as 'failed' once exhausted.
      await prisma.purchaseConfirmationEmail
        .update({ where: { paymentId }, data: { status: giveUp ? 'failed' : 'pending' } })
        .catch(() => {});
      log.warn(
        `Confirmation send failed for payment ${paymentId} (attempt ${attempts}/${MAX_ATTEMPTS})` +
          (giveUp ? ' - giving up' : ' - will retry') +
          `: ${(err as Error)?.message || err}`,
      );
    }
  } catch (err) {
    // DB unreachable or similar. Swallow: the sweep will pick this row up again.
    log.error(`attemptSend error for ${paymentId}:`, (err as Error)?.message || err);
  }
};

let sweepInFlight = false;

const sweep = async (): Promise<void> => {
  // Overlap guard: never stack concurrent sweeps.
  if (sweepInFlight) return;
  sweepInFlight = true;
  try {
    const cutoff = new Date(Date.now() - RETRY_GAP_MS);
    const pending = await prisma.purchaseConfirmationEmail.findMany({
      where: {
        status: 'pending',
        attempts: { lt: MAX_ATTEMPTS },
        OR: [{ lastAttemptAt: null }, { lastAttemptAt: { lt: cutoff } }],
      },
      select: { paymentId: true },
      take: SWEEP_BATCH,
    });
    if (pending.length) {
      log.info(`Retrying ${pending.length} pending confirmation email(s)`);
      // Sequential so a burst of retries doesn't hammer SMTP all at once.
      for (const { paymentId } of pending) {
        await attemptSend(paymentId);
      }
    }
  } catch (err) {
    // Transient DB hiccups shouldn't kill the process; the next tick retries.
    log.error('Confirmation sweep failed:', (err as Error)?.message || err);
  } finally {
    sweepInFlight = false;
  }
};

let startupTimer: NodeJS.Timeout | null = null;
let intervalTimer: NodeJS.Timeout | null = null;

export const startPurchaseConfirmationWorker = (): void => {
  log.debug(
    `Scheduled - first sweep in ${STARTUP_DELAY_MS / 1000}s, then every ${SWEEP_INTERVAL_MS / 1000}s`,
  );
  startupTimer = setTimeout(() => {
    void sweep();
    intervalTimer = setInterval(() => void sweep(), SWEEP_INTERVAL_MS);
    intervalTimer.unref(); // don't hold the event loop open during shutdown
  }, STARTUP_DELAY_MS);
  startupTimer.unref();
};

export const stopPurchaseConfirmationWorker = (): void => {
  if (startupTimer) {
    clearTimeout(startupTimer);
    startupTimer = null;
  }
  if (intervalTimer) {
    clearInterval(intervalTimer);
    intervalTimer = null;
  }
};
