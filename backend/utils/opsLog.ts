// utils/opsLog.ts
// Curated operator-facing log line for the CLOUD container. `docker logs` is
// the only window a self-hosting user has into the agent, but the normal
// logger is console-based and gets fully stripped from shipped bundles for
// code protection (esbuild `drop: ['console']`) — and we WANT it stripped:
// internal warnings/errors narrate the system's structure and stay
// developer-only (they reach the analytics dashboard via the forwarder).
//
// This helper writes through process.stdout directly, so it survives the
// console strip. Use it ONLY for the small hand-picked set of health and
// lifecycle messages a self-hosting user needs: started, paired/not paired,
// connected/disconnected, keys synced, re-pair needed. Never include
// internal details, identifiers beyond the user's own, or error internals.
//
// No-op on desktop builds — Electron pipes stdout to its own sink and the
// desktop user has the real UI.

import { isCloudDevice } from '../config/deviceKind.js';

export const opsLog = (message: string): void => {
  if (!isCloudDevice()) return;
  try {
    process.stdout.write(`[crux] ${message}\n`);
  } catch { /* dead pipe — never break the caller over a log line */ }
};
