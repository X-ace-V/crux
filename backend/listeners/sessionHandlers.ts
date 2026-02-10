// listeners/sessionHandlers.ts
import { ulid } from 'ulid';
import { state } from '../state.js';
import { sendSSE } from '../services/sse.js';
import { parseDiff } from '../utils/diffParser.js';
import { 
  updateLastEmptyAssistantMessage,
  appendMessagePart,
} from '../services/database.js';
import {
  addFileDiffPart,
  getFinalText,
  getFinalReasoning,
  getToolCalls,
  getFileDiffs,
  getAllParts,
  clearAllPendingMessages,
  getPendingMessageIds,
  getDbMessageId,
  hasMessageIdMapping,
  clearAllMessageIdMappings,
} from '../utils/messageStateHelpers.js';
import { getCurrentAssistantMessageId, resetMessageTracking } from './messageHandlers.js';

export interface SessionStatusProperties {
  status?: any;
  [key: string]: any;
}

export interface SessionDiffProperties {
  path?: string;
  diff?: string;
}

// Queue for diffs that arrive before messageId is set
interface PendingDiff {
  path: string;
  diffString: string | undefined;
  timestamp: number;
}

let pendingDiffs: PendingDiff[] = [];

// Helper to get the current or most recent message ID
const getMessageIdForDiff = (): string | null => {
  const currentId = getCurrentAssistantMessageId();
  if (currentId) return currentId;
  
  // Fallback: get from pending message IDs
  const pendingIds = getPendingMessageIds();
  if (pendingIds.length > 0) {
    return pendingIds[pendingIds.length - 1];
  }
  
  return null;
};

export const handleSessionStatus = (properties: SessionStatusProperties): void => {
  const status = properties.status || properties;
  console.log(`[SESSION STATUS]: ${JSON.stringify(status)}`);
  
  // Clear pending diffs on session start
  if (status === 'started' || status?.state === 'started') {
    pendingDiffs = [];
  }
  
  sendSSE('session_status', { status });
};

/**
 * Handle session.idle - THIS is when we save everything to DB
 * All parts have arrived, safe to finalize
 */
