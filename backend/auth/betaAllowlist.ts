// auth/betaAllowlist.ts
// Closed-beta gate: only emails listed in BETA_ALLOWED_EMAILS (CSV) may sign up
// or sign in. Empty/unset env var leaves the gate fully OPEN — used to disable
// enforcement post-beta without a code change.
import { createLogger } from '../utils/logger.js';

const log = createLogger('BETA_ALLOWLIST');

const parseAllowlist = (): Set<string> => {
  const raw = process.env.BETA_ALLOWED_EMAILS;
  if (!raw || !raw.trim()) {
    log.warn('BETA_ALLOWED_EMAILS is unset - allowlist gate OPEN (any email accepted). Set on Render to enforce closed beta.');
    return new Set();
  }
  const emails = raw.split(',').map((e) => e.trim().toLowerCase()).filter(Boolean);
  log.info(`Beta allowlist active with ${emails.length} email(s)`);
  return new Set(emails);
};

const allowlist = parseAllowlist();

export const isAllowlistEnforced = (): boolean => allowlist.size > 0;

export const isEmailAllowed = (email: string | undefined | null): boolean => {
  if (!isAllowlistEnforced()) return true;
  if (!email || typeof email !== 'string') return false;
  return allowlist.has(email.toLowerCase().trim());
};
