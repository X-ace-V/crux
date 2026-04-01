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
import { createLogger } from './logger.js';

const log = createLogger('STATE');

// ── Session State Resolution ──
// Falls back to the legacy global `state` proxy when no explicit sessionState is passed

const getTarget = (sessionState?: SessionState) => {
  if (sessionState) return sessionState;
  // Legacy fallback — uses the proxy which delegates to the active session
  return state as unknown as Pick<SessionState, 'messageStates' | 'pendingMessageIds' | 'sdkToDbMessageId'>;
};

// ── SDK → DB Message ID Mapping ──

export const registerMessageIdMapping = (sdkMessageId: string, dbMessageId: string, sessionState?: SessionState): void => {
  const target = getTarget(sessionState);
  target.sdkToDbMessageId.set(sdkMessageId, dbMessageId);
  log.debug(`Registered messageId mapping: ${sdkMessageId} -> ${dbMessageId}`);
};

// Returns the original ID if no mapping exists — it might already be a DB ID
export const getDbMessageId = (sdkMessageId: string, sessionState?: SessionState): string => {
  const target = getTarget(sessionState);
  const dbId = target.sdkToDbMessageId.get(sdkMessageId);
  if (dbId) {
    return dbId;
  }
  return sdkMessageId;
};

export const hasMessageIdMapping = (sdkMessageId: string, sessionState?: SessionState): boolean => {
  const target = getTarget(sessionState);
  return target.sdkToDbMessageId.has(sdkMessageId);
};

export const getAllMessageIdMappings = (sessionState?: SessionState): Map<string, string> => {
  const target = getTarget(sessionState);
  return new Map(target.sdkToDbMessageId);
};

export const clearMessageIdMapping = (sdkMessageId: string, sessionState?: SessionState): void => {
  const target = getTarget(sessionState);
  target.sdkToDbMessageId.delete(sdkMessageId);
};

export const clearAllMessageIdMappings = (sessionState?: SessionState): void => {
  const target = getTarget(sessionState);
  target.sdkToDbMessageId.clear();
  log.debug(`Cleared all messageId mappings`);
};

// ── Message State Management ──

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

// Uses SDK messageId for state management — consistent across the session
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
    log.debug(`Created new message state for: ${messageId}`);
  }

  return msgState;
};

// ── Part Addition ──

export const addReasoningPart = (
  messageId: string,
  partId: string,
  text: string,
  sessionState?: SessionState,
): ReasoningPart => {
  const msgState = getMessageState(messageId, undefined, sessionState);

  let part = msgState.reasoningParts.get(partId);

  if (part) {
    part.text = text;
    part.timestamp = Date.now();
    log.debug(`Updated reasoning part: ${partId}, length: ${text.length}`);
  } else {
    // order: 0 is a placeholder — getAllParts sorts by ULID which is chronological
    part = {
      id: partId,
      type: 'reasoning',
      text,
      timestamp: Date.now(),
      order: 0,
    };
    msgState.reasoningParts.set(partId, part);
    msgState.parts.push(part);
    log.debug(`Added new reasoning part: ${partId}`);
  }

  return part;
};

export const addTextPart = (
  messageId: string,
  partId: string,
  text: string,
  sessionState?: SessionState,
): TextPart => {
  const msgState = getMessageState(messageId, undefined, sessionState);

  // Frontend uses hasTextStarted to switch from "Thinking..." indicator to streaming text
  if (!msgState.hasTextStarted) {
    msgState.hasTextStarted = true;
    log.debug(`Text streaming started for message: ${messageId}`);
  }

  let part = msgState.textParts.get(partId);

  if (part) {
    part.text = text;
    part.timestamp = Date.now();
  } else {
    part = {
      id: partId,
      type: 'text',
      text,
      timestamp: Date.now(),
      order: 0,
    };
    msgState.textParts.set(partId, part);
    msgState.parts.push(part);
    log.debug(`Added new text part: ${partId}`);
  }

  return part;
};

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
    const prevStatus = part.status;
    part.status = status;
    if (Object.keys(input).length > 0) part.input = input;
    if (Object.keys(output).length > 0) part.output = output;
    if (Object.keys(parsedData).length > 0) part.parsedData = parsedData;
    if (title) part.title = title;
    part.displayType = displayType;
    part.timestamp = Date.now();

    if (tool.includes('stitch') && parsedData?.screens?.length > 0) {
      log.debug(`${tool} parsedData.screens[0]:`, JSON.stringify(parsedData.screens[0] ?? null).substring(0, 200));
    }
    log.debug(`Updated tool: ${tool} (${prevStatus} -> ${status}), hasOutput: ${Object.keys(output).length > 0}`);
  } else {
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
      order: 0,
    };

    msgState.toolCalls.set(partId, part);
    msgState.parts.push(part);

    log.debug(`Added new tool: ${tool} (${status}), messageId: ${messageId}`);
  }

  return part;
};

