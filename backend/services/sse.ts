// services/sse.ts
import { globalState } from '../state.js';

export const sendSSE = (type: string, data: Record<string, any>): void => {
  console.log('[SSE] Sending:', type, data);
  if (globalState.sseClients.size === 0) {
    console.log('[SSE] No response stream available!');
    return;
  }

  const payload = `event: ${type}\ndata: ${JSON.stringify(data)}\n\n`;

  for (const client of globalState.sseClients) {
    try {
      client.write(payload);
    } catch (err) {
      // Dead connection — remove it
      console.warn('[SSE] Removing dead client');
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
