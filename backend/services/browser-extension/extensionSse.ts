// services/browser-extension/extensionSse.ts

import { extensionState } from './extensionState.js';
import { createLogger } from '../../utils/logger.js';

const log = createLogger('EXT-SSE');
const DEFAULT_HEARTBEAT_INTERVAL_MS = 15000;

export const sendExtensionSse = (sessionId: string, eventType: string, eventData: Record<string, any>): void => {
  const extensionSession = extensionState.sessions.get(sessionId);
  if (!extensionSession || extensionSession.sseClients.size === 0) return;

  const payload = `data: ${JSON.stringify({ type: eventType, data: eventData })}\n\n`;

  for (const client of extensionSession.sseClients) {
    try {
      client.write(payload);
    } catch {
      extensionSession.sseClients.delete(client);
      log.debug(`Removed dead SSE client for session ${sessionId}`);
    }
  }
};

let heartbeatTimer: ReturnType<typeof setInterval> | null = null;

export const startExtensionHeartbeat = (intervalMs = DEFAULT_HEARTBEAT_INTERVAL_MS): void => {
  if (heartbeatTimer) return;

  heartbeatTimer = setInterval(() => {
    for (const [sessionId, extensionSession] of extensionState.sessions) {
      if (extensionSession.sseClients.size === 0) continue;

      const payload = `data: ${JSON.stringify({ type: 'heartbeat', data: {} })}\n\n`;

      for (const client of extensionSession.sseClients) {
        try {
          client.write(payload);
        } catch {
          extensionSession.sseClients.delete(client);
          log.debug(`Heartbeat: removed dead client for session ${sessionId}`);
        }
      }
    }
  }, intervalMs);
};

export const stopExtensionHeartbeat = (): void => {
  if (heartbeatTimer) {
    clearInterval(heartbeatTimer);
    heartbeatTimer = null;
  }
};

export const sendAgentSSE = sendExtensionSse;
export const startAgentHeartbeat = startExtensionHeartbeat;
export const stopAgentHeartbeat = stopExtensionHeartbeat;
