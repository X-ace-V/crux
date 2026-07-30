// auth/rejectedTokenLog.ts
// Names the device behind a 401: decodes (WITHOUT verifying) a bearer token
// that failed verification and logs its claims plus why it failed — expired
// vs bad signature/scheme. One stale always-on device (cloud container, old
// install) otherwise produces an anonymous 401 storm that is undiagnosable
// from the access log alone. Unverified claims are diagnostic-only and never
// feed back into auth decisions.
//
// Built to stay quiet at scale: the full detail line is logged ONCE per
// distinct (userId, device, route) per process lifetime; every further
// rejection is only counted and flushed as a single aggregate summary line
// every SUMMARY_INTERVAL_MS. Log volume is O(new devices) + 1 line per
// interval, never O(rejections). Memory is capped by MAX_SEEN_KEYS.
//
// Analytics mirror: the first sighting of a device and each summary flush
// also emit auth.* events. These replace per-request 401 rows in
// http_requests (excluded by httpTracker's noise filter) - the dashboard
// sees WHO is rejected and HOW OFTEN without paying per request.

import jwt from 'jsonwebtoken';
import { event } from '../services/analytics/event.js';
import { createLogger } from '../utils/logger.js';

const log = createLogger('AUTH-REJECT');

const SUMMARY_INTERVAL_MS = 10 * 60_000;
// Beyond this many distinct devices, stop logging per-device detail (the
// summary still counts everything). Bounds memory to a few hundred KB even
// if millions of stale devices knock.
const MAX_SEEN_KEYS = 5_000;

const seenKeys = new Set<string>();
let detailCapNoted = false;

// Rolling window counters, flushed by the summary line.
let windowStart = 0;
let windowTotal = 0;
let windowExpired = 0;
let windowBadSig = 0;
let windowUndecodable = 0;
// Distinct userId:device pairs - the honest device count. windowKeys also
// carries the route, so one device hitting two routes would read as "2".
const windowDevices = new Set<string>();
const windowKeys = new Set<string>();

const flushSummaryIfDue = (): void => {
  const now = Date.now();
  if (windowStart === 0) { windowStart = now; return; }
  if (now - windowStart < SUMMARY_INTERVAL_MS) return;
  if (windowTotal > 0) {
    log.warn(
      `${windowTotal} rejected token(s) from ${windowDevices.size} device(s) in the last ` +
      `${Math.round((now - windowStart) / 60_000)}m ` +
      `(expired=${windowExpired} bad-signature=${windowBadSig} undecodable=${windowUndecodable})`,
    );
    event.record('auth.token_rejected', {
      total: windowTotal,
      devices: windowDevices.size,
      expired: windowExpired,
      bad_signature: windowBadSig,
      undecodable: windowUndecodable,
      window_minutes: Math.round((now - windowStart) / 60_000),
    }, { level: 'warn' });
  }
  windowStart = now;
  windowTotal = 0;
  windowExpired = 0;
  windowBadSig = 0;
  windowUndecodable = 0;
  windowDevices.clear();
  windowKeys.clear();
};

export const logRejectedToken = (route: string, token: string | null): void => {
  try {
    if (!token) return;
    const decoded = jwt.decode(token) as {
      userId?: string; slug?: string; device?: string; exp?: number;
    } | null;
    const expired = !!decoded?.exp && decoded.exp * 1000 < Date.now();
    const device = `${decoded?.userId ?? 'undecodable'}:${decoded?.device ?? '?'}`;
    const key = `${device}:${route}`;

    windowTotal += 1;
    if (!decoded) windowUndecodable += 1;
    else if (expired) windowExpired += 1;
    else windowBadSig += 1;
    if (windowDevices.size < MAX_SEEN_KEYS) windowDevices.add(device);
    if (windowKeys.size < MAX_SEEN_KEYS) windowKeys.add(key);
    flushSummaryIfDue();

    // Full detail only the first time this device+route shows up.
    if (seenKeys.has(key)) return;
    if (seenKeys.size >= MAX_SEEN_KEYS) {
      if (!detailCapNoted) {
        detailCapNoted = true;
        log.warn(`over ${MAX_SEEN_KEYS} distinct rejected devices - suppressing per-device detail, summaries continue`);
      }
      return;
    }
    seenKeys.add(key);

    if (!decoded) {
      log.warn(`${route}: rejected undecodable bearer token`);
      return;
    }
    const expIso = decoded.exp ? new Date(decoded.exp * 1000).toISOString() : 'none';
    const reason = expired ? 'expired' : 'bad signature/scheme';
    log.warn(
      `${route}: rejected token userId=${decoded.userId ?? 'n/a'} slug=${decoded.slug ?? 'n/a'} ` +
      `device=${decoded.device ?? 'desktop'} exp=${expIso} (${reason}) ` +
      `- further rejections from this device are counted in the periodic summary`,
    );
    // claimed_* because the claims are unverified - keep them out of the
    // trusted user_id column so they never pollute per-user analytics.
    event.record('auth.device_rejected', {
      claimed_user_id: decoded.userId ?? null,
      slug: decoded.slug ?? null,
      device: decoded.device ?? 'desktop',
      route,
      reason,
      token_exp: expIso,
    }, { level: 'warn' });
  } catch { /* diagnostics must never break auth */ }
};
