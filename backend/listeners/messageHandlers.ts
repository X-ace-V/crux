// listeners/messageHandlers.ts
import { SessionState, globalState } from '../state.js';
import { sendSSE } from '../services/sse.js';
import { parseToolData } from '../utils/toolParser.js';
import {
  appendMessagePart,
  getLastEmptyAssistantMessageId,
  addMessage,
} from '../services/storage/database.js';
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
import { createLogger } from '../utils/logger.js';
import { classifyProviderError } from '../utils/errors/providerErrors.js';
import { logTokenDistribution } from '../utils/tokenEstimator.js';
import { registerGeneratedImage } from '../routes/upload.js';
import { getUserPaths } from '../config.js';
import { randomUUID } from 'crypto';
import fs from 'fs';
import {
  onChannelReasoning,
  onChannelTextStarted,
  onChannelToolUpdate,
  onChannelAgentSwitch,
  onChannelTextStream,
} from '../channels/channelProgress.js';

const log = createLogger('MESSAGE');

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
    error?: {
      name?: string;
      data?: {
        message?: string;
        statusCode?: number;
      };
    };
  };
}

/**
 * Ensure SDK messageId is mapped to DB messageId
 * Call this before any database operations
 */
const ensureMessageIdMapping = async (sdkMessageId: string, sessionId: string, sessionState: SessionState): Promise<string | null> => {
  // Already mapped?
  if (hasMessageIdMapping(sdkMessageId, sessionState)) {
    return getDbMessageId(sdkMessageId, sessionState);
  }

  // Already attempted mapping for this ID?
  if (sessionState.mappingAttempted.has(sdkMessageId)) {
    return null;
  }

  // Mark as attempted
  sessionState.mappingAttempted.add(sdkMessageId);

  // Look up the DB messageId
  const dbMessageId = await getLastEmptyAssistantMessageId(sessionId);

  if (dbMessageId) {
    registerMessageIdMapping(sdkMessageId, dbMessageId, sessionState);
    log.debug(`ID mapping: SDK ${sdkMessageId} -> DB ${dbMessageId}`);
    return dbMessageId;
  }

  // No empty assistant message found — auto-create one for multi-turn agent flows
  // (e.g., task tool triggers a second assistant response)
  const newId = `auto-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const created = await addMessage(sessionId, {
    id: newId,
    role: 'assistant',
    content: '',
    parts: [],
  });

  if (created) {
    registerMessageIdMapping(sdkMessageId, newId, sessionState);
    log.debug(`Auto-created DB message ${newId} for SDK ${sdkMessageId}`);
    return newId;
  }

  log.warn(`Failed to create DB message for SDK: ${sdkMessageId}`);
  return null;
};

/**
 * Save a part to the database using the mapped DB messageId
 */
const savePartToDatabase = async (
  sessionId: string,
  sdkMessageId: string,
  part: any,
  sessionState: SessionState,
): Promise<boolean> => {
  // Get or create mapping
  let dbMessageId = getDbMessageId(sdkMessageId, sessionState);

  // If no mapping exists yet, try to create one
  if (dbMessageId === sdkMessageId && !hasMessageIdMapping(sdkMessageId, sessionState)) {
    const mappedId = await ensureMessageIdMapping(sdkMessageId, sessionId, sessionState);
    if (mappedId) {
      dbMessageId = mappedId;
    } else {
      log.warn(`No mapping for ${sdkMessageId}, save will likely fail`);
      return false;
    }
  }

  try {
    const success = await appendMessagePart(sessionId, dbMessageId, part);
    if (success) {
      log.debug(`DB saved ${part.type} part to message: ${dbMessageId}`);
    }
    return success;
  } catch (err) {
    log.error(`Failed to save ${part.type} part:`, err);
    return false;
  }
};

/**
 * Handle message.part.updated events
 * - Stores parts incrementally to state AND database
 * - Sends SSE events for frontend real-time updates
 */
export const handleMessagePartUpdated = async (properties: MessagePartProperties, sessionState: SessionState): Promise<void> => {
  const part = properties.part;
  if (!part) return;

  const messageId: string = part.messageID;
  const partId: string = part.id;
  const sessionId = sessionState.sessionId;

  // Skip user messages
  if (sessionState.messageRoles.get(messageId) === 'user') {
    return;
  }

  // Track assistant message ID and process queued diffs
  const isNewAssistantMessage = sessionState.currentAssistantMessageId !== messageId;
  sessionState.currentAssistantMessageId = messageId;

  // Get or create message state (using SDK messageId for in-memory tracking)
  const msgState = getMessageState(messageId, sessionId, sessionState);

  // Register SDK->DB mapping on first encounter
  if (isNewAssistantMessage && sessionId) {
    log.debug(`New assistant message detected: ${messageId}`);

    // Ensure mapping exists before any DB operations
    await ensureMessageIdMapping(messageId, sessionId, sessionState);

    // Process any diffs that arrived before we had a messageId
    processQueuedDiffs(messageId, sessionId, sessionState);
  }

  // Check if this part already exists (for detecting new vs update)
  const isNewPart = !msgState.reasoningParts.has(partId) &&
                    !msgState.textParts.has(partId) &&
                    !msgState.toolCalls.has(partId);

  // REASONING
  if (part.type === 'reasoning' && part.text) {
    const reasoningPart = addReasoningPart(messageId, partId, part.text, sessionState);

    log.debug(`Reasoning: ${part.text.substring(0, 50)}...`);

    // Store to DB incrementally (using mapped ID)
    if (sessionId) {
      savePartToDatabase(sessionId, messageId, {
        id: reasoningPart.id,
        type: 'reasoning',
        text: reasoningPart.text,
        timestamp: reasoningPart.timestamp,
        order: reasoningPart.order,
      }, sessionState);
    }

    onChannelReasoning(sessionState, part.text);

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
      textStarted: hasTextStarted(messageId, sessionState),
    });
  }

  // TEXT (final response)
  else if (part.type === 'text' && part.text) {
    const textPart = addTextPart(messageId, partId, part.text, sessionState);
    const textJustStarted = msgState.textParts.size === 1 && isNewPart;

    log.debug(`Text: ${part.text.substring(0, 50)}...`);

    // Store to DB incrementally (using mapped ID)
    if (sessionId) {
      savePartToDatabase(sessionId, messageId, {
        id: textPart.id,
        type: 'text',
        text: textPart.text,
        timestamp: textPart.timestamp,
        order: textPart.order,
      }, sessionState);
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

    onChannelTextStream(sessionState, part.text);

    if (textJustStarted) {
      onChannelTextStarted(sessionState);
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

    log.info(`Tool: ${toolName} - ${status}`);

    // Debug logging for MCP App responses (Excalidraw, etc.)
    if (toolName.includes('excalidraw') || toolName === 'create_view' || toolName === 'read_me' || toolName.includes('canva') || toolName.includes('design') || toolName.includes('stitch')) {
      log.debug('MCP app full part.state:', JSON.stringify(part.state, null, 2));
    }

    const parsed = parseToolData(toolName, input, output, status, metadata);

    // Image generation: read from temp file, copy to user dir, set imageId
    if (parsed.data?.appType === 'image_gen' && parsed.data?.tempPath && status === 'completed') {
      const username = sessionState.username;
      const tempPath = parsed.data.tempPath;
      if (username && fs.existsSync(tempPath)) {
        try {
          const imageId = randomUUID();
          const { imageGeneratedPath } = getUserPaths(username);
          if (!fs.existsSync(imageGeneratedPath)) fs.mkdirSync(imageGeneratedPath, { recursive: true });
          const ext = parsed.data.mimeType === 'image/jpeg' ? '.jpg' : '.png';
          const filename = `${imageId}${ext}`;
          const filePath = `${imageGeneratedPath}/${filename}`;
          // Copy from temp to user's permanent directory
          const buffer = fs.readFileSync(tempPath);
          fs.writeFileSync(filePath, buffer);
          registerGeneratedImage(imageId, filename, filePath, parsed.data.mimeType || 'image/png', buffer.length, username);
          parsed.data.imageId = imageId;
          // Also copy to session sandbox so channel delivery can find it
          if (sessionState.sandboxPath) {
            const sandboxCopy = `${sessionState.sandboxPath}/${filename}`;
            try { fs.writeFileSync(sandboxCopy, buffer); } catch {}
          }
          const imgModel = sessionState.currentImageModel || 'gemini (default)';
          log.info(`Saved generated image: ${imageId} (${buffer.length} bytes) from temp: ${tempPath} [imageModel: ${imgModel}]`);
          // Cleanup temp file
          try { fs.unlinkSync(tempPath); } catch {}
        } catch (err) {
          log.error('Failed to save generated image:', err);
        }
      } else if (username) {
        log.warn(`Image gen temp file not found: ${tempPath}`);
      }
      // Always strip tempPath — never expose filesystem paths over SSE or in DB
      delete parsed.data.tempPath;
    }

    const toolPart = addToolCallPart(
      messageId,
      partId,
      toolName,
      status,
      parsed.displayType,
      input,
      output,
      parsed.data,
      title,
      sessionState,
    );

    // Save ALL tool states to DB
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

      savePartToDatabase(sessionId, messageId, toolPartForDb, sessionState);

      if (status === 'completed' || status === 'error') {
        log.debug(`Tool complete - ${toolName}: output size = ${
          typeof output === 'string' ? output.length : JSON.stringify(output).length
        } bytes`);
      }
    }

    onChannelToolUpdate(sessionState, toolName, status, title);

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

  // AGENT SWITCH — SDK activated a subagent
  else if (part.type === 'agent') {
    const agentName = part.name || part.agent || 'build';
    sessionState.activeAgent = agentName;
    log.info(`Switched to agent: ${agentName}`);

    onChannelAgentSwitch(sessionState, agentName);

    sendSSE('agent_switch', {
      agentName,
      messageId: messageId,
      sessionId: sessionId,
    });
  }

  // SUBTASK — Build agent dispatched a subtask to a specialist
  else if (part.type === 'subtask') {
    const agentName = part.agent || 'unknown';
    const description = part.description || '';
    log.info(`Subtask dispatched to ${agentName}: ${description.substring(0, 80)}`);

    onChannelAgentSwitch(sessionState, agentName, description);

    sendSSE('agent_subtask', {
      agentName,
      description,
      messageId: messageId,
      sessionId: sessionId,
    });
  }
};

/**
 * Handle message.updated events
 * - Tracks message roles
 * - Marks messages as complete (but doesn't save - that happens on session.idle)
 */
export const handleMessageUpdated = (properties: MessageUpdatedProperties, sessionState: SessionState): void => {
  const info = properties.info;
  if (!info) return;

  // Track message role
  if (info.id && info.role) {
    sessionState.messageRoles.set(info.id, info.role);
  }

  // Surface provider errors to the frontend with structured error codes
  if (info.error) {
    const rawMsg = info.error.data?.message || info.error.name || 'Unknown provider error';
    log.error(`Provider error: ${rawMsg}`);

    const code = classifyProviderError({
      name: info.error.name,
      message: rawMsg,
      statusCode: info.error.data?.statusCode,
    });

    sendSSE('error', {
      sessionId: sessionState.sessionId,
      code,
      message: rawMsg,
      provider: sessionState.currentProvider,
      model: sessionState.currentModel,
    });
  }

  // Mark assistant messages as complete when done
  if (info.role === 'assistant' && info.time?.completed && info.id) {
    markMessageComplete(info.id, sessionState);

    // Grab token breakdown before it gets cleared
    const breakdown = sessionState.lastTokenBreakdown;

    // Record usage analytics
    const sessionId = sessionState.sessionId;
    if (sessionId && (info.cost !== undefined || info.tokens !== undefined)) {
      const dbMessageId = getDbMessageId(info.id, sessionState) || info.id;
      const t = info.tokens as any;
      const input = t?.input || 0;
      const output = t?.output || 0;
      const reasoning = t?.reasoning || 0;
      const cacheRead = t?.cache?.read || 0;
      const cacheWrite = t?.cache?.write || 0;
      const total = t?.total || (input + output + reasoning);

      // Colored token summary
      const model = sessionState.currentModel || 'unknown';
      const totalK = (total / 1000).toFixed(1);
      const cost = (info.cost || 0).toFixed(4);
      log.success(`Complete | ${model} | ${totalK}k tokens (in:${input} out:${output}${reasoning ? ` reason:${reasoning}` : ''}) | $${cost}`);

      // Token distribution breakdown
      if (breakdown) {
        breakdown.actualInput = input;
        breakdown.actualOutput = output;
        breakdown.actualReasoning = reasoning;
        breakdown.cacheRead = cacheRead;
        breakdown.cacheWrite = cacheWrite;
        logTokenDistribution(breakdown);
        sessionState.lastTokenBreakdown = null;
      }

      recordUsage(
        sessionId,
        dbMessageId,
        sessionState.currentModel,
        sessionState.currentProvider,
        info.cost || 0,
        { total, input, output, reasoning, cache: { read: cacheRead, write: cacheWrite } },
        sessionState.username || undefined,
      );
    }

    // Send completion event (but DON'T save to DB yet - wait for session.idle)
    sendSSE('message_complete', {
      id: info.id,
      sessionId: sessionState.sessionId,
      sessionID: info.sessionID,
      role: info.role,
      cost: info.cost,
      tokens: info.tokens,
      finish: info.finish,
      agent: (info as any).mode || sessionState.activeAgent || 'build',
      contentType: 'system',
      streamStatus: 'complete',
      ...(breakdown && {
        tokenBreakdown: {
          systemPrompt: breakdown.systemPrompt,
          conversationHistory: breakdown.conversationHistory,
          userMessage: breakdown.userMessage,
          images: breakdown.images,
          agentInstructions: breakdown.agentInstructions,
          toolsAndOverhead: breakdown.toolsAndOverhead || 0,
          estimatedInput: breakdown.estimatedInput,
        },
      }),
    });
  }
};

/**
 * Get current assistant message ID (for file diffs from sessionHandlers)
 */
export const getCurrentAssistantMessageId = (sessionState: SessionState): string | null => {
  return sessionState.currentAssistantMessageId;
};

/**
 * Reset message tracking (call on new session)
 */
export const resetMessageTracking = (sessionState: SessionState): void => {
  sessionState.messageRoles.clear();
  sessionState.currentAssistantMessageId = null;
  sessionState.mappingAttempted.clear();
  log.debug(`Message tracking reset for session ${sessionState.sessionId}`);
};

/**
 * Set current assistant message ID manually (for cases where parts haven't arrived yet)
 */
export const setCurrentAssistantMessageId = (messageId: string, sessionState: SessionState): void => {
  sessionState.currentAssistantMessageId = messageId;
  log.debug(`Assistant message ID set manually: ${messageId}`);
};
