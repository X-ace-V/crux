// services/sse.ts
import { globalState } from '../state.js';

export const sendSSE = (type: string, data: Record<string, any>): void => {
  console.log('[SSE] Sending:', type, data);
  if (globalState.sseResponse) {
    globalState.sseResponse.write(`event: ${type}\n`);
    globalState.sseResponse.write(`data: ${JSON.stringify(data)}\n\n`);
  }
  else {
    console.log('[SSE] No response stream available!');
  }
};

export const sendError = (message: string): void => {
  sendSSE('error', { message });
};

export const sendSystem = (message: string): void => {
  sendSSE('system', { message });
};
