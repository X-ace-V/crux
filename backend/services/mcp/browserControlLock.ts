// services/mcp/browserControlLock.ts
// Coordinates browser control between the desktop app and browser extension.

import { createLogger } from '../../utils/logger.js';

export type BrowserControlOwner = 'desktop' | 'extension';

export interface BrowserControlLock {
  owner: BrowserControlOwner;
  sessionId: string;
  requestId?: string;
  label: string;
  acquiredAt: number;
  lastSeenAt: number;
}

type AcquireInput = {
  owner: BrowserControlOwner;
  sessionId: string;
  requestId?: string;
  label?: string;
};

type AcquireResult =
  | { ok: true; lock: BrowserControlLock }
  | { ok: false; lock: BrowserControlLock; message: string };

const log = createLogger('BROWSER_LOCK');

const BROWSER_LOCK_TTL_MS = 90_000;

let currentLock: BrowserControlLock | null = null;

const now = () => Date.now();

const defaultLabel = (owner: BrowserControlOwner): string =>
  owner === 'extension' ? 'Chrome extension' : 'desktop app';

const isExpired = (lock: BrowserControlLock): boolean =>
  now() - lock.lastSeenAt > BROWSER_LOCK_TTL_MS;

const normalizeLabel = (input: AcquireInput): string =>
  input.label || defaultLabel(input.owner);

const conflictMessage = (lock: BrowserControlLock, requester: BrowserControlOwner): string => {
  if (lock.owner === 'extension' && requester === 'desktop') {
    return 'Chrome is currently being used by the extension. Stop that session to use it here.';
  }
  if (lock.owner === 'desktop' && requester === 'extension') {
    return 'Chrome is currently being used by the desktop app. Stop that request to use it here.';
  }
  return `Chrome is currently being used by ${lock.label}. Stop that request to use it here.`;
};

export const getBrowserControlLock = (): BrowserControlLock | null => {
  if (currentLock && isExpired(currentLock)) {
    log.warn(`Expired stale browser lock from ${currentLock.label} (${currentLock.sessionId})`);
    currentLock = null;
  }
  return currentLock;
};

export const acquireBrowserControl = (input: AcquireInput): AcquireResult => {
  const existing = getBrowserControlLock();
  const timestamp = now();

  if (
    existing
    && (existing.owner !== input.owner || existing.sessionId !== input.sessionId)
  ) {
    return {
      ok: false,
      lock: existing,
      message: conflictMessage(existing, input.owner),
    };
  }

  currentLock = {
    owner: input.owner,
    sessionId: input.sessionId,
    requestId: input.requestId,
    label: normalizeLabel(input),
    acquiredAt: existing?.acquiredAt || timestamp,
    lastSeenAt: timestamp,
  };

  log.debug(`Browser lock acquired by ${currentLock.label} (${currentLock.sessionId})`);
  return { ok: true, lock: currentLock };
};

export const releaseBrowserControl = (
  owner: BrowserControlOwner,
  sessionId: string,
  requestId?: string,
): boolean => {
  const existing = getBrowserControlLock();
  if (!existing) return false;
  if (existing.owner !== owner || existing.sessionId !== sessionId) return false;
  if (requestId && existing.requestId && existing.requestId !== requestId) return false;

  log.debug(`Browser lock released by ${existing.label} (${existing.sessionId})`);
  currentLock = null;
  return true;
};

export const ensureBrowserControlAccess = (input: AcquireInput): AcquireResult => {
  const existing = getBrowserControlLock();
  if (!existing) {
    return acquireBrowserControl(input);
  }
  if (existing.owner === input.owner && existing.sessionId === input.sessionId) {
    existing.lastSeenAt = now();
    return { ok: true, lock: existing };
  }
  return {
    ok: false,
    lock: existing,
    message: conflictMessage(existing, input.owner),
  };
};

export const getBrowserBusyPayload = (input: AcquireResult & { ok: false }) => ({
  error: 'browser_busy',
  message: input.message,
  owner: input.lock.owner,
  sessionId: input.lock.sessionId,
  label: input.lock.label,
});
