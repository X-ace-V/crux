// services/sse.ts
import { globalState } from '../state.js';
import { createLogger } from '../utils/logger.js';

const log = createLogger('SSE');

const DEFAULT_SSE_HEARTBEAT_INTERVAL_MS = 15000;

// ── Helpers ──

const hasConnectedSseClients = (): boolean => globalState.sseClients.size > 0;

const buildEventPayload = (eventType: string, eventData: unknown): string => {
  return `event: ${eventType}\ndata: ${JSON.stringify(eventData)}\n\n`;
};

const broadcastPayload = (payload: string): void => {
  for (const client of globalState.sseClients) {
    try {
      client.write(payload);
    } catch {
      log.debug('Removing dead client');
      globalState.sseClients.delete(client);
    }
  }
};

let heartbeatTimer: ReturnType<typeof setInterval> | null = null;

// ── Public API ──

export const sendSSE = (eventType: string, eventData: unknown): void => {
  log.debug('Sending:', eventType, eventData);
  if (!hasConnectedSseClients()) {
    log.debug('No response stream available');
    return;
  }

  broadcastPayload(buildEventPayload(eventType, eventData));
};

export const sendError = (message: string): void => {
  sendSSE('error', { message });
};

export const sendSystem = (message: string): void => {
  sendSSE('system', { message });
};

export const startSSEHeartbeat = (intervalMs = DEFAULT_SSE_HEARTBEAT_INTERVAL_MS): void => {
  if (heartbeatTimer) return;

  heartbeatTimer = setInterval(() => {
    if (!hasConnectedSseClients()) {
      return;
    }

    broadcastPayload(`:heartbeat ${Date.now()}\n\n`);
  }, intervalMs);
};

export const stopSSEHeartbeat = (): void => {
  if (heartbeatTimer) {
    clearInterval(heartbeatTimer);
    heartbeatTimer = null;
  }
};
