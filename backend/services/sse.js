// services/sse.js
import { state } from '../state.js';

export const sendSSE = (type, data) => {
  if (state.sseResponse) {
    state.sseResponse.write(`event: ${type}\n`);
    state.sseResponse.write(`data: ${JSON.stringify(data)}\n\n`);
  }
};

export const sendError = (message) => {
  sendSSE('error', { message });
};

export const sendSystem = (message) => {
  sendSSE('system', { message });
};