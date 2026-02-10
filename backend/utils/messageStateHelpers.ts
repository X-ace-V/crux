// utils/messageStateHelpers.ts
import {
  state,
  MessageState,
  ReasoningPart,
  TextPart,
  ToolCallPart,
  FileDiffPart,
} from '../state.js';

// SDK to DB MessageId Mapping Functions

/**
 * Register a mapping from SDK messageId to DB messageId
 */
export const registerMessageIdMapping = (sdkMessageId: string, dbMessageId: string): void => {
  state.sdkToDbMessageId.set(sdkMessageId, dbMessageId);
  console.log(`[STATE] Registered messageId mapping: ${sdkMessageId} -> ${dbMessageId}`);
};

/**
 * Get the DB messageId for a given SDK messageId
 * Returns the original ID if no mapping exists
 */
export const getDbMessageId = (sdkMessageId: string): string => {
  const dbId = state.sdkToDbMessageId.get(sdkMessageId);
  if (dbId) {
    return dbId;
  }
  // No mapping found - return original (might already be a DB ID)
  return sdkMessageId;
};

/**
 * Check if we have a mapping for this SDK messageId
 */
export const hasMessageIdMapping = (sdkMessageId: string): boolean => {
  return state.sdkToDbMessageId.has(sdkMessageId);
};

/**
 * Get all current mappings (for debugging)
 */
export const getAllMessageIdMappings = (): Map<string, string> => {
  return new Map(state.sdkToDbMessageId);
};

/**
 * Clear a specific mapping
 */
export const clearMessageIdMapping = (sdkMessageId: string): void => {
  state.sdkToDbMessageId.delete(sdkMessageId);
};

/**
 * Clear all mappings (call on session reset)
 */
export const clearAllMessageIdMappings = (): void => {
  state.sdkToDbMessageId.clear();
  console.log(`[STATE] Cleared all messageId mappings`);
};

// Message State Management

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
  hasTextStarted: false,
  isComplete: false,
});

/**
 * Get or create message state for a specific messageId
 * Uses SDK messageId for state management (consistent across the session)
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
    console.log(`[STATE] Created new message state for: ${messageId}`);
  }

  return msgState;
};

// Part Addition Functions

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
    console.log(`[STATE] Updated reasoning part: ${partId}, length: ${text.length}`);
  } else {
    // Create new - order will be derived from part ID (ULID) during retrieval
    part = {
      id: partId,
      type: 'reasoning',
      text,
      timestamp: Date.now(),
      order: 0, // Placeholder - actual order derived from ULID sorting
    };
    msgState.reasoningParts.set(partId, part);
    msgState.parts.push(part);
    console.log(`[STATE] Added new reasoning part: ${partId}`);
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
    console.log(`[STATE] Text streaming started for message: ${messageId}`);
  }

  let part = msgState.textParts.get(partId);

  if (part) {
    // Update existing
    part.text = text;
    part.timestamp = Date.now();
  } else {
    // Create new - order will be derived from part ID (ULID) during retrieval
    part = {
      id: partId,
      type: 'text',
      text,
      timestamp: Date.now(),
      order: 0, // Placeholder - actual order derived from ULID sorting
    };
    msgState.textParts.set(partId, part);
    msgState.parts.push(part);
    console.log(`[STATE] Added new text part: ${partId}`);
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
  parsedData: Record<string, any>,
  title?: string
): ToolCallPart => {
  const msgState = getMessageState(messageId);

  let part = msgState.toolCalls.get(partId);

  if (part) {
    // Update existing - only update if we have better data
    const prevStatus = part.status;
    part.status = status;
    if (Object.keys(input).length > 0) part.input = input;
    if (Object.keys(output).length > 0) part.output = output;
    if (Object.keys(parsedData).length > 0) part.parsedData = parsedData;
    if (title) part.title = title;
    part.displayType = displayType;
    part.timestamp = Date.now();

    console.log(`[STATE] Updated tool: ${tool} (${prevStatus} -> ${status}), hasOutput: ${Object.keys(output).length > 0}`);
  } else {
    // Create new tool call part - order will be derived from part ID (ULID) during retrieval
    part = {
      id: partId,
      type: 'tool',
      tool,
      status,
      displayType,
      title,
      input,
      output,
      parsedData,
      timestamp: Date.now(),
      order: 0, // Placeholder - actual order derived from ULID sorting
    };
    
    msgState.toolCalls.set(partId, part);
    msgState.parts.push(part);

    console.log(`[STATE] Added new tool: ${tool} (${status}), messageId: ${messageId}`);
  }

  return part;
};

/**
 * Add or update a file diff part
 * - Deduplicates by file path (consolidates multiple edits to same file)
 * - Accumulates summary counts for multiple edits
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

  console.log(`[STATE] addFileDiffPart:`, {
    messageId,
    partId,
    path,
    operation,
    summary,
    hunksCount: hunks?.length || 0,
  });

  // Check if diff for this path already exists
  let existingByPath: FileDiffPart | undefined;
  let existingPartId: string | undefined;

  for (const [key, diff] of msgState.fileDiffs.entries()) {
    if (diff.path === path) {
      existingByPath = diff;
      existingPartId = key;
      break;
    }
  }

  if (existingByPath && existingPartId) {
    // Merge hunks and summary
    const mergedHunks = [...(existingByPath.hunks || []), ...(hunks || [])];
    const mergedSummary = {
      added: (existingByPath.summary?.added || 0) + (summary?.added || 0),
      removed: (existingByPath.summary?.removed || 0) + (summary?.removed || 0),
    };
    const mergedRaw = existingByPath.raw && raw 
      ? `${existingByPath.raw}\n\n${raw}` 
      : (raw || existingByPath.raw);

    existingByPath.operation = operation;
    existingByPath.summary = mergedSummary;
    existingByPath.hunks = mergedHunks;
    existingByPath.raw = mergedRaw;
    existingByPath.timestamp = Date.now();

    console.log(`[STATE] Updated existing diff for: ${path}, hunks: ${mergedHunks.length}`);
    return existingByPath;
  }

  // Create new diff entry - order will be derived from part ID during retrieval
  const part: FileDiffPart = {
    id: partId,
    type: 'file_diff',
    path,
    operation,
    summary: summary || { added: 0, removed: 0 },
    hunks: hunks || [],
    raw,
    timestamp: Date.now(),
    order: 0, // Placeholder - actual order derived from ULID sorting
  };

  msgState.fileDiffs.set(partId, part);
  msgState.parts.push(part);

  console.log(`[STATE] Added new diff: ${path}`);
  return part;
};

// State Query Functions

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
 * Returns ALL tools regardless of status
 */
