// listeners/messageHandlers.js
import { state } from '../state.js';
import { sendSSE } from '../services/sse.js';
import { parseToolData } from '../utils/toolParser.js';

// Track message roles by messageID
const messageRoles = new Map();

export const handleMessagePartUpdated = (properties) => {
  const part = properties.part;
  if (!part) return;

  const messageId = part.messageID;
  const partId = part.id;

  // Skip user messages (their parts shouldn't stream to frontend)
  if (messageRoles.get(messageId) === 'user') {
    return;
  }

  const previousContent = state.messageParts.get(partId);

  // Text streaming
  if (part.type === 'text' && part.text) {
    const isNew = !previousContent;
    state.messageParts.set(partId, part.text);

    console.log(`[TEXT]: ${part.text.substring(0, 50)}...`);
    sendSSE('agent_stream', {
      id: partId,
      messageId: messageId,
      text: part.text,
      delta: properties.delta,
      isNew,
    });
  }

  // Reasoning/thinking
  else if (part.type === 'reasoning' && part.text) {
    const isNew = !previousContent;
    state.messageParts.set(partId, part.text);

    console.log(`[REASONING]: ${part.text.substring(0, 50)}...`);
    sendSSE('agent_reasoning', {
      id: partId,
      messageId: messageId,
      text: part.text,
      delta: properties.delta,
      isNew,
    });
  }

  // Tool calls - parse and send structured data
  else if (part.type === 'tool') {
    const toolName = part.tool;
    const status = part.state?.status;
    const input = part.state?.input;
    const output = part.state?.output;
    const metadata = part.state?.metadata;

    console.log(`[TOOL]: ${toolName} - ${status}`);


    // Debug log - only when tool completes
    if (status === 'completed') {
      console.log(`[TOOL COMPLETE ${toolName}]:`, JSON.stringify({
        input,
        output,
        metadata
      }, null, 2));
    }

    const parsed = parseToolData(toolName, input, output, status, metadata);

    sendSSE('agent_tool', {
      id: partId,
      messageId: messageId,
      callId: part.callID,
      title: part.state?.title,
      ...parsed,
    });
  }

  // Step markers
  else if (part.type === 'step-start') {
    sendSSE('step_start', { id: partId, messageId: messageId });
  }

  else if (part.type === 'step-finish') {
    sendSSE('step_finish', {
      id: partId,
      messageId: messageId,
      reason: part.reason,
      cost: part.cost,
      tokens: part.tokens,
    });
  }
};

export const handleMessageUpdated = (properties) => {
  const info = properties.info;
  if (!info) return;

  // Track message role as soon as we see it
  if (info.id && info.role) {
    messageRoles.set(info.id, info.role);
  }

  // Only send completion event for assistant messages that are done
  if (info.role === 'assistant' && info.time?.completed) {
    console.log(`[MESSAGE COMPLETE]: ${info.id}`);
    sendSSE('message_complete', {
      id: info.id,
      sessionId: info.sessionID,
      role: info.role,
      cost: info.cost,
      tokens: info.tokens,
      finish: info.finish,
    });
  }
};