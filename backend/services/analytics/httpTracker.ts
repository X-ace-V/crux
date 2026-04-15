// services/analytics/httpTracker.ts
// HTTP request sampler. Wired into the Fastify onResponse hook.
// Sampling rules:
//   - 100% of 4xx/5xx (always interesting)
//   - 10% of 2xx/3xx (representative sample, keeps the table small)
//
// The actual DB write happens on the sink side (writer.ts on hosted,
// forwarder.ts on local). This file is runtime-agnostic.

import { dispatchHttp } from './collector.js';

const SUCCESS_SAMPLE_RATE = 0.10;  // 10%

export interface HttpRecord {
  method: string;
  path: string;
  status: number;
  duration_ms: number;
  user_id?: string | null;
  request_id?: string | null;
}

const shouldSample = (status: number): boolean => {
  if (status >= 400) return true;        // always keep errors
  return Math.random() < SUCCESS_SAMPLE_RATE;
};

/**
 * Record an HTTP request. Sampled by status code. Async/fire-and-forget.
 */
export const recordHttp = (req: HttpRecord): void => {
  if (!shouldSample(req.status)) return;
  void dispatchHttp(req);
};
