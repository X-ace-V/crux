// listeners/sessionHandlers.ts
import { sendSSE } from '../services/sse.js';
import { parseDiff } from '../utils/diffParser.js';

export interface SessionStatusProperties {
  status?: any;
  [key: string]: any;
}

export interface SessionDiffProperties {
  path?: string;
  diff?: string;
}

export const handleSessionStatus = (properties: SessionStatusProperties): void => {
  const status = properties.status || properties;
  console.log(`[SESSION STATUS]: ${JSON.stringify(status)}`);
  sendSSE('session_status', { status });
};

export const handleSessionIdle = (): void => {
  console.log(`[SESSION IDLE]`);
  sendSSE('session_idle', { idle: true });
};

export const handleSessionDiff = (properties: SessionDiffProperties): void => {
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