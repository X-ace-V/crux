// listeners/messageHandlers.ts
import { state } from '../state.js';
import { sendSSE } from '../services/sse.js';
import { parseToolData } from '../utils/toolParser.js';
import { 
  appendMessagePart,
  getLastEmptyAssistantMessageId,
} from '../services/database.js';
import {
  getMessageState,
  addReasoningPart,
  addTextPart,
  addToolCallPart,
  hasTextStarted,
  markMessageComplete,
  registerMessageIdMapping,
  getDbMessageId,
  hasMessageIdMapping,
} from '../utils/messageStateHelpers.js';
import { processQueuedDiffs } from './sessionHandlers.js';
import { recordUsage } from '../services/usage/usage.js';

// Track message roles by messageID
const messageRoles = new Map<string, string>();

// Track the current assistant message ID for file diffs
let currentAssistantMessageId: string | null = null;

// Track which SDK messageIds we've already tried to map (to avoid repeated DB lookups)
const mappingAttempted = new Set<string>();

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
 * Ensure SDK messageId is mapped to DB messageId
 * Call this before any database operations
 */
const ensureMessageIdMapping = async (sdkMessageId: string, sessionId: string): Promise<string | null> => {
  // Already mapped?
  if (hasMessageIdMapping(sdkMessageId)) {
    return getDbMessageId(sdkMessageId);
  }

  // Already attempted mapping for this ID?
  if (mappingAttempted.has(sdkMessageId)) {
    // Return the SDK ID as fallback (mapping failed previously)
    return null;
  }

  // Mark as attempted
  mappingAttempted.add(sdkMessageId);

  // Look up the DB messageId
  const dbMessageId = await getLastEmptyAssistantMessageId(sessionId);

  if (dbMessageId) {
    registerMessageIdMapping(sdkMessageId, dbMessageId);
    console.log(`[MAPPING] SDK: ${sdkMessageId} -> DB: ${dbMessageId}`);
    return dbMessageId;
  }

  console.warn(`[MAPPING] Failed to find DB message for SDK: ${sdkMessageId}`);
  return null;
};

/**
 * Save a part to the database using the mapped DB messageId
 */
const savePartToDatabase = async (
  sessionId: string,
  sdkMessageId: string,
  part: any
): Promise<boolean> => {
  // Get or create mapping
  let dbMessageId = getDbMessageId(sdkMessageId);
  
  // If no mapping exists yet, try to create one
  if (dbMessageId === sdkMessageId && !hasMessageIdMapping(sdkMessageId)) {
    const mappedId = await ensureMessageIdMapping(sdkMessageId, sessionId);
    if (mappedId) {
      dbMessageId = mappedId;
    } else {
      console.warn(`[DB SAVE] No mapping for ${sdkMessageId}, save will likely fail`);
      return false;
    }
  }

  try {
    const success = await appendMessagePart(sessionId, dbMessageId, part);
    if (success) {
      console.log(`[DB SAVE] Saved ${part.type} part to message: ${dbMessageId}`);
    }
    return success;
  } catch (err) {
    console.error(`[DB SAVE] Failed to save ${part.type} part:`, err);
    return false;
  }
};

/**
 * Handle message.part.updated events
 * - Stores parts incrementally to state AND database
 * - Sends SSE events for frontend real-time updates
 */
export const handleMessagePartUpdated = async (properties: MessagePartProperties): Promise<void> => {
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

  // Get or create message state (using SDK messageId for in-memory tracking)
  const msgState = getMessageState(messageId, sessionId || undefined);

  // Register SDK->DB mapping on first encounter
  if (isNewAssistantMessage && sessionId) {
    console.log(`[MESSAGE] New assistant message detected: ${messageId}`);
    
    // Ensure mapping exists before any DB operations
    await ensureMessageIdMapping(messageId, sessionId);
    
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

    // Store to DB incrementally (using mapped ID)
    if (sessionId) {
      savePartToDatabase(sessionId, messageId, {
        id: reasoningPart.id,
        type: 'reasoning',
        text: reasoningPart.text,
        timestamp: reasoningPart.timestamp,
        order: reasoningPart.order,
      });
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
      textStarted: hasTextStarted(messageId),
    });
  }

  // TEXT (final response)
  else if (part.type === 'text' && part.text) {
    const textPart = addTextPart(messageId, partId, part.text);
    const textJustStarted = msgState.textParts.size === 1 && isNewPart;

    console.log(`[TEXT]: ${part.text.substring(0, 50)}...`);

    // Store to DB incrementally (using mapped ID)
    if (sessionId) {
      savePartToDatabase(sessionId, messageId, {
        id: textPart.id,
        type: 'text',
        text: textPart.text,
        timestamp: textPart.timestamp,
        order: textPart.order,
      });
    }

    // Send SSE
    sendSSE('agent_stream', {
      id: partId,
      messageId: messageId,
      sessionId: sessionId,
      text: part.text,
      delta: properties.delta,
      isNew: isNewPart,
      contentType: 'text',
      streamStatus: isNewPart ? 'start' : 'streaming',
      thinkingComplete: textJustStarted,
    });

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

    // Save ALL tool states, not just completed
    // This ensures we have complete history
    // The DB will update existing entries by part ID
    if (sessionId) {
      const toolPartForDb = {
        id: toolPart.id,
        type: 'tool' as const,
        tool: toolPart.tool,
        status: toolPart.status,
        displayType: toolPart.displayType,
        title: toolPart.title,
        input: toolPart.input,
        output: toolPart.output,
        parsedData: toolPart.parsedData,
        timestamp: toolPart.timestamp,
        order: toolPart.order,
      };

      // Save all states - DB will merge/update
      savePartToDatabase(sessionId, messageId, toolPartForDb);

      if (status === 'completed' || status === 'error') {
        console.log(`[TOOL COMPLETE] ${toolName}: output size = ${
          typeof output === 'string' ? output.length : JSON.stringify(output).length
        } bytes`);
      }
    }

    // Send SSE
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

    // Record usage analytics
    if (state.currentSessionId && (info.cost !== undefined || info.tokens !== undefined)) {
      const dbMessageId = getDbMessageId(info.id) || info.id;
      const t = info.tokens as any;
      const input = t?.input || 0;
      const output = t?.output || 0;
      const reasoning = t?.reasoning || 0;
      const cacheRead = t?.cache?.read || 0;
      const cacheWrite = t?.cache?.write || 0;
      const total = t?.total || (input + output + reasoning);

      recordUsage(
        state.currentSessionId,
        dbMessageId,
        state.currentModel,
        state.currentProvider,
        info.cost || 0,
        { total, input, output, reasoning, cache: { read: cacheRead, write: cacheWrite } }
      );
    }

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
  mappingAttempted.clear();
  console.log('[MESSAGE] Message tracking reset');
};

/**
 * Set current assistant message ID manually (for cases where parts haven't arrived yet)
 */
export const setCurrentAssistantMessageId = (messageId: string): void => {
  currentAssistantMessageId = messageId;
  console.log(`[MESSAGE] Assistant message ID set manually: ${messageId}`);
};