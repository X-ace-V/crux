// listeners/sessionHandlers.ts
import { ulid } from 'ulid';
import { SessionState } from '../state.js';
import { sendSSE } from '../services/sse.js';
import { parseDiff } from '../utils/diffParser.js';
import {
  updateMessageFinals,
  updateLastEmptyAssistantMessage,
  appendMessagePart,
} from '../services/storage/database.js';
import {
  addFileDiffPart,
  getFinalText,
  getFinalReasoning,
  getAllParts,
  clearAllPendingMessages,
  getPendingMessageIds,
  getDbMessageId,
  hasMessageIdMapping,
  clearAllMessageIdMappings,
} from '../utils/messageStateHelpers.js';
import { getCurrentAssistantMessageId, resetMessageTracking } from './messageHandlers.js';
import { onSessionIdle as channelOnSessionIdle } from '../channels/channelRouter.js';
import { createLogger } from '../utils/logger.js';
const log = createLogger('SESSION');

export interface SessionStatusProperties {
  status?: any;
  [key: string]: any;
}

export interface SessionDiffProperties {
  path?: string;
  diff?: string;
}

// Helper to get the current or most recent message ID
const getMessageIdForDiff = (sessionState: SessionState): string | null => {
  const currentId = getCurrentAssistantMessageId(sessionState);
  if (currentId) return currentId;

  // Fallback: get from pending message IDs
  const pendingIds = getPendingMessageIds(sessionState);
  if (pendingIds.length > 0) {
    return pendingIds[pendingIds.length - 1];
  }

  return null;
};

export const handleSessionStatus = (properties: SessionStatusProperties, sessionState: SessionState): void => {
  const status = properties.status || properties;
  log.debug(`(${sessionState.sessionId}): ${JSON.stringify(status)}`);

  // Clear pending diffs on session start
  if (status === 'started' || status?.state === 'started') {
    sessionState.pendingDiffs = [];
  }

  sendSSE('session_status', { status, sessionId: sessionState.sessionId });
};

/**
 * Handle session.idle - THIS is when we save everything to DB
 * All parts have arrived, safe to finalize
 */
export const handleSessionIdle = async (sessionState: SessionState): Promise<void> => {
  const sessionId = sessionState.sessionId;
  log.info(`Session idle (${sessionId})`);

  if (sessionId) {
    const pendingMessageIds = getPendingMessageIds(sessionState);

    log.info(`Saving ${pendingMessageIds.length} pending messages`);

    for (const sdkMessageId of pendingMessageIds) {
      try {
        // Process any queued diffs first
        processQueuedDiffs(sdkMessageId, sessionId, sessionState);

        const dbMessageId = getDbMessageId(sdkMessageId, sessionState);
        const finalText = getFinalText(sdkMessageId, sessionState);
        const finalReasoning = getFinalReasoning(sdkMessageId, sessionState);

        log.debug(
          `Saving message: ${sdkMessageId}\n` +
          `  - DB ID: ${dbMessageId}\n` +
          `  - Text: ${finalText.length} chars\n` +
          `  - Reasoning: ${finalReasoning.length} chars`
        );

        const updated = await updateMessageFinals(
          sessionId,
          dbMessageId,
          finalText,
          finalReasoning || undefined,
        );

        if (updated) {
          log.debug(`Saved message ${sdkMessageId} -> DB ID: ${dbMessageId}`);
        } else {
          const allParts = getAllParts(sdkMessageId, sessionState);
          const savedMessage = await updateLastEmptyAssistantMessage(
            sessionId,
            finalText,
            finalReasoning || undefined,
            allParts.length > 0 ? allParts : undefined,
          );

          if (savedMessage) {
            log.warn(`Mapping fallback used for ${sdkMessageId} -> DB ID: ${savedMessage.id}`);
          } else {
            log.warn(`No message was updated for session: ${sessionId}`);
          }
        }

      } catch (err) {
        log.error(`Failed to save message ${sdkMessageId}:`, err);
      }
    }

    // Deliver response to messaging channels (before clearing pending messages)
    await channelOnSessionIdle(sessionState).catch(err => {
      log.error('Channel delivery error:', err);
    });

    // Clear all pending messages from memory
    clearAllPendingMessages(sessionState);

    // Clear SDK->DB mappings for next batch
    clearAllMessageIdMappings(sessionState);

    // Clear any remaining queued diffs
    sessionState.pendingDiffs = [];
  }

  // Notify frontend that session is idle (all work complete)
  sendSSE('session_idle', {
    idle: true,
    sessionId: sessionId,
  });
};

