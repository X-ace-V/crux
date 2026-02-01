// services/sse.ts
import { state } from '../state.js';

export const sendSSE = (type: string, data: Record<string, any>): void => {
  console.log('[SSE] Sending:', type, data);  // Add this
  if (state.sseResponse) {
    state.sseResponse.write(`event: ${type}\n`);
    state.sseResponse.write(`data: ${JSON.stringify(data)}\n\n`);
  }
  else {
    console.log('[SSE] No response stream available!');  // Add this
  }
};

export const sendError = (message: string): void => {
  sendSSE('error', { message });
};

export const sendSystem = (message: string): void => {
  sendSSE('system', { message });
};