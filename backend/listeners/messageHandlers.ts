// listeners/messageHandlers.ts
import { state } from '../state.js';
import { sendSSE } from '../services/sse.js';
import { parseToolData } from '../utils/toolParser.js';
import { appendMessagePart } from '../services/database.js';
import {
  getMessageState,
  addReasoningPart,
  addTextPart,
  addToolCallPart,
  hasTextStarted,
  markMessageComplete,
  getPendingMessageIds,
} from '../utils/messageStateHelpers.js';
import { processQueuedDiffs } from './sessionHandlers.js';

// Track message roles by messageID
const messageRoles = new Map<string, string>();

// Track the current assistant message ID for file diffs
let currentAssistantMessageId: string | null = null;

export interface MessagePartProperties {
  part?: any;
  delta?: string;
}

export interface MessageUpdatedProperties {
  info?: {
    id?: string;
    sessionID?: string;
    role?: string;
    cost?: number;
    tokens?: number;
    finish?: string;
    time?: {
      completed?: string;
    };
  };
}

/**
 * Handle message.part.updated events
 * - Stores parts incrementally to state AND database
 * - Sends SSE events for frontend real-time updates
 */
export const handleMessagePartUpdated = (properties: MessagePartProperties): void => {
  const part = properties.part;
  if (!part) return;

  const messageId: string = part.messageID;
  const partId: string = part.id;
  const sessionId = state.currentSessionId;

  // Skip user messages
  if (messageRoles.get(messageId) === 'user') {
    return;
  }

  // Track assistant message ID and process queued diffs
  const isNewAssistantMessage = currentAssistantMessageId !== messageId;
  currentAssistantMessageId = messageId;

  // Get or create message state
  const msgState = getMessageState(messageId, sessionId || undefined);

  // If this is a new assistant message, process any queued diffs
  if (isNewAssistantMessage && sessionId) {
    console.log(`[MESSAGE] New assistant message detected: ${messageId}`);
    // Process any diffs that arrived before we had a messageId
    processQueuedDiffs(messageId, sessionId);
  }

  // Check if this part already exists (for detecting new vs update)
  const isNewPart = !msgState.reasoningParts.has(partId) &&
                    !msgState.textParts.has(partId) &&
                    !msgState.toolCalls.has(partId);

  // REASONING
  if (part.type === 'reasoning' && part.text) {
    const reasoningPart = addReasoningPart(messageId, partId, part.text);

    console.log(`[REASONING]: ${part.text.substring(0, 50)}...`);

    // Store to DB incrementally
    if (sessionId) {
      appendMessagePart(sessionId, messageId, {
        id: reasoningPart.id,
        type: 'reasoning',
        text: reasoningPart.text,
        timestamp: reasoningPart.timestamp,
        order: reasoningPart.order,
      }).catch((err) => console.error('[DB] Failed to append reasoning:', err));
    }

    // Send SSE - frontend should APPEND to thinking panel
    sendSSE('agent_reasoning', {
      id: partId,
      messageId: messageId,
      sessionId: sessionId,
      text: part.text,
      delta: properties.delta,
      isNew: isNewPart,
      contentType: 'reasoning',
      streamStatus: isNewPart ? 'start' : 'streaming',
      // Signal if text has started (so frontend knows if still "thinking")
      textStarted: hasTextStarted(messageId),
    });
  }

  // TEXT (final response)
  else if (part.type === 'text' && part.text) {
    const textPart = addTextPart(messageId, partId, part.text);
    const textJustStarted = msgState.textParts.size === 1 && isNewPart;

    console.log(`[TEXT]: ${part.text.substring(0, 50)}...`);

    // Store to DB incrementally
    if (sessionId) {
      appendMessagePart(sessionId, messageId, {
        id: textPart.id,
        type: 'text',
        text: textPart.text,
        timestamp: textPart.timestamp,
        order: textPart.order,
      }).catch((err) => console.error('[DB] Failed to append text:', err));
    }

    // Send SSE
    // If this is the FIRST text part, signal "thinking done, response starting"
    sendSSE('agent_stream', {
      id: partId,
      messageId: messageId,
      sessionId: sessionId,
      text: part.text,
      delta: properties.delta,
      isNew: isNewPart,
      contentType: 'text',
      streamStatus: isNewPart ? 'start' : 'streaming',
      // Critical: tell frontend that thinking phase is over
      thinkingComplete: textJustStarted,
    });

    // If text just started, also send explicit signal
    if (textJustStarted) {
      sendSSE('thinking_complete', {
        messageId: messageId,
        sessionId: sessionId,
      });
    }
  }

  // TOOL CALLS
  else if (part.type === 'tool') {
    const toolName: string = part.tool;
    const status = part.state?.status || 'pending';
    const input = part.state?.input || {};
    const output = part.state?.output || {};
    const metadata = part.state?.metadata;
    const title = part.state?.title;

    console.log(`[TOOL]: ${toolName} - ${status}`);

    const parsed = parseToolData(toolName, input, output, status, metadata);

    const toolPart = addToolCallPart(
      messageId,
      partId,
      toolName,
      status,
      parsed.displayType,
      input,
      output,
      parsed.data,
      title
    );

    // Only save to DB when tool is completed (has output)
    // This ensures we don't save empty output for pending/running tools
    if (sessionId && (status === 'completed' || status === 'error')) {
      console.log(`[TOOL SAVE] Saving completed tool: ${toolName}, output length: ${
        typeof output === 'string' ? output.length : JSON.stringify(output).length
      }`);
      
      appendMessagePart(sessionId, messageId, {
        id: toolPart.id,
        type: 'tool',
        tool: toolPart.tool,
        status: toolPart.status,
        displayType: toolPart.displayType,
        title: toolPart.title,
        input: toolPart.input,
        output: toolPart.output,
        parsedData: toolPart.parsedData,
        timestamp: toolPart.timestamp,
        order: toolPart.order,
      }).catch((err) => console.error('[DB] Failed to append tool:', err));
    }

    // Debug log on completion
    if (status === 'completed') {
      console.log(`[TOOL COMPLETE ${toolName}]:`, JSON.stringify({
        input,
        outputPreview: typeof output === 'string' ? output.substring(0, 200) : JSON.stringify(output).substring(0, 200),
        parsedDataKeys: Object.keys(parsed.data),
      }, null, 2));
    }


    // Send SSE - frontend should show in thinking panel or tool area
    sendSSE('agent_tool', {
      ...parsed,
      id: partId,
      messageId: messageId,
      sessionId: sessionId,
      callId: part.callID,
      tool: toolName,
      status: status,
      title: title,
      contentType: 'tool',
      streamStatus: status === 'completed' ? 'complete' : 'streaming',
      isNew: isNewPart,
    });
  }

  // STEP MARKERS
  else if (part.type === 'step-start') {
    sendSSE('step_start', {
      id: partId,
      messageId: messageId,
      sessionId: sessionId,
      contentType: 'system',
      streamStatus: 'start',
    });
  }

  else if (part.type === 'step-finish') {
    sendSSE('step_finish', {
      id: partId,
      messageId: messageId,
      sessionId: sessionId,
      reason: part.reason,
      cost: part.cost,
      tokens: part.tokens,
      contentType: 'system',
      streamStatus: 'complete',
    });
  }
};