// Deduplicates by file path — multiple edits to the same file are merged into one entry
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

  log.debug(`addFileDiffPart:`, {
    messageId,
    partId,
    path: filePath,
    operation,
    summary,
    hunksCount: hunks?.length || 0,
  });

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

    log.debug(`Updated existing diff for: ${filePath}, hunks: ${mergedHunks.length}`);
    return existingByPath;
  }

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

  log.debug(`Added new diff: ${filePath}`);
  return part;
};

// ── State Queries ──

export const hasTextStarted = (messageId: string, sessionState?: SessionState): boolean => {
  const target = getTarget(sessionState);
  const msgState = target.messageStates.get(messageId);
  return msgState?.hasTextStarted || false;
};

export const markMessageComplete = (messageId: string, sessionState?: SessionState): void => {
  const target = getTarget(sessionState);
  const msgState = target.messageStates.get(messageId);
  if (msgState) {
    msgState.isComplete = true;
  }
};

export const getFinalText = (messageId: string, sessionState?: SessionState): string => {
  const target = getTarget(sessionState);
  const msgState = target.messageStates.get(messageId);
  if (!msgState) return '';

  const textParts = Array.from(msgState.textParts.values());
  if (textParts.length === 0) return '';

  return textParts[textParts.length - 1]?.text || '';
};

export const getFinalReasoning = (messageId: string, sessionState?: SessionState): string => {
  const target = getTarget(sessionState);
  const msgState = target.messageStates.get(messageId);
  if (!msgState) return '';

  return Array.from(msgState.reasoningParts.values())
    .sort((a, b) => a.order - b.order)
    .map((p) => p.text)
    .join('\n\n');
};

// Returns ALL parts including pending tools — sorted by ULID (chronological)
export const getAllParts = (messageId: string, sessionState?: SessionState): Array<ReasoningPart | TextPart | ToolCallPart | FileDiffPart> => {
  const target = getTarget(sessionState);
  const msgState = target.messageStates.get(messageId);

  if (!msgState) {
    log.debug(`getAllParts: No message state found for ${messageId}`);
    return [];
  }

  // parts array can contain duplicates when a part is updated — deduplicate by ID before returning
  const seenIds = new Set<string>();
  const uniqueParts: Array<ReasoningPart | TextPart | ToolCallPart | FileDiffPart> = [];

  for (const part of msgState.parts) {
    if (!seenIds.has(part.id)) {
      seenIds.add(part.id);
      uniqueParts.push(part);
    }
  }

  const sortedParts = uniqueParts.sort((a, b) => a.id.localeCompare(b.id));

  log.debug(`getAllParts for ${messageId}:`, {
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

// ── Cleanup ──

export const clearMessageState = (messageId: string, sessionState?: SessionState): void => {
  const target = getTarget(sessionState);
  target.messageStates.delete(messageId);
  target.pendingMessageIds.delete(messageId);
};

// Called after session.idle saves everything — also clears SDK→DB mappings
export const clearAllPendingMessages = (sessionState?: SessionState): void => {
  const target = getTarget(sessionState);
  log.debug(`Clearing ${target.pendingMessageIds.size} pending messages`);

  for (const messageId of target.pendingMessageIds) {
    target.messageStates.delete(messageId);
    target.sdkToDbMessageId.delete(messageId);
  }
  target.pendingMessageIds.clear();
};

export const getPendingMessageIds = (sessionState?: SessionState): string[] => {
  const target = getTarget(sessionState);
  return Array.from(target.pendingMessageIds);
};
