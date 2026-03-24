// services/browser-extension/agentSse.ts
// Per-session SSE delivery for the browser extension agent

import { agentState } from './agentState.js';
import { createLogger } from '../../utils/logger.js';

const log = createLogger('AGENT-SSE');

/**
 * Send an SSE event to all extension clients connected to a specific session.
 * Format: unnamed events (no `event:` line) with `{type, data}` wrapper.
 * This matches what the extension's EventSource.onmessage handler expects.
 */
export const sendAgentSSE = (sessionId: string, type: string, data: Record<string, any>): void => {
  const session = agentState.sessions.get(sessionId);
  if (!session || session.sseClients.size === 0) return;

  const payload = `data: ${JSON.stringify({ type, data })}\n\n`;

  for (const client of session.sseClients) {
    try {
      client.write(payload);
    } catch {
      // Dead connection — remove it
      session.sseClients.delete(client);
      log.debug(`Removed dead SSE client for session ${sessionId}`);
    }
  }
};

/**
 * Start periodic heartbeat for all agent SSE connections.
 * Keeps connections alive and lets the extension detect stale connections.
 */
let heartbeatTimer: ReturnType<typeof setInterval> | null = null;

export const startAgentHeartbeat = (intervalMs = 15000): void => {
  if (heartbeatTimer) return;

  heartbeatTimer = setInterval(() => {
    for (const [sessionId, session] of agentState.sessions) {
      if (session.sseClients.size === 0) continue;

      const payload = `data: ${JSON.stringify({ type: 'heartbeat', data: {} })}\n\n`;

      for (const client of session.sseClients) {
        try {
          client.write(payload);
        } catch {
          session.sseClients.delete(client);
          log.debug(`Heartbeat: removed dead client for session ${sessionId}`);
        }
      }
    }
  }, intervalMs);
};

export const stopAgentHeartbeat = (): void => {
  if (heartbeatTimer) {
    clearInterval(heartbeatTimer);
    heartbeatTimer = null;
  }
};
