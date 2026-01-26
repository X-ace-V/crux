// listeners/messageHandlers.js
import { state } from '../state.js';
import { sendSSE } from '../services/sse.js';
import { parseToolData } from '../utils/toolParser.js';

export const handleMessagePartUpdated = (properties) => {
  const part = properties.part;
  if (!part) return;

  const partId = part.id;
  const previousContent = state.messageParts.get(partId);

  // Text streaming
  if (part.type === 'text' && part.text) {
    const isNew = !previousContent;
    state.messageParts.set(partId, part.text);

    console.log(`[TEXT]: ${part.text.substring(0, 50)}...`);
    sendSSE('agent_stream', {
      id: partId,
      messageId: part.messageID,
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
      messageId: part.messageID,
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

    const parsed = parseToolData(toolName, input, output, status, metadata);

    sendSSE('agent_tool', {
      id: partId,
      messageId: part.messageID,
      callId: part.callID,
      title: part.state?.title,
      ...parsed,
    });
  }

  // Step markers
  else if (part.type === 'step-start') {
    sendSSE('step_start', { id: partId, messageId: part.messageID });
  }

  else if (part.type === 'step-finish') {
    sendSSE('step_finish', {
      id: partId,
      messageId: part.messageID,
      reason: part.reason,
      cost: part.cost,
      tokens: part.tokens,
    });
  }
};

export const handleMessageUpdated = (properties) => {
  const info = properties.info;
  if (!info) return;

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