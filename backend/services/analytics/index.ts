// services/analytics/index.ts
// Public entry point for the analytics module. Both hosted and local code
// import from here. Everything exported is runtime-agnostic — it goes through
// the collector registry. The actual DB-writing implementation (Neon) lives
// in writer.ts and is side-effect-imported only by server-hosted.ts.
// The local counterpart (HTTP forwarding) lives in forwarder.ts.
//
// Direct access to the Neon client is a hosted-internal concern — admin
// dashboard routes that query the analytics DB import from './client.js'
// explicitly so the dependency is visible in the import graph.

export { event } from './event.js';
export type { EventType, EventLevel, EventOptions, PendingEvent } from './event.js';

export { errorTracker } from './errorTracker.js';
export type { ErrorContext } from './errorTracker.js';

export { recordHttp } from './httpTracker.js';
export type { HttpRecord } from './httpTracker.js';

export {
  initAnalytics,
  flushAnalyticsNow,
  startAnalyticsMaintenance,
  stopAnalyticsMaintenance,
} from './collector.js';
