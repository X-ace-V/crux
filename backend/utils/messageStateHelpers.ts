// utils/messageStateHelpers.ts
import {
  state,
  MessageState,
  ReasoningPart,
  TextPart,
  ToolCallPart,
  FileDiffPart,
} from '../state.js';

// ============================================
// Message State Management
// ============================================

/**
 * Create empty message state
 */
const createEmptyMessageState = (messageId: string, sessionId: string): MessageState => ({
  messageId,
  sessionId,
  parts: [],
  textParts: new Map(),
  reasoningParts: new Map(),
  toolCalls: new Map(),
  fileDiffs: new Map(),
  partOrderCounter: 0,
  hasTextStarted: false,
  isComplete: false,
});

/**
 * Get or create message state for a specific messageId
 */
export const getMessageState = (messageId: string, sessionId?: string): MessageState => {
  let msgState = state.messageStates.get(messageId);

  if (!msgState) {
    msgState = createEmptyMessageState(
      messageId,
      sessionId || state.currentSessionId || ''
    );
    state.messageStates.set(messageId, msgState);
    state.pendingMessageIds.add(messageId);
  }

  return msgState;
};

// ============================================
// Part Addition Functions
// ============================================

/**
 * Add a reasoning part to a message
 */
export const addReasoningPart = (
  messageId: string,
  partId: string,
  text: string
): ReasoningPart => {
  const msgState = getMessageState(messageId);

  let part = msgState.reasoningParts.get(partId);

  if (part) {
    // Update existing
    part.text = text;
    part.timestamp = Date.now();
  } else {
    // Create new
    part = {
      id: partId,
      type: 'reasoning',
      text,
      timestamp: Date.now(),
      order: msgState.partOrderCounter++,
    };
    msgState.reasoningParts.set(partId, part);
    msgState.parts.push(part);
  }

  return part;
};

/**
 * Add a text part to a message
 */
export const addTextPart = (
  messageId: string,
  partId: string,
  text: string
): TextPart => {
  const msgState = getMessageState(messageId);

  // Mark that text has started (signals "done thinking")
  if (!msgState.hasTextStarted) {
    msgState.hasTextStarted = true;
  }

  let part = msgState.textParts.get(partId);

  if (part) {
    // Update existing
    part.text = text;
    part.timestamp = Date.now();
  } else {
    // Create new
    part = {
      id: partId,
      type: 'text',
      text,
      timestamp: Date.now(),
      order: msgState.partOrderCounter++,
    };
    msgState.textParts.set(partId, part);
    msgState.parts.push(part);
  }

  return part;
};

/**
 * Add or update a tool call part
 */
export const addToolCallPart = (
  messageId: string,
  partId: string,
  tool: string,
  status: ToolCallPart['status'],
  displayType: string,
  input: Record<string, any>,
  output: Record<string, any>,
  title?: string
): ToolCallPart => {
  const msgState = getMessageState(messageId);

  let part = msgState.toolCalls.get(partId);

  if (part) {
    // Update existing
    part.status = status;
    part.input = input;
    part.output = output;
    part.title = title;
    part.timestamp = Date.now();
  } else {
    // Create new
    part = {
      id: partId,
      type: 'tool',
      tool,
      status,
      displayType,
      title,
      input,
      output,
      timestamp: Date.now(),
      order: msgState.partOrderCounter++,
    };
    msgState.toolCalls.set(partId, part);
    msgState.parts.push(part);
  }

  return part;
};

/**
 * Add or update a file diff part
 */
export const addFileDiffPart = (
  messageId: string,
  partId: string,
  path: string,
  operation: FileDiffPart['operation'],
  summary: { added: number; removed: number },
  hunks: any[],
  raw?: string
): FileDiffPart => {
  const msgState = getMessageState(messageId);

  // Check if diff for this path already exists
  const existingByPath = Array.from(msgState.fileDiffs.values()).find(
    (d) => d.path === path
  );

  if (existingByPath) {
    // Update existing
    existingByPath.operation = operation;
    existingByPath.summary = summary;
    existingByPath.hunks = hunks;
    existingByPath.raw = raw;
    existingByPath.timestamp = Date.now();
    return existingByPath;
  }

  // Create new
  const part: FileDiffPart = {
    id: partId,
    type: 'file_diff',
    path,
    operation,
    summary,
    hunks,
    raw,
    timestamp: Date.now(),
    order: msgState.partOrderCounter++,
  };
  msgState.fileDiffs.set(partId, part);
  msgState.parts.push(part);

  return part;
};

// ============================================
// State Query Functions
// ============================================

/**
 * Check if text streaming has started for a message
 */
export const hasTextStarted = (messageId: string): boolean => {
  const msgState = state.messageStates.get(messageId);
  return msgState?.hasTextStarted || false;
};

/**
 * Mark a message as complete
 */
export const markMessageComplete = (messageId: string): void => {
  const msgState = state.messageStates.get(messageId);
  if (msgState) {
    msgState.isComplete = true;
  }
};

/**
 * Get combined text from all text parts (returns latest)
 */
export const getFinalText = (messageId: string): string => {
  const msgState = state.messageStates.get(messageId);
  if (!msgState) return '';

  const textParts = Array.from(msgState.textParts.values());
  if (textParts.length === 0) return '';

  // Return the most recent text part's content
  return textParts[textParts.length - 1]?.text || '';
};

/**
 * Get combined reasoning from all reasoning parts
 */
export const getFinalReasoning = (messageId: string): string => {
  const msgState = state.messageStates.get(messageId);
  if (!msgState) return '';

  return Array.from(msgState.reasoningParts.values())
    .sort((a, b) => a.order - b.order)
    .map((p) => p.text)
    .join('\n\n');
};

/**
 * Get all tool calls for a message (sorted by order)
 */
export const getToolCalls = (messageId: string): ToolCallPart[] => {
  const msgState = state.messageStates.get(messageId);
  if (!msgState) return [];

  return Array.from(msgState.toolCalls.values()).sort((a, b) => a.order - b.order);
};

/**
 * Get all file diffs for a message (sorted by order)
 */
export const getFileDiffs = (messageId: string): FileDiffPart[] => {
  const msgState = state.messageStates.get(messageId);
  if (!msgState) return [];

  return Array.from(msgState.fileDiffs.values()).sort((a, b) => a.order - b.order);
};

/**
 * Get all parts for a message (sorted by order)
 */
export const getAllParts = (messageId: string): Array<ReasoningPart | TextPart | ToolCallPart | FileDiffPart> => {
  const msgState = state.messageStates.get(messageId);
  if (!msgState) return [];

  return [...msgState.parts].sort((a, b) => a.order - b.order);
};

// ============================================
// Cleanup Functions
// ============================================

/**
 * Clear state for a specific message (after saving to DB)
 */
export const clearMessageState = (messageId: string): void => {
  state.messageStates.delete(messageId);
  state.pendingMessageIds.delete(messageId);
};

/**
 * Clear all pending messages (called after session.idle saves everything)
 */
export const clearAllPendingMessages = (): void => {
  for (const messageId of state.pendingMessageIds) {
    state.messageStates.delete(messageId);
  }
  state.pendingMessageIds.clear();
};

/**
 * Get all pending message IDs
 */
export const getPendingMessageIds = (): string[] => {
  return Array.from(state.pendingMessageIds);
};

/**
 * Reset entire state (for server restart, etc.)
 */
export const resetState = (): void => {
  state.client = null;
  state.session = null;
  state.currentSessionId = null;
  state.messageStates.clear();
  state.pendingMessageIds.clear();
};