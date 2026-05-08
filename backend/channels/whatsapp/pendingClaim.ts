// channels/whatsapp/pendingClaim.ts
//
// Holds the "next inbound WhatsApp message should be auto-linked to this Crux user"
// claim that the WhatsApp /connect endpoint registers. Replaces the previous
// `(whatsappAdapter as any).pendingCruxUserId` monkey-patch which had no TTL,
// no conflict handling, and could be silently overwritten.
//
// Security model:
//   - Single global slot — only one Crux user can be pending at a time
//   - 5-minute TTL — stale claims auto-expire so a forgotten click can't sit
//     forever waiting for an unrelated inbound message to hijack the account
//   - Atomic consume — read+clear in one step so two concurrent inbound
//     messages can't both link to the same Crux user
//   - Conflict rejection — if Crux user A has an active claim, Crux user B's
//     /connect call gets rejected instead of silently stealing A's slot

import { createLogger } from '../../utils/logger.js';

const log = createLogger('WHATSAPP_CLAIM');

const PENDING_CLAIM_TTL_MS = 5 * 60 * 1000;

interface WhatsAppPendingClaim {
  cruxUserId: string;
  expiresAt: number;
}

let currentClaim: WhatsAppPendingClaim | null = null;

const isExpired = (claim: WhatsAppPendingClaim): boolean => claim.expiresAt <= Date.now();

const sweepIfExpired = (): void => {
  if (currentClaim && isExpired(currentClaim)) {
    log.debug(`Pending claim for ${currentClaim.cruxUserId} expired`);
    currentClaim = null;
  }
};

export type SetPendingClaimResult =
  | { ok: true }
  | { ok: false; reason: 'conflict'; activeUntilMs: number };

/** Register a Crux user as pending. Refreshes TTL if the same user re-claims. */
export const setPendingClaim = (cruxUserId: string): SetPendingClaimResult => {
  sweepIfExpired();

  if (currentClaim && currentClaim.cruxUserId !== cruxUserId) {
    return { ok: false, reason: 'conflict', activeUntilMs: currentClaim.expiresAt };
  }

  currentClaim = { cruxUserId, expiresAt: Date.now() + PENDING_CLAIM_TTL_MS };
  log.debug(`Pending claim set for ${cruxUserId}, expires in ${PENDING_CLAIM_TTL_MS / 1000}s`);
  return { ok: true };
};

/** Atomic read-and-clear. Returns null if no live claim exists. */
export const consumePendingClaim = (): string | null => {
  sweepIfExpired();
  if (!currentClaim) return null;
  const cruxUserId = currentClaim.cruxUserId;
  currentClaim = null;
  return cruxUserId;
};

/**
 * Non-destructive peek — true if the live claim belongs to this Crux user.
 * The link/me endpoint uses this so the UI can show "Connected" right after
 * QR pairing succeeds, before the first inbound message has arrived to
 * actually materialise the channelLink row.
 */
export const hasPendingClaimFor = (cruxUserId: string): boolean => {
  sweepIfExpired();
  return currentClaim?.cruxUserId === cruxUserId;
};

/** Drop the claim if it belongs to the given Crux user. Used on disconnect. */
export const clearPendingClaimFor = (cruxUserId: string): void => {
  if (currentClaim?.cruxUserId === cruxUserId) {
    currentClaim = null;
  }
};
