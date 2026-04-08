// services/analytics/httpTracker.ts
// HTTP request sampler. Wired into the Fastify onResponse hook.
// Sampling rules:
//   - 100% of 4xx/5xx (always interesting)
//   - 10% of 2xx/3xx (representative sample, keeps the table small)

import { getAnalyticsClient } from './client.js';
import { createLogger } from '../../utils/logger.js';

const log = createLogger('ANALYTICS');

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
  void writeHttpRow(req);
};

const writeHttpRow = async (req: HttpRecord): Promise<void> => {
  const sql = getAnalyticsClient();
  if (!sql) return;

  try {
    await sql`
      INSERT INTO http_requests (method, path, status, duration_ms, user_id, request_id)
      VALUES (
        ${req.method},
        ${req.path},
        ${req.status},
        ${req.duration_ms},
        ${req.user_id || null},
        ${req.request_id || null}
      )
    `;
  } catch (err) {
    // Don't spam logs — http tracking is best-effort
    log.warn('http_requests insert failed:', (err as Error)?.message || err);
  }
};
