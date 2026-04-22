// services/analytics/collector.ts
// Runtime registry for analytics sinks and lifecycle hooks.
//
// On hosted, `writer.ts` registers Neon-backed sinks at server startup.
// On local, `forwarder.ts` registers HTTP-forwarding sinks (stub in C3,
// real impl in C21).
//
// The thin public APIs — event.ts, errorTracker.ts, httpTracker.ts — call
// the dispatch proxies below. Server lifecycle code (startup/shutdown) calls
// the initAnalytics/flushAnalyticsNow/start|stopAnalyticsMaintenance proxies.
//
// Before any sink is registered, dispatch is a no-op. This matches the
// current "graceful degradation when ANALYTICS_DATABASE_URL is unset"
// behavior — the backend keeps running, writes just vanish.
//
// Dev mode short-circuits everything: when NODE_ENV=development, dispatches
// and lifecycle hooks are no-ops so nothing touches the analytics DB. Keeps
// the dashboard clean of local-development churn. Any kind of event, error,
// or HTTP record — regardless of level — is dropped in dev.

import { isDev } from '../../config/env.js';
import type { PendingEvent } from './event.js';
import type { ErrorContext } from './errorTracker.js';
import type { HttpRecord } from './httpTracker.js';

type EventSink = (event: PendingEvent) => void;
type ErrorSink = (fingerprint: string, err: Error, ctx: ErrorContext) => Promise<void>;
type HttpSink = (req: HttpRecord) => Promise<void>;
type InitHook = () => Promise<void>;
type FlushHook = () => Promise<void>;
type MaintenanceStartHook = () => void;
type MaintenanceStopHook = () => void;

export interface CollectorRegistration {
  eventSink?: EventSink;
  errorSink?: ErrorSink;
  httpSink?: HttpSink;
  onInit?: InitHook;
  onFlush?: FlushHook;
  onStartMaintenance?: MaintenanceStartHook;
  onStopMaintenance?: MaintenanceStopHook;
}

let eventSink: EventSink | null = null;
let errorSink: ErrorSink | null = null;
let httpSink: HttpSink | null = null;
let onInit: InitHook | null = null;
let onFlush: FlushHook | null = null;
let onStartMaintenance: MaintenanceStartHook | null = null;
let onStopMaintenance: MaintenanceStopHook | null = null;

export const registerCollector = (reg: CollectorRegistration): void => {
  if (reg.eventSink) eventSink = reg.eventSink;
  if (reg.errorSink) errorSink = reg.errorSink;
  if (reg.httpSink) httpSink = reg.httpSink;
  if (reg.onInit) onInit = reg.onInit;
  if (reg.onFlush) onFlush = reg.onFlush;
  if (reg.onStartMaintenance) onStartMaintenance = reg.onStartMaintenance;
  if (reg.onStopMaintenance) onStopMaintenance = reg.onStopMaintenance;
};

// ── Dispatch proxies (called by public-API files) ──
export const dispatchEvent = (event: PendingEvent): void => {
  if (isDev) return;
  eventSink?.(event);
};

export const dispatchError = async (
  fingerprint: string,
  err: Error,
  ctx: ErrorContext,
): Promise<void> => {
  if (isDev) return;
  if (errorSink) await errorSink(fingerprint, err, ctx);
};

export const dispatchHttp = async (req: HttpRecord): Promise<void> => {
  if (isDev) return;
  if (httpSink) await httpSink(req);
};

// ── Lifecycle proxies (called by server.ts startup/shutdown) ──
export const initAnalytics = async (): Promise<void> => {
  if (isDev) return;
  if (onInit) await onInit();
};

export const flushAnalyticsNow = async (): Promise<void> => {
  if (isDev) return;
  if (onFlush) await onFlush();
};

export const startAnalyticsMaintenance = (): void => {
  if (isDev) return;
  onStartMaintenance?.();
};

export const stopAnalyticsMaintenance = (): void => {
  if (isDev) return;
  onStopMaintenance?.();
};
