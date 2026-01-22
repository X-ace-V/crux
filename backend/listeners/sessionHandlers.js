// listeners/sessionHandlers.js
import { sendSSE } from '../services/sse.js';
import { parseDiff } from '../utils/diffParser.js';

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
  const filePath = properties.path;
  const diffString = properties.diff;

  console.log(`[FILE CHANGE]: ${filePath}`);

  if (!filePath) return;

  const parsedDiff = parseDiff(diffString, filePath);

  sendSSE('file_change', {
    path: filePath,
    raw: diffString,
    ...parsedDiff,
  });
};