// listeners/messageHandlers.ts
import { state, resetMessageAccumulator } from '../state.js';
import { sendSSE } from '../services/sse.js';
import { parseToolData } from '../utils/toolParser.js';
import { updateLastEmptyAssistantMessage } from '../services/database.js';

// Track message roles by messageID
const messageRoles = new Map<string, string>();

// Track active streams to send proper end events
const streamTracking = {
  activeReasoningPartId: null as string | null,
  activeTextPartId: null as string | null,
  lastMessageId: null as string | null,
};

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
 * Send end event for active reasoning stream
 */
const endReasoningStream = (messageId: string, sessionId: string): void => {
  if (streamTracking.activeReasoningPartId) {
    const lastReasoningContent = state.messageParts.get(streamTracking.activeReasoningPartId);
    
    sendSSE('agent_reasoning', {
      id: streamTracking.activeReasoningPartId,
      messageId: messageId,
      sessionId: sessionId,
      text: lastReasoningContent || '',
      delta: undefined,
      isNew: false,
      contentType: 'reasoning',
      streamStatus: 'end',
    });

    console.log(`[REASONING STREAM END]`);
    streamTracking.activeReasoningPartId = null;
  }
};

/**
 * Send end event for active text stream
 */
const endTextStream = (messageId: string, sessionId: string): void => {
  if (streamTracking.activeTextPartId) {
    const lastTextContent = state.messageParts.get(streamTracking.activeTextPartId);
    
    sendSSE('agent_stream', {
      id: streamTracking.activeTextPartId,
      messageId: messageId,
      sessionId: sessionId,
      text: lastTextContent || '',
      delta: undefined,
      isNew: false,
      contentType: 'text',
      streamStatus: 'end',
    });

    console.log(`[TEXT STREAM END]`);
    streamTracking.activeTextPartId = null;
  }
};

export const handleMessagePartUpdated = (properties: MessagePartProperties): void => {
  const part = properties.part;
  if (!part) return;

  const messageId: string = part.messageID;
  const partId: string = part.id;

  // Skip user messages (their parts shouldn't stream to frontend)
  if (messageRoles.get(messageId) === 'user') {
    return;
  }

  const previousContent = state.messageParts.get(partId);

  // Text streaming
  if (part.type === 'text' && part.text) {
    const isNew = !previousContent;
    
    // If text is starting and reasoning was active, end reasoning first
    if (isNew && streamTracking.activeReasoningPartId) {
      endReasoningStream(messageId, state.currentSessionId!);
    }

    // Track this as active text stream
    if (isNew) {
      streamTracking.activeTextPartId = partId;
    }

    state.messageParts.set(partId, part.text);

    console.log(`[TEXT]: ${part.text.substring(0, 50)}...`);
    sendSSE('agent_stream', {
      id: partId,
      messageId: messageId,
      sessionId: state.currentSessionId,
      text: part.text,
      delta: properties.delta,
      isNew,
      contentType: 'text',
      streamStatus: isNew ? 'start' : 'streaming',
    });
  }

  // Reasoning/thinking
  else if (part.type === 'reasoning' && part.text) {
    const isNew = !previousContent;
    
    // Track this as active reasoning stream
    if (isNew) {
      streamTracking.activeReasoningPartId = partId;
    }

    state.messageParts.set(partId, part.text);

    // Accumulate reasoning
    state.messageAccumulator.reasoning = part.text;

    console.log(`[REASONING]: ${part.text.substring(0, 50)}...`);
    sendSSE('agent_reasoning', {
      id: partId,
      messageId: messageId,
      sessionId: state.currentSessionId,
      text: part.text,
      delta: properties.delta,
      isNew,
      contentType: 'reasoning',
      streamStatus: isNew ? 'start' : 'streaming',
    });
  }

  // Tool calls - parse and send structured data
  else if (part.type === 'tool') {
    const toolName: string = part.tool;
    const status = part.state?.status;
    const input = part.state?.input;
    const output = part.state?.output;
    const metadata = part.state?.metadata;

    console.log(`[TOOL]: ${toolName} - ${status}`);

    const parsed = parseToolData(toolName, input, output, status, metadata);

    // Accumulate tool call
    const toolCall = {
      id: partId,
      tool: toolName,
      status: status || 'pending',
      displayType: parsed.displayType,
      title: part.state?.title,
      input: input || {},
      output: output || {},
      timestamp: Date.now(),
    };

    // Update or add tool call in accumulator
    const existingIndex = state.messageAccumulator.toolCalls.findIndex(t => t.id === partId);
    if (existingIndex >= 0) {
      state.messageAccumulator.toolCalls[existingIndex] = toolCall;
    } else {
      state.messageAccumulator.toolCalls.push(toolCall);
    }

    // Debug log - only when tool completes
    if (status === 'completed') {
      console.log(`[TOOL COMPLETE ${toolName}]:`, JSON.stringify({
        input,
        output,
        metadata,
      }, null, 2));
    }

    sendSSE('agent_tool', {
      id: partId,
      messageId: messageId,
      sessionId: state.currentSessionId,
      callId: part.callID,
      title: part.state?.title,
      contentType: 'tool',
      streamStatus: 'complete',
      ...parsed,
    });
  }

  // Step markers
  else if (part.type === 'step-start') {
    sendSSE('step_start', { 
      id: partId, 
      messageId: messageId,
      contentType: 'system',
      streamStatus: 'start',
    });
  }

  else if (part.type === 'step-finish') {
    sendSSE('step_finish', {
      id: partId,
      messageId: messageId,
      reason: part.reason,
      cost: part.cost,
      tokens: part.tokens,
      contentType: 'system',
      streamStatus: 'complete',
    });
  }
};

export const handleMessageUpdated = (properties: MessageUpdatedProperties): void => {
  const info = properties.info;
  if (!info) return;

  // Track message role as soon as we see it
  if (info.id && info.role) {
    messageRoles.set(info.id, info.role);
  }

  // Only send completion event for assistant messages that are done
  if (info.role === 'assistant' && info.time?.completed) {
    console.log(`[MESSAGE COMPLETE]: ${info.id}`);

    const sessionId = state.currentSessionId;

    if (sessionId && info.id) {
      // End any active streams before sending message_complete
      if (streamTracking.activeReasoningPartId) {
        endReasoningStream(info.id, sessionId);
      }
      if (streamTracking.activeTextPartId) {
        endTextStream(info.id, sessionId);
      }

      // Get the accumulated text content
      let fullText = '';
      for (const content of state.messageParts.values()) {
        if (content) {
          fullText = content; // Take the latest (text parts overwrite)
        }
      }

      // Get accumulated data
      const { toolCalls, reasoning, fileDiffs } = state.messageAccumulator;

      console.log(`[SAVING] Session: ${sessionId}, Text: ${fullText.length} chars, Tools: ${toolCalls.length}, Diffs: ${fileDiffs.length}`);

      // Store everything to database
      updateLastEmptyAssistantMessage(
        sessionId,
        fullText,
        toolCalls.length > 0 ? toolCalls : undefined,
        reasoning || undefined,
        fileDiffs.length > 0 ? fileDiffs : undefined
      ).catch((err) =>
        console.error('[DB] Failed to store message:', err)
      );

      // Reset accumulator for next message
      resetMessageAccumulator();
    }

    sendSSE('message_complete', {
      id: info.id,
      sessionId: sessionId,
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