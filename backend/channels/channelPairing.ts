// channels/channelPairing.ts
// One-time pairing codes for the bot channels (Telegram, Discord). The desktop asks
// for a code, the owner sends `/pair <code>` to their own bot, and that sender
// becomes the only one the bot obeys. Codes are random (50 bits), live 10 minutes,
// work once, and burn after too many wrong guesses; each sender gets a few tries.

import crypto from 'crypto';

export type PairableChannel = 'telegram' | 'discord';

export const PAIRING_CODE_TTL_MS = 10 * 60 * 1000;
const CODE_LENGTH = 10;
// 32 symbols without look-alikes (0/O, 1/I), so 5 bits per character.
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const MAX_ATTEMPTS_PER_SENDER = 5;
const SENDER_WINDOW_MS = 10 * 60 * 1000;
export const MAX_FAILURES_PER_CODE = 20;

interface PendingCode {
  code: string;
  expiresAt: number;
  failures: number;
}

const pending = new Map<PairableChannel, PendingCode>();
const attempts = new Map<string, number[]>();

const randomCode = (): string => {
  const bytes = crypto.randomBytes(CODE_LENGTH);
  let out = '';
  for (const b of bytes) out += ALPHABET[b & 31];
  return out;
};

/** New code for this channel; replaces any earlier one. */
export const createPairingCode = (channel: PairableChannel): { code: string; expiresAt: number } => {
  const entry = { code: randomCode(), expiresAt: Date.now() + PAIRING_CODE_TTL_MS, failures: 0 };
  pending.set(channel, entry);
  return { code: entry.code, expiresAt: entry.expiresAt };
};

export const clearPairingCode = (channel: PairableChannel): void => {
  pending.delete(channel);
};

export type PairingResult = 'paired' | 'invalid' | 'rate_limited';

/** Check `input` from `senderId`. 'paired' consumes the code. */
export const redeemPairingCode = (channel: PairableChannel, senderId: string, input: string): PairingResult => {
  const now = Date.now();
  const key = `${channel}:${senderId}`;
  const recent = (attempts.get(key) ?? []).filter((t) => now - t < SENDER_WINDOW_MS);
  if (recent.length >= MAX_ATTEMPTS_PER_SENDER) {
    attempts.set(key, recent);
    return 'rate_limited';
  }
  recent.push(now);
  attempts.set(key, recent);

  const entry = pending.get(channel);
  if (!entry || entry.expiresAt <= now) {
    pending.delete(channel);
    return 'invalid';
  }
  const given = Buffer.from(input.toUpperCase().replace(/[\s-]/g, ''));
  const want = Buffer.from(entry.code);
  if (given.length !== want.length || !crypto.timingSafeEqual(given, want)) {
    entry.failures += 1;
    if (entry.failures >= MAX_FAILURES_PER_CODE) pending.delete(channel);
    return 'invalid';
  }
  pending.delete(channel);
  attempts.delete(key);
  return 'paired';
};

/** `/pair CODE` or `/start CODE` (Telegram deep links send `/start <payload>`). */
export const parsePairCommand = (text: string): string | null => {
  const m = /^\/(?:pair|start)(?:@\w+)?\s+(\S[\S ]*)$/i.exec(text.trim());
  return m ? m[1].trim() : null;
};
