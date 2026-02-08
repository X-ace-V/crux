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

export const handleSessionStatus = (properties: SessionStatusProperties): void => {
  const status = properties.status || properties;
  console.log(`[SESSION STATUS]: ${JSON.stringify(status)}`);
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
        // Get all accumulated data for this message
        const finalText = getFinalText(messageId);
        const finalReasoning = getFinalReasoning(messageId);
        const toolCalls = getToolCalls(messageId);
        const fileDiffs = getFileDiffs(messageId);
        const allParts = getAllParts(messageId);

        console.log(
          `[SAVING] Message: ${messageId}, ` +
          `Text: ${finalText.length} chars, ` +
          `Reasoning: ${finalReasoning.length} chars, ` +
          `Tools: ${toolCalls.length}, ` +
          `Diffs: ${fileDiffs.length}, ` +
          `Parts: ${allParts.length}`
        );

        // Convert to storage format
        const storedToolCalls = toolCalls.map((t) => ({
          id: t.id,
          tool: t.tool,
          status: t.status,
          displayType: t.displayType,
          title: t.title,
          input: t.input,
          output: t.output,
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

        // Save to database with all data
        await updateLastEmptyAssistantMessage(
          sessionId,
          finalText,
          finalReasoning || undefined,
          storedToolCalls.length > 0 ? storedToolCalls : undefined,
          storedFileDiffs.length > 0 ? storedFileDiffs : undefined,
          allParts.length > 0 ? allParts : undefined
        );

      } catch (err) {
        console.error(`[DB] Failed to save message ${messageId}:`, err);
      }
    }

    // Clear all pending messages from memory
    clearAllPendingMessages();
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

  if (!filePath) return;

  const parsedDiff = parseDiff(diffString, filePath);
  const sessionId = state.currentSessionId;
  const messageId = getCurrentAssistantMessageId();

  // Store file diff with current message
  if (parsedDiff && messageId) {
    const partId = `diff-${Date.now()}-${filePath.replace(/[^a-zA-Z0-9]/g, '_')}`;
    
    const fileDiffPart = addFileDiffPart(
      messageId,
      partId,
      filePath,
      parsedDiff.operation,
      parsedDiff.summary,
      parsedDiff.hunks,
      diffString
    );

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