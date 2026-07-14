// auth/rejectedTokenLog.ts
// Names the device behind a 401: decodes (WITHOUT verifying) a bearer token
// that failed verification and logs its claims plus why it failed — expired
// vs bad signature/scheme. One stale always-on device (cloud container, old
// install) otherwise produces an anonymous 401 storm that is undiagnosable
// from the access log alone. Unverified claims are diagnostic-only and never
// feed back into auth decisions.

import jwt from 'jsonwebtoken';
import { createLogger } from '../utils/logger.js';

const log = createLogger('AUTH-REJECT');

// Throttled per (userId, device, route) so a 30s retry loop logs once a
// minute instead of once per attempt. Bounded by the count of distinct
// misbehaving devices, so the map can't grow meaningfully.
const THROTTLE_MS = 60_000;
const lastLogAt = new Map<string, number>();

export const logRejectedToken = (route: string, token: string | null): void => {
  try {
    if (!token) return;
    const decoded = jwt.decode(token) as {
      userId?: string; slug?: string; device?: string; exp?: number;
    } | null;
    const key = `${decoded?.userId ?? 'undecodable'}:${decoded?.device ?? '?'}:${route}`;
    const last = lastLogAt.get(key) ?? 0;
    if (Date.now() - last < THROTTLE_MS) return;
    lastLogAt.set(key, Date.now());

    if (!decoded) {
      log.warn(`${route}: rejected undecodable bearer token`);
      return;
    }
    const expIso = decoded.exp ? new Date(decoded.exp * 1000).toISOString() : 'none';
    const why = decoded.exp && decoded.exp * 1000 < Date.now() ? 'expired' : 'bad signature/scheme';
    log.warn(
      `${route}: rejected token userId=${decoded.userId ?? 'n/a'} slug=${decoded.slug ?? 'n/a'} ` +
      `device=${decoded.device ?? 'desktop'} exp=${expIso} (${why})`,
    );
  } catch { /* diagnostics must never break auth */ }
};
