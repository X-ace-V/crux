// channels/whatsapp/pendingClaim.ts
//
// Holds the "next inbound WhatsApp message at user X's bot should auto-link
// to user X" claim that the WhatsApp /connect endpoint registers. Now keyed
// per Crux user — each user has their own slot, since each user has their
// own WhatsApp adapter (their own phone pair).
//
// Security model:
//   - Per-user slot — User A's claim never blocks User B
//   - 5-minute TTL — stale claims auto-expire
//   - Atomic consume — read+clear in one step so two concurrent inbounds
//     can't both link to the same Crux user
//   - consume() takes the owning Crux user id (from the receiving adapter)
//     so a message at A's bot can only ever consume A's claim — eliminates
//     cross-bot link hijacking

import { createLogger } from '../../utils/logger.js';

const log = createLogger('WHATSAPP_CLAIM');

const PENDING_CLAIM_TTL_MS = 5 * 60 * 1000;

interface WhatsAppPendingClaim {
  expiresAt: number;
}

const claimsByUser = new Map<string, WhatsAppPendingClaim>();

const isExpired = (claim: WhatsAppPendingClaim): boolean => claim.expiresAt <= Date.now();

const sweepIfExpired = (cruxUserId: string): void => {
  const claim = claimsByUser.get(cruxUserId);
  if (claim && isExpired(claim)) {
    log.debug(`Pending claim for ${cruxUserId} expired`);
    claimsByUser.delete(cruxUserId);
  }
};

export type SetPendingClaimResult =
  | { ok: true }
  | { ok: false; reason: 'conflict'; activeUntilMs: number };

/** Register or refresh a Crux user's pending claim. Per-user slot, no conflict between users. */
export const setPendingClaim = (cruxUserId: string): SetPendingClaimResult => {
  sweepIfExpired(cruxUserId);
  claimsByUser.set(cruxUserId, { expiresAt: Date.now() + PENDING_CLAIM_TTL_MS });
  log.debug(`Pending claim set for ${cruxUserId}, expires in ${PENDING_CLAIM_TTL_MS / 1000}s`);
  return { ok: true };
};

/**
 * Atomic read-and-clear of the claim for the given Crux user. Returns the
 * cruxUserId if a live claim exists for them, null otherwise.
 *
 * The caller (channelRouter.CHANNEL_AUTH.whatsapp) MUST pass the owning user
 * id from the receiving adapter — this is what scopes the autolink to the
 * bot's owner and blocks cross-bot hijacking.
 */
export const consumePendingClaim = (cruxUserId: string): string | null => {
  sweepIfExpired(cruxUserId);
  const claim = claimsByUser.get(cruxUserId);
  if (!claim) return null;
  claimsByUser.delete(cruxUserId);
  return cruxUserId;
};

/**
 * Non-destructive peek — true if the live claim belongs to this Crux user.
 */
export const hasPendingClaimFor = (cruxUserId: string): boolean => {
  sweepIfExpired(cruxUserId);
  return claimsByUser.has(cruxUserId);
};

/** Drop the claim belonging to the given Crux user. Used on disconnect. */
export const clearPendingClaimFor = (cruxUserId: string): void => {
  claimsByUser.delete(cruxUserId);
};