/**
 * Handle file diffs - associate with current assistant message
 */
export const handleSessionDiff = (properties: SessionDiffProperties, sessionState: SessionState): void => {
  const filePath = properties.path;
  const diffString = properties.diff;

  if (!filePath) {
    log.debug('File change: no path, skipping');
    return;
  }

  log.debug(`File change: ${filePath}`);

  const sessionId = sessionState.sessionId;
  const messageId = getMessageIdForDiff(sessionState);

  // If no messageId yet, queue the diff
  if (!messageId) {
    log.debug(`No messageId available, queuing diff for: ${filePath}`);
    sessionState.pendingDiffs.push({
      path: filePath,
      diffString,
      timestamp: Date.now(),
    });

    // Still send SSE for live updates
    const parsedDiff = parseDiff(diffString, filePath);
    sendSSE('file_change', {
      messageId: null,
      sessionId: sessionId,
      path: filePath,
      raw: diffString,
      ...parsedDiff,
    });
    return;
  }

  // Process this diff
  processDiff(filePath, diffString, messageId, sessionId, sessionState);
};

/**
 * Process a single diff and store it
 */
const processDiff = (
  filePath: string,
  diffString: string | undefined,
  sdkMessageId: string,
  sessionId: string | null,
  sessionState: SessionState,
): void => {
  const parsedDiff = parseDiff(diffString, filePath);
  // Use ULID for part ID to ensure proper chronological sorting
  const partId = ulid();

  log.debug(`Processing diff for message: ${sdkMessageId}, path: ${filePath}`);
  log.debug('Parsed diff:', parsedDiff ? {
    operation: parsedDiff.operation,
    summary: parsedDiff.summary,
    hunksCount: parsedDiff.hunks.length,
  } : 'null');

  // Store file diff with current message (using SDK messageId for in-memory state)
  if (parsedDiff) {
    const fileDiffPart = addFileDiffPart(
      sdkMessageId,
      partId,
      filePath,
      parsedDiff.operation,
      parsedDiff.summary,
      parsedDiff.hunks,
      diffString,
      sessionState,
    );

    log.debug(`Added diff part: ${fileDiffPart.id}, order: ${fileDiffPart.order}`);

    // Store to DB incrementally using mapped DB messageId
    if (sessionId) {
      const dbMessageId = getDbMessageId(sdkMessageId, sessionState);

      if (hasMessageIdMapping(sdkMessageId, sessionState)) {
        appendMessagePart(sessionId, dbMessageId, {
          id: fileDiffPart.id,
          type: 'file_diff',
          path: fileDiffPart.path,
          operation: fileDiffPart.operation,
          summary: fileDiffPart.summary,
          hunks: fileDiffPart.hunks,
          raw: fileDiffPart.raw,
          timestamp: fileDiffPart.timestamp,
          order: fileDiffPart.order,
        }).catch((err) => log.error('Failed to append file diff:', err));
      } else {
        log.debug(`No DB mapping yet for ${sdkMessageId}, will save at session.idle`);
      }
    }
  }

  // Send SSE for real-time frontend update
  sendSSE('file_change', {
    messageId: sdkMessageId,
    sessionId: sessionId,
    path: filePath,
    raw: diffString,
    ...parsedDiff,
  });
};

/**
 * Process any queued diffs (call this when messageId becomes available)
 */
export const processQueuedDiffs = (sdkMessageId: string, sessionId: string | null, sessionState: SessionState): void => {
  if (sessionState.pendingDiffs.length === 0) return;

  log.debug(`Processing ${sessionState.pendingDiffs.length} queued diffs for message: ${sdkMessageId}`);

  for (const pending of sessionState.pendingDiffs) {
    processDiff(pending.path, pending.diffString, sdkMessageId, sessionId, sessionState);
  }

  // Clear the queue
  sessionState.pendingDiffs = [];
};

/**
 * Reset session tracking (call on new session start)
 */
export const resetSessionTracking = (sessionState: SessionState): void => {
  sessionState.pendingDiffs = [];
  clearAllMessageIdMappings(sessionState);
  resetMessageTracking(sessionState);
  log.debug(`Session tracking reset for ${sessionState.sessionId}`);
};
