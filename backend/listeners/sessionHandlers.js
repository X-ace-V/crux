// listeners/sessionHandlers.js
import { sendSSE } from '../services/sse.js';

export const handleSessionStatus = (properties) => {
  const status = properties.status || properties;
  console.log(`[SESSION STATUS]: ${JSON.stringify(status)}`);
  sendSSE('session_status', { status });
};

export const handleSessionIdle = () => {
  console.log(`[SESSION IDLE]`);
  sendSSE('session_idle', { idle: true });
};

export const handleSessionDiff = (properties) => {
  console.log(`[FILE CHANGE]: ${properties.path}`);
  sendSSE('file_change', {
    path: properties.path,
    diff: properties.diff,
  });
};