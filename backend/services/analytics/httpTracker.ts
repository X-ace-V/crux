// services/analytics/httpTracker.ts
// HTTP request sampler. Wired into the Fastify onResponse hook.
// Sampling rules:
//   - noise is dropped entirely (see isNoise below)
//   - 100% of remaining 4xx/5xx (always interesting)
//   - 10% of 2xx/3xx (representative sample, keeps the table small)
//
// The actual DB write happens on the sink side (writer.ts on hosted,
// forwarder.ts on local). This file is runtime-agnostic.

import { dispatchHttp } from './collector.js';

const SUCCESS_SAMPLE_RATE = 0.10;  // 10%

// Always-on device clients hammer these endpoints in a reconnect loop when
// their token is rejected - one zombie install once wrote ~19k identical 401
// rows a week. Rejections stay visible via rejectedTokenLog's aggregated
// auth.* events and log lines; recording each request just burns DB writes.
const AUTH_LOOP_PATH_PREFIXES = [
  '/api/channels/bridge/',
  '/api/mcp/oauth/drain',
  '/api/analytics/events',
];

// Internal probes with no analytics value.
const SKIP_ALWAYS_PATHS = new Set(['/api/channels/bridge/_debug']);

export interface HttpRecord {
  method: string;
  path: string;
  status: number;
  duration_ms: number;
  user_id?: string | null;
  request_id?: string | null;
}

const isNoise = (req: HttpRecord): boolean => {
  if (SKIP_ALWAYS_PATHS.has(req.path)) return true;
  // 404s outside /api/ are internet background scanners (/wp-json, /.env, ...).
  // 404s on /api/ paths stay recorded - those indicate real client bugs.
  if (req.status === 404 && !req.path.startsWith('/api/')) return true;
  if ((req.status === 401 || req.status === 403)
      && AUTH_LOOP_PATH_PREFIXES.some((prefix) => req.path.startsWith(prefix))) return true;
  return false;
};

const shouldSample = (req: HttpRecord): boolean => {
  if (isNoise(req)) return false;
  if (req.status >= 400) return true;        // always keep real errors
  return Math.random() < SUCCESS_SAMPLE_RATE;
};

/**
 * Record an HTTP request. Sampled by status code. Async/fire-and-forget.
 */
export const recordHttp = (req: HttpRecord): void => {
  if (!shouldSample(req)) return;
  void dispatchHttp(req);
};
