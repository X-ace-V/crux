// utils/messageStateHelpers.ts
import {
  state,
  SessionState,
  MessageState,
  ReasoningPart,
  TextPart,
  ToolCallPart,
  FileDiffPart,
} from '../state.js';

// ============================================
// Helper to get the session state to operate on.
// If an explicit sessionState is passed, use it.
// Otherwise fall back to the legacy global `state` proxy.
// ============================================

const getTarget = (sessionState?: SessionState) => {
  if (sessionState) return sessionState;
  // Legacy fallback — uses the proxy which delegates to the active session
  return state as unknown as Pick<SessionState, 'messageStates' | 'pendingMessageIds' | 'sdkToDbMessageId'>;
};

// SDK to DB MessageId Mapping Functions

/**
 * Register a mapping from SDK messageId to DB messageId
 */
export const registerMessageIdMapping = (sdkMessageId: string, dbMessageId: string, sessionState?: SessionState): void => {
  const target = getTarget(sessionState);
  target.sdkToDbMessageId.set(sdkMessageId, dbMessageId);
  console.log(`[STATE] Registered messageId mapping: ${sdkMessageId} -> ${dbMessageId}`);
};

/**
 * Get the DB messageId for a given SDK messageId
 * Returns the original ID if no mapping exists
 */
export const getDbMessageId = (sdkMessageId: string, sessionState?: SessionState): string => {
  const target = getTarget(sessionState);
  const dbId = target.sdkToDbMessageId.get(sdkMessageId);
  if (dbId) {
    return dbId;
  }
  // No mapping found - return original (might already be a DB ID)
  return sdkMessageId;
};

/**
 * Check if we have a mapping for this SDK messageId
 */
export const hasMessageIdMapping = (sdkMessageId: string, sessionState?: SessionState): boolean => {
  const target = getTarget(sessionState);
  return target.sdkToDbMessageId.has(sdkMessageId);
};

/**
 * Get all current mappings (for debugging)
 */
export const getAllMessageIdMappings = (sessionState?: SessionState): Map<string, string> => {
  const target = getTarget(sessionState);
  return new Map(target.sdkToDbMessageId);
};

/**
 * Clear a specific mapping
 */
export const clearMessageIdMapping = (sdkMessageId: string, sessionState?: SessionState): void => {
  const target = getTarget(sessionState);
  target.sdkToDbMessageId.delete(sdkMessageId);
};

/**
 * Clear all mappings (call on session reset)
 */
export const clearAllMessageIdMappings = (sessionState?: SessionState): void => {
  const target = getTarget(sessionState);
  target.sdkToDbMessageId.clear();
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
  agentName: null,
});

/**
 * Get or create message state for a specific messageId
 * Uses SDK messageId for state management (consistent across the session)
 */
