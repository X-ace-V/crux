// lib/pairing.ts
// Client-side of the desktop pairing handshake. See backend/routes/pair.ts
// for the server flow. The extension:
//   1. POSTs /api/pair/start to get a fresh pairingId.
//   2. Opens crux://pair?id=<id> in a throwaway tab so the OS routes it to
//      the desktop app.
//   3. Polls /api/pair/poll?id=<id> every second until the desktop mints a
//      token (or until the 5-minute deadline passes).
//
// The deep link cannot return a value directly, so polling is how we bridge
// the gap. Aborts cleanly when the user cancels.

import { HOSTED_URL } from './constants';

const POLL_INTERVAL_MS = 1000;
const MAX_POLL_DURATION_MS = 5 * 60 * 1000;
const DEEP_LINK_TAB_CLOSE_DELAY_MS = 400;

interface PairingStartResponse {
  pairingId: string;
  expiresInSec: number;
}

interface PairingUser {
  id: string;
  email: string;
  name: string;
  slug: string;
}

interface PairingPollPending {
  status: 'pending';
}

interface PairingPollComplete {
  status: 'complete';
  token: string;
  user?: PairingUser;
}

type PairingPollResponse = PairingPollPending | PairingPollComplete;

export interface PairingResult {
  token: string;
  user?: PairingUser;
}

export class PairingCancelledError extends Error {
  constructor() {
    super('Pairing cancelled');
    this.name = 'PairingCancelledError';
  }
}

export class PairingTimeoutError extends Error {
  constructor() {
    super("Pairing timed out — try 'Already using Crux?' again");
    this.name = 'PairingTimeoutError';
  }
}

const chromeTabs = (): any | null => (globalThis as any).chrome?.tabs || null;

const openPairingDeepLink = (pairingId: string): void => {
  const url = `crux://pair?id=${encodeURIComponent(pairingId)}`;
  const tabs = chromeTabs();
  if (tabs?.create) {
    try {
      tabs.create({ url, active: false }, (tab: any) => {
        // OS takes over; the tab itself is empty — close it so the user
        // isn't left with a stranded blank tab if the app isn't installed.
        if (tab?.id != null) {
          setTimeout(() => {
            try { tabs.remove(tab.id); } catch { /* already gone */ }
          }, DEEP_LINK_TAB_CLOSE_DELAY_MS);
        }
      });
      return;
    } catch { /* fall through */ }
  }
  try { window.open(url, '_blank'); } catch { /* best effort */ }
};

const sleep = (ms: number, signal: AbortSignal): Promise<void> =>
  new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new PairingCancelledError());
    };
    if (signal.aborted) return onAbort();
    signal.addEventListener('abort', onAbort, { once: true });
  });

/**
 * Run the full pairing handshake. Resolves with the extension's fresh JWT
 * once the desktop completes. Rejects on cancel, timeout, or network error.
 * Caller owns the AbortController so they can wire a Cancel button.
 */
export const runPairing = async (signal: AbortSignal): Promise<PairingResult> => {
  // Fastify's default JSON parser rejects empty bodies when Content-Type is
  // application/json, so we send `{}` even though the route doesn't read it.
  const startRes = await fetch(`${HOSTED_URL}/api/pair/start`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{}',
  });
  if (!startRes.ok) {
    throw new Error(`Could not start pairing (HTTP ${startRes.status})`);
  }
  const start = (await startRes.json()) as PairingStartResponse;
  const { pairingId } = start;

  openPairingDeepLink(pairingId);

  const deadline = Date.now() + MAX_POLL_DURATION_MS;
  while (Date.now() < deadline) {
    if (signal.aborted) throw new PairingCancelledError();
    await sleep(POLL_INTERVAL_MS, signal);

    const pollRes = await fetch(
      `${HOSTED_URL}/api/pair/poll?id=${encodeURIComponent(pairingId)}`,
    );
    if (pollRes.status === 404) {
      // Pairing record expired or never existed. Don't keep polling a dead id.
      throw new Error('Pairing expired — try again');
    }
    if (!pollRes.ok) continue; // transient — keep polling

    const data = (await pollRes.json()) as PairingPollResponse;
    if (data.status === 'complete') {
      return { token: data.token, user: data.user };
    }
  }
  throw new PairingTimeoutError();
};
