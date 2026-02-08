// listeners/sessionHandlers.ts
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
} from '../utils/messageStateHelpers.js';
import { getCurrentAssistantMessageId } from './messageHandlers.js';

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
  
  //Clear pending diffs on session start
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

    for (const messageId of pendingMessageIds) {
      try {
        
        // Process any queued diffs first 
        processQueuedDiffs(messageId, sessionId);

        // Get all accumulated data for this message
        const finalText = getFinalText(messageId);
        const finalReasoning = getFinalReasoning(messageId);
        const toolCalls = getToolCalls(messageId);
        const fileDiffs = getFileDiffs(messageId);
        const allParts = getAllParts(messageId);

        
        // ENHANCED LOGGING
        console.log(
          `[SAVING] Message: ${messageId}\n` +
          `  - Text: ${finalText.length} chars\n` +
          `  - Reasoning: ${finalReasoning.length} chars\n` +
          `  - Tools: ${toolCalls.length}\n` +
          `  - Diffs: ${fileDiffs.length}\n` +
          `  - Parts: ${allParts.length}`
        );

        // Debug: Log diff details
        if (fileDiffs.length > 0) {
          console.log(`[SAVING] File diffs detail:`);
          fileDiffs.forEach((d, i) => {
            console.log(`  [${i}] ${d.path} - ${d.operation} (+${d.summary.added}/-${d.summary.removed})`);
          });
        } else {
          console.log(`[SAVING] No file diffs found for message: ${messageId}`);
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

        // Save to database with all data
        const savedMessage = await updateLastEmptyAssistantMessage(
          sessionId,
          finalText,
          finalReasoning || undefined,
          storedToolCalls.length > 0 ? storedToolCalls : undefined,
          storedFileDiffs.length > 0 ? storedFileDiffs : undefined,
          allParts.length > 0 ? allParts : undefined
        );

        if (savedMessage) {
          console.log(`[SAVED] Message ${messageId} saved successfully`);
        } else {
          console.warn(`[SAVED] No message was updated for session: ${sessionId}`);
        }

      } catch (err) {
        console.error(`[DB] Failed to save message ${messageId}:`, err);
      }
    }

    // Clear all pending messages from memory
    clearAllPendingMessages();
    
    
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
  messageId: string,
  sessionId: string | null
): void => {
  const parsedDiff = parseDiff(diffString, filePath);
  const partId = `diff-${Date.now()}-${filePath.replace(/[^a-zA-Z0-9]/g, '_')}`;

  console.log(`[FILE CHANGE] Processing diff for message: ${messageId}, path: ${filePath}`);
  console.log(`[FILE CHANGE] Parsed diff:`, parsedDiff ? {
    operation: parsedDiff.operation,
    summary: parsedDiff.summary,
    hunksCount: parsedDiff.hunks.length,
  } : 'null');

  // Store file diff with current message
  if (parsedDiff) {
    const fileDiffPart = addFileDiffPart(
      messageId,
      partId,
      filePath,
      parsedDiff.operation,
      parsedDiff.summary,
      parsedDiff.hunks,
      diffString
    );

    console.log(`[FILE CHANGE] Added diff part: ${fileDiffPart.id}, order: ${fileDiffPart.order}`);

    // Store to DB incrementally
    if (sessionId) {
      appendMessagePart(sessionId, messageId, {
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
    }
  }

  // Send SSE for real-time frontend update
  sendSSE('file_change', {
    messageId: messageId,
    sessionId: sessionId,
    path: filePath,
    raw: diffString,
    ...parsedDiff,
  });
};

/**
 * Process any queued diffs (call this when messageId becomes available)
 */
export const processQueuedDiffs = (messageId: string, sessionId: string | null): void => {
  if (pendingDiffs.length === 0) return;

  console.log(`[FILE CHANGE] Processing ${pendingDiffs.length} queued diffs for message: ${messageId}`);

  for (const pending of pendingDiffs) {
    processDiff(pending.path, pending.diffString, messageId, sessionId);
  }

  // Clear the queue
  pendingDiffs = [];
};