export const handleSessionIdle = async (): Promise<void> => {
  console.log(`[SESSION IDLE]`);

  const sessionId = state.currentSessionId;
  
  if (sessionId) {
    const pendingMessageIds = getPendingMessageIds();
    
    console.log(`[SESSION IDLE] Saving ${pendingMessageIds.length} pending messages`);

    for (const sdkMessageId of pendingMessageIds) {
      try {
        // Process any queued diffs first 
        processQueuedDiffs(sdkMessageId, sessionId);

        // Get all accumulated data for this message (using SDK messageId for state lookup)
        const finalText = getFinalText(sdkMessageId);
        const finalReasoning = getFinalReasoning(sdkMessageId);
        const toolCalls = getToolCalls(sdkMessageId);
        const fileDiffs = getFileDiffs(sdkMessageId);
        const allParts = getAllParts(sdkMessageId);

        // ENHANCED LOGGING
        console.log(
          `[SAVING] Message: ${sdkMessageId}\n` +
          `  - Text: ${finalText.length} chars\n` +
          `  - Reasoning: ${finalReasoning.length} chars\n` +
          `  - Tools: ${toolCalls.length}\n` +
          `  - Diffs: ${fileDiffs.length}\n` +
          `  - Parts: ${allParts.length}`
        );

        // Debug: Log tool details
        if (toolCalls.length > 0) {
          console.log(`[SAVING] Tool calls detail:`);
          toolCalls.forEach((t: any, i: number) => {
            const outputSize = typeof t.output === 'string' 
              ? t.output.length 
              : JSON.stringify(t.output || {}).length;
            console.log(`  [${i}] ${t.tool} (${t.status}) - output: ${outputSize} bytes`);
          });
        }

        // Debug: Log diff details
        if (fileDiffs.length > 0) {
          console.log(`[SAVING] File diffs detail:`);
          fileDiffs.forEach((d, i) => {
            console.log(`  [${i}] ${d.path} - ${d.operation} (+${d.summary.added}/-${d.summary.removed}), hunks: ${d.hunks?.length || 0}`);
          });
        } else {
          console.log(`[SAVING] No file diffs found for message: ${sdkMessageId}`);
        }

        // Convert to storage format
        const storedToolCalls = toolCalls.map((t) => ({
          id: t.id,
          tool: t.tool,
          status: t.status,
          displayType: t.displayType,
          title: t.title,
          input: t.input,
          output: t.output,
          parsedData: t.parsedData,
          timestamp: t.timestamp,
        }));

        const storedFileDiffs = fileDiffs.map((d) => ({
          id: d.id,
          path: d.path,
          operation: d.operation,
          summary: d.summary,
          hunks: d.hunks,
          raw: d.raw,
          timestamp: d.timestamp,
        }));

        // Debug: Log what we're about to save
        console.log(`[SAVING] Prepared for DB:`, {
          toolCallsCount: storedToolCalls.length,
          fileDiffsCount: storedFileDiffs.length,
          partsCount: allParts.length,
          partTypes: allParts.map(p => p.type),
        });

        // ============================================
        // Save to database with all data
        // updateLastEmptyAssistantMessage finds the message by position
        // so it doesn't need the SDK->DB mapping
        // ============================================
        const savedMessage = await updateLastEmptyAssistantMessage(
          sessionId,
          finalText,
          finalReasoning || undefined,
          storedToolCalls.length > 0 ? storedToolCalls : undefined,
          storedFileDiffs.length > 0 ? storedFileDiffs : undefined,
          allParts.length > 0 ? allParts : undefined
        );

        if (savedMessage) {
          console.log(`[SAVED] Message ${sdkMessageId} -> DB ID: ${savedMessage.id}`);
        } else {
          console.warn(`[SAVED] No message was updated for session: ${sessionId}`);
        }

      } catch (err) {
        console.error(`[DB] Failed to save message ${sdkMessageId}:`, err);
      }
    }

    // Clear all pending messages from memory
    clearAllPendingMessages();
    
    // Clear SDK->DB mappings for next batch
    clearAllMessageIdMappings();
    
    // Clear any remaining queued diffs
    pendingDiffs = [];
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
export const handleSessionDiff = (properties: SessionDiffProperties): void => {
  const filePath = properties.path;
  const diffString = properties.diff;

  console.log(`[FILE CHANGE]: ${filePath}`);

  if (!filePath) {
    console.warn('[FILE CHANGE] No file path provided, skipping');
    return;
  }

  const sessionId = state.currentSessionId;
  const messageId = getMessageIdForDiff();

  // If no messageId yet, queue the diff
  if (!messageId) {
    console.warn(`[FILE CHANGE] No messageId available, queuing diff for: ${filePath}`);
    pendingDiffs.push({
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
  processDiff(filePath, diffString, messageId, sessionId);
};

/**
 * Process a single diff and store it
 */
const processDiff = (
  filePath: string,
  diffString: string | undefined,
  sdkMessageId: string,
  sessionId: string | null
): void => {
  const parsedDiff = parseDiff(diffString, filePath);
  // Use ULID for part ID to ensure proper chronological sorting
  const partId = ulid();

  console.log(`[FILE CHANGE] Processing diff for message: ${sdkMessageId}, path: ${filePath}`);
  console.log(`[FILE CHANGE] Parsed diff:`, parsedDiff ? {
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
      diffString
    );

    console.log(`[FILE CHANGE] Added diff part: ${fileDiffPart.id}, order: ${fileDiffPart.order}`);

    // ============================================
    // Store to DB incrementally using mapped DB messageId
    // ============================================
    if (sessionId) {
      // Get the mapped DB messageId
      const dbMessageId = getDbMessageId(sdkMessageId);
      
      // Only save if we have a proper mapping (not just the SDK ID echoed back)
      if (hasMessageIdMapping(sdkMessageId)) {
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
        }).catch((err) => console.error('[DB] Failed to append file diff:', err));
      } else {
        console.log(`[FILE CHANGE] No DB mapping yet for ${sdkMessageId}, will save at session.idle`);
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
export const processQueuedDiffs = (sdkMessageId: string, sessionId: string | null): void => {
  if (pendingDiffs.length === 0) return;

  console.log(`[FILE CHANGE] Processing ${pendingDiffs.length} queued diffs for message: ${sdkMessageId}`);

  for (const pending of pendingDiffs) {
    processDiff(pending.path, pending.diffString, sdkMessageId, sessionId);
  }

  // Clear the queue
  pendingDiffs = [];
};

/**
 * Reset session tracking (call on new session start)
 */
export const resetSessionTracking = (): void => {
  pendingDiffs = [];
  clearAllMessageIdMappings();
  resetMessageTracking();
  console.log('[SESSION] Session tracking reset');
};