export const getMessageState = (messageId: string, sessionId?: string, sessionState?: SessionState): MessageState => {
  const target = getTarget(sessionState);
  let msgState = target.messageStates.get(messageId);

  if (!msgState) {
    msgState = createEmptyMessageState(
      messageId,
      sessionId || ''
    );
    target.messageStates.set(messageId, msgState);
    target.pendingMessageIds.add(messageId);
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
  text: string,
  sessionState?: SessionState,
): ReasoningPart => {
  const msgState = getMessageState(messageId, undefined, sessionState);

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
  text: string,
  sessionState?: SessionState,
): TextPart => {
  const msgState = getMessageState(messageId, undefined, sessionState);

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
  title?: string,
  sessionState?: SessionState,
): ToolCallPart => {
  const msgState = getMessageState(messageId, undefined, sessionState);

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

    // Debug: check if stitch parsedData has normalized screens
    if (tool.includes('stitch') && parsedData?.screens?.length > 0) {
      console.log(`[STATE DEBUG] ${tool} parsedData.screens[0]:`, JSON.stringify(parsedData.screens[0] ?? null).substring(0, 200));
    }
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
  filePath: string,
  operation: FileDiffPart['operation'],
  summary: { added: number; removed: number },
  hunks: any[],
  raw?: string,
  sessionState?: SessionState,
): FileDiffPart => {
  const msgState = getMessageState(messageId, undefined, sessionState);

  console.log(`[STATE] addFileDiffPart:`, {
    messageId,
    partId,
    path: filePath,
    operation,
    summary,
    hunksCount: hunks?.length || 0,
  });

  // Check if diff for this path already exists
  let existingByPath: FileDiffPart | undefined;
  let existingPartId: string | undefined;

  for (const [key, diff] of msgState.fileDiffs.entries()) {
    if (diff.path === filePath) {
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

    console.log(`[STATE] Updated existing diff for: ${filePath}, hunks: ${mergedHunks.length}`);
    return existingByPath;
  }

  // Create new diff entry - order will be derived from part ID during retrieval
  const part: FileDiffPart = {
    id: partId,
    type: 'file_diff',
    path: filePath,
    operation,
    summary: summary || { added: 0, removed: 0 },
    hunks: hunks || [],
    raw,
    timestamp: Date.now(),
    order: 0, // Placeholder - actual order derived from ULID sorting
  };

  msgState.fileDiffs.set(partId, part);
  msgState.parts.push(part);

  console.log(`[STATE] Added new diff: ${filePath}`);
  return part;
};

// State Query Functions

/**
 * Check if text streaming has started for a message
 */
export const hasTextStarted = (messageId: string, sessionState?: SessionState): boolean => {
  const target = getTarget(sessionState);
  const msgState = target.messageStates.get(messageId);
  return msgState?.hasTextStarted || false;
};

/**
 * Mark a message as complete
 */
export const markMessageComplete = (messageId: string, sessionState?: SessionState): void => {
  const target = getTarget(sessionState);
  const msgState = target.messageStates.get(messageId);
  if (msgState) {
    msgState.isComplete = true;
  }
};

/**
 * Get combined text from all text parts (returns latest)
 */
export const getFinalText = (messageId: string, sessionState?: SessionState): string => {
  const target = getTarget(sessionState);
  const msgState = target.messageStates.get(messageId);
  if (!msgState) return '';

  const textParts = Array.from(msgState.textParts.values());
  if (textParts.length === 0) return '';

  // Return the most recent text part's content
  return textParts[textParts.length - 1]?.text || '';
};

/**
 * Get combined reasoning from all reasoning parts
 */
export const getFinalReasoning = (messageId: string, sessionState?: SessionState): string => {
  const target = getTarget(sessionState);
  const msgState = target.messageStates.get(messageId);
  if (!msgState) return '';

  return Array.from(msgState.reasoningParts.values())
    .sort((a, b) => a.order - b.order)
    .map((p) => p.text)
    .join('\n\n');
};

/**
 * Get all parts for a message (sorted by order)
 * Returns ALL parts including pending tools (for complete history)
 */
export const getAllParts = (messageId: string, sessionState?: SessionState): Array<ReasoningPart | TextPart | ToolCallPart | FileDiffPart> => {
  const target = getTarget(sessionState);
  const msgState = target.messageStates.get(messageId);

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
export const clearMessageState = (messageId: string, sessionState?: SessionState): void => {
  const target = getTarget(sessionState);
  target.messageStates.delete(messageId);
  target.pendingMessageIds.delete(messageId);
};

/**
 * Clear all pending messages (called after session.idle saves everything)
 * Also clears the SDK->DB mappings for those messages
 */
export const clearAllPendingMessages = (sessionState?: SessionState): void => {
  const target = getTarget(sessionState);
  console.log(`[STATE] Clearing ${target.pendingMessageIds.size} pending messages`);

  for (const messageId of target.pendingMessageIds) {
    target.messageStates.delete(messageId);
    // Also clear mapping if this was an SDK messageId
    target.sdkToDbMessageId.delete(messageId);
  }
  target.pendingMessageIds.clear();
};

/**
 * Get all pending message IDs
 */
export const getPendingMessageIds = (sessionState?: SessionState): string[] => {
  const target = getTarget(sessionState);
  return Array.from(target.pendingMessageIds);
};
