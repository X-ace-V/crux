// services/analytics/index.ts
// Public entry point for the analytics module. Import from here:
//   import { event, errorTracker, recordHttp, initAnalytics } from '../services/analytics/index.js';

export { event } from './event.js';
export type { EventType, EventLevel, EventOptions } from './event.js';

export { errorTracker } from './errorTracker.js';
export type { ErrorContext } from './errorTracker.js';

export { recordHttp } from './httpTracker.js';
export type { HttpRecord } from './httpTracker.js';

export { initAnalytics, isAnalyticsReady, getAnalyticsClient } from './client.js';

export { flushAnalyticsNow } from './buffer.js';

export { sendDiscordAlert } from './discordAlert.js';
export type { DiscordAlertPayload } from './discordAlert.js';

export { startAnalyticsMaintenance, stopAnalyticsMaintenance } from './maintenance.js';