export const getToolCalls = (messageId: string): ToolCallPart[] => {
  const msgState = state.messageStates.get(messageId);
  
  if (!msgState) {
    console.log(`[STATE] getToolCalls: No message state found for ${messageId}`);
    return [];
  }

  // Sort by part ID (ULID) for chronological order
  const tools = Array.from(msgState.toolCalls.values()).sort((a, b) => a.id.localeCompare(b.id));
  
  console.log(`[STATE] getToolCalls for ${messageId}:`, {
    count: tools.length,
    tools: tools.map(t => `${t.tool}(${t.status})`),
  });

  return tools;
};

/**
 * Get all file diffs for a message (sorted by order)
 */
export const getFileDiffs = (messageId: string): FileDiffPart[] => {
  const msgState = state.messageStates.get(messageId);
  
  if (!msgState) {
    console.log(`[STATE] getFileDiffs: No message state found for ${messageId}`);
    return [];
  }

  // Sort by part ID (ULID) for chronological order
  const diffs = Array.from(msgState.fileDiffs.values()).sort((a, b) => a.id.localeCompare(b.id));
  
  console.log(`[STATE] getFileDiffs for ${messageId}:`, {
    count: diffs.length,
    paths: diffs.map(d => d.path),
  });

  return diffs;
};

/**
 * Get all parts for a message (sorted by order)
 * Returns ALL parts including pending tools (for complete history)
 */
export const getAllParts = (messageId: string): Array<ReasoningPart | TextPart | ToolCallPart | FileDiffPart> => {
  const msgState = state.messageStates.get(messageId);
  
  if (!msgState) {
    console.log(`[STATE] getAllParts: No message state found for ${messageId}`);
    return [];
  }

  // Deduplicate by ID
  const seenIds = new Set<string>();
  const uniqueParts: Array<ReasoningPart | TextPart | ToolCallPart | FileDiffPart> = [];

  for (const part of msgState.parts) {
    if (!seenIds.has(part.id)) {
      seenIds.add(part.id);
      uniqueParts.push(part);
    }
  }

  // Sort by part ID (ULID) - ULIDs are lexicographically sortable in chronological order
  const sortedParts = uniqueParts.sort((a, b) => a.id.localeCompare(b.id));

  console.log(`[STATE] getAllParts for ${messageId}:`, {
    totalInArray: msgState.parts.length,
    uniqueCount: sortedParts.length,
    byType: {
      reasoning: sortedParts.filter(p => p.type === 'reasoning').length,
      text: sortedParts.filter(p => p.type === 'text').length,
      tool: sortedParts.filter(p => p.type === 'tool').length,
      file_diff: sortedParts.filter(p => p.type === 'file_diff').length,
    },
  });

  return sortedParts;
};

// Cleanup Functions

/**
 * Clear state for a specific message (after saving to DB)
 */
export const clearMessageState = (messageId: string): void => {
  state.messageStates.delete(messageId);
  state.pendingMessageIds.delete(messageId);
};

/**
 * Clear all pending messages (called after session.idle saves everything)
 * Also clears the SDK->DB mappings for those messages
 */
export const clearAllPendingMessages = (): void => {
  console.log(`[STATE] Clearing ${state.pendingMessageIds.size} pending messages`);
  
  for (const messageId of state.pendingMessageIds) {
    state.messageStates.delete(messageId);
    // Also clear mapping if this was an SDK messageId
    state.sdkToDbMessageId.delete(messageId);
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
  state.sdkToDbMessageId.clear();
  console.log(`[STATE] Full state reset completed`);
};