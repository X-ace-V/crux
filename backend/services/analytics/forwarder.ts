// services/analytics/forwarder.ts
// Local-only: forwards events to the hosted analytics endpoint.
//
// C3 stub: logs at debug level, no network call. The real implementation
// (batched HTTP POST to /api/analytics/events on hosted + JSONL offline
// queue under %LOCALAPPDATA%\Crux\{slug}\analytics-queue.jsonl) lands in C21.
//
// This module must NOT import `@neondatabase/serverless` or any file that
// does — it is specifically intended for the local bundle. The C4 esbuild
// forbidden-imports plugin verifies this at build time.

import { registerCollector } from './collector.js';
import { createLogger } from '../../utils/logger.js';
import type { PendingEvent } from './event.js';
import type { ErrorContext } from './errorTracker.js';
import type { HttpRecord } from './httpTracker.js';

const log = createLogger('ANALYTICS_FWD');

const forwardEvent = (event: PendingEvent): void => {
  log.debug(`event.forward (stub): ${event.type}`, {
    user_id: event.user_id,
    session_id: event.session_id,
  });
};

const forwardError = async (
  fingerprint: string,
  err: Error,
  ctx: ErrorContext,
): Promise<void> => {
  log.debug(`error.forward (stub): ${fingerprint}`, {
    route: ctx.route,
    user_id: ctx.user_id,
    message: err.message,
  });
};

const forwardHttp = async (req: HttpRecord): Promise<void> => {
  log.debug(`http.forward (stub): ${req.method} ${req.path} ${req.status} ${req.duration_ms}ms`);
};

registerCollector({
  eventSink: forwardEvent,
  errorSink: forwardError,
  httpSink: forwardHttp,
  // No init, flush, or maintenance on local — hosted owns those
});
