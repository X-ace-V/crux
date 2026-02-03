// listeners/sessionHandlers.ts
import { state } from '../state.js';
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

  // Accumulate file diff for storage
  if (parsedDiff) {
    const fileDiff = {
      id: `diff-${Date.now()}-${filePath}`,
      path: filePath,
      operation: parsedDiff.operation,
      summary: parsedDiff.summary,
      hunks: parsedDiff.hunks,
      raw: diffString || undefined,
      timestamp: Date.now(),
    };

    // Update or add diff in accumulator
    const existingIndex = state.messageAccumulator.fileDiffs.findIndex(d => d.path === filePath);
    if (existingIndex >= 0) {
      state.messageAccumulator.fileDiffs[existingIndex] = fileDiff;
    } else {
      state.messageAccumulator.fileDiffs.push(fileDiff);
    }
  }

  sendSSE('file_change', {
    path: filePath,
    raw: diffString,
    ...parsedDiff,
  });
};