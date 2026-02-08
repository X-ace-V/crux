// utils/messageStateHelpers.ts
import {
  state,
  MessageState,
  ReasoningPart,
  TextPart,
  ToolCallPart,
  FileDiffPart,
} from '../state.js';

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
    part.timestamp = Date.now();

    console.log(`[STATE] Updated tool: ${tool} (${prevStatus} -> ${status})`);
  } else {
    // Create new tool call part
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
      order: msgState.partOrderCounter++,
    };
    
    msgState.toolCalls.set(partId, part);
    msgState.parts.push(part);

    console.log(`[STATE] Added new tool: ${tool} (${status}), order: ${part.order}`);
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

  console.log(`[STATE] addFileDiffPart called:`, {
    messageId,
    partId,
    path,
    operation,
    summary,
    hunksCount: hunks?.length || 0,
    existingDiffsCount: msgState.fileDiffs.size,
  });

  // Check if diff for this path already exists (by path, not by partId)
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
    console.log(`[STATE] Updating existing diff for path: ${path}, existing partId: ${existingPartId}`);
    
    // Accumulate hunks and summary instead of replacing
    
    // Merge hunks (append new hunks)
    const mergedHunks = [...(existingByPath.hunks || []), ...(hunks || [])];
    
    // Accumulate summary
    const mergedSummary = {
      added: (existingByPath.summary?.added || 0) + (summary?.added || 0),
      removed: (existingByPath.summary?.removed || 0) + (summary?.removed || 0),
    };
    
    // Append raw diff strings
    const mergedRaw = existingByPath.raw && raw 
      ? `${existingByPath.raw}\n\n${raw}` 
      : (raw || existingByPath.raw);

    // Update existing entry
    existingByPath.operation = operation;
    existingByPath.summary = mergedSummary;
    existingByPath.hunks = mergedHunks;
    existingByPath.raw = mergedRaw;
    existingByPath.timestamp = Date.now();

    console.log(`[STATE] Updated diff:`, {
      path,
      mergedSummary,
      totalHunks: mergedHunks.length,
    });

    return existingByPath;
  }

  // Create new diff entry
  console.log(`[STATE] Creating new diff for path: ${path}`);
  
  const part: FileDiffPart = {
    id: partId,
    type: 'file_diff',
    path,
    operation,
    summary: summary || { added: 0, removed: 0 },
    hunks: hunks || [],
    raw,
    timestamp: Date.now(),
    order: msgState.partOrderCounter++,
  };

  msgState.fileDiffs.set(partId, part);
  msgState.parts.push(part);

  console.log(`[STATE] New diff created:`, {
    id: part.id,
    order: part.order,
    totalDiffs: msgState.fileDiffs.size,
    totalParts: msgState.parts.length,
  });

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
 */
export const getToolCalls = (messageId: string): ToolCallPart[] => {
  const msgState = state.messageStates.get(messageId);
  
  if (!msgState) {
    console.log(`[STATE] getToolCalls: No message state found for ${messageId}`);
    return [];
  }

  const tools = Array.from(msgState.toolCalls.values()).sort((a, b) => a.order - b.order);
  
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

  const diffs = Array.from(msgState.fileDiffs.values()).sort((a, b) => a.order - b.order);
  
  console.log(`[STATE] getFileDiffs for ${messageId}:`, {
    count: diffs.length,
    paths: diffs.map(d => d.path),
  });

  return diffs;
};

/**
 * Get all parts for a message (sorted by order)
 * - Deduplicates parts by id
 * - Filters out incomplete tool calls (pending/running without output)
 */
export const getAllParts = (messageId: string): Array<ReasoningPart | TextPart | ToolCallPart | FileDiffPart> => {
  const msgState = state.messageStates.get(messageId);
  
  if (!msgState) {
    console.log(`[STATE] getAllParts: No message state found for ${messageId}`);
    return [];
  }


  // Deduplicate and filter parts

  const seenIds = new Set<string>();
  const uniqueParts: Array<ReasoningPart | TextPart | ToolCallPart | FileDiffPart> = [];

  for (const part of msgState.parts) {
    // Skip duplicates
    if (seenIds.has(part.id)) {
      continue;
    }
    
    // For tool parts, skip if not completed (no output yet)
    if (part.type === 'tool') {
      const toolPart = part as ToolCallPart;
      if (toolPart.status !== 'completed' && toolPart.status !== 'error') {
        console.log(`[STATE] Skipping incomplete tool: ${toolPart.tool} (${toolPart.status})`);
        continue;
      }
    }

    seenIds.add(part.id);
    uniqueParts.push(part);
  }

  const sortedParts = uniqueParts.sort((a, b) => a.order - b.order);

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