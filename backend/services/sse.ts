// services/sse.ts
import { globalState } from '../state.js';
import { createLogger } from '../utils/logger.js';

const log = createLogger('SSE');

export const sendSSE = (type: string, data: Record<string, any>): void => {
  log.debug('Sending:', type, data);
  if (globalState.sseClients.size === 0) {
    log.debug('No response stream available');
    return;
  }

  const payload = `event: ${type}\ndata: ${JSON.stringify(data)}\n\n`;

  for (const client of globalState.sseClients) {
    try {
      client.write(payload);
    } catch (err) {
      // Dead connection — remove it
      log.warn('Removing dead client');
      globalState.sseClients.delete(client);
    }
  }
};

export const sendError = (message: string): void => {
  sendSSE('error', { message });
};

export const sendSystem = (message: string): void => {
  sendSSE('system', { message });
};