/**
 * Handle message.updated events
 * - Tracks message roles
 * - Marks messages as complete (but doesn't save - that happens on session.idle)
 */
export const handleMessageUpdated = (properties: MessageUpdatedProperties): void => {
  const info = properties.info;
  if (!info) return;

  // Track message role
  if (info.id && info.role) {
    messageRoles.set(info.id, info.role);
  }

  // Mark assistant messages as complete when done
  if (info.role === 'assistant' && info.time?.completed && info.id) {
    console.log(`[MESSAGE COMPLETE]: ${info.id}`);

    markMessageComplete(info.id);

    // Send completion event (but DON'T save to DB yet - wait for session.idle)
    sendSSE('message_complete', {
      id: info.id,
      sessionId: state.currentSessionId,
      sessionID: info.sessionID,
      role: info.role,
      cost: info.cost,
      tokens: info.tokens,
      finish: info.finish,
      contentType: 'system',
      streamStatus: 'complete',
    });
  }
};

/**
 * Get current assistant message ID (for file diffs from sessionHandlers)
 */
export const getCurrentAssistantMessageId = (): string | null => {
  return currentAssistantMessageId;
};

/**
 * Reset message tracking (call on new session)
 */
export const resetMessageTracking = (): void => {
  messageRoles.clear();
  currentAssistantMessageId = null;
  console.log('[MESSAGE] Message tracking reset');
};

/**
 * Set current assistant message ID manually (for cases where parts haven't arrived yet)
 */
export const setCurrentAssistantMessageId = (messageId: string): void => {
  currentAssistantMessageId = messageId;
  console.log(`[MESSAGE] Assistant message ID set manually: ${messageId}`);
};