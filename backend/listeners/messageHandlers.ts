// listeners/messageHandlers.ts
import { SessionState, globalState } from '../state.js';
import { sendSSE } from '../services/sse.js';
import { parseToolData } from '../utils/toolParser.js';
import {
  appendMessagePart,
  getLastEmptyAssistantMessageId,
  addMessage,
  markInFlightAssistantInterrupted,
  addSessionCost,
  runWithUserDb,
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
import { getModelPricing } from '../services/usage/modelPricing.js';
import { getModelLimit } from '../services/usage/modelLimits.js';
import { setLastContextUsage } from '../services/usage/contextUsage.js';
import { createLogger } from '../utils/logger.js';
import { event, errorTracker } from '../services/analytics/index.js';
import { classifyProviderError } from '../utils/errors/providerErrors.js';
import { logTokenDistribution } from '../utils/tokenEstimator.js';
import { registerGeneratedImage } from '../routes/upload.js';
import { popScreenshotForCompletedTool } from '../utils/screenshotCache.js';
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
const isBootSessionId = (sessionId: string | null | undefined): boolean =>
  !!sessionId && sessionId.startsWith('boot-');

// Strip duplicate `{ui_card:X}` markers from a text part. Keeps the FIRST
// occurrence of each marker id and removes any later occurrences. The model
// is instructed (in systemPrompt.ts and the tool description) to emit the
// marker exactly once, but it sometimes still emits the same marker twice
// across pre-tool and post-tool sections of one assistant message. Each
// occurrence renders a separate card via MarkdownRenderer's marker matching
// in the frontend, so we collapse duplicates here before they reach SSE or
// the database. The frontend has its own dedup pass as a final safety net.
//
// Idempotent: each text event delivers the full accumulated `part.text`, so
// scanning the whole string on every event always yields the same cleaned
// result regardless of how chunks split.
const UI_CARD_MARKER_RE = /\{ui_card:([^}]+)\}/g;
const stripDuplicateUiCardMarkers = (text: string): string => {
  if (!text || !text.includes('{ui_card:')) return text;
  const seen = new Set<string>();
  let result = '';
  let lastIndex = 0;
  UI_CARD_MARKER_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = UI_CARD_MARKER_RE.exec(text)) !== null) {
    const id = match[1];
    if (seen.has(id)) {
      // Drop this duplicate occurrence — copy text up to the marker but skip the marker itself
      result += text.slice(lastIndex, match.index);
      lastIndex = match.index + match[0].length;
    } else {
      seen.add(id);
      // Keep this first occurrence — don't advance lastIndex; the slice on the
      // next duplicate or at the end will include it
    }
  }
  result += text.slice(lastIndex);
  return result;
};

// The model normally emits its chain-of-thought as a structured `reasoning`
// part (rendered as the collapsible "Thinking" chip). Occasionally — most often
// when it continues right after a tool result — it instead leaks that same
// thinking into the TEXT channel as literal `<thinking>…</thinking>` tags. Those
// reach the client as ordinary answer text and render raw. Strip them here so a
// leak never shows: complete blocks are removed outright, and a still-streaming
// unclosed `<thinking>` is hidden until it either closes (then it's a complete
// block we drop) or the turn ends. Idempotent — each event carries the full
// accumulated `part.text`, so re-scanning the whole string is always stable.
const THINKING_BLOCK_RE = /<thinking>[\s\S]*?<\/thinking>\s*/gi;
const THINKING_OPEN_TAIL_RE = /<thinking>[\s\S]*$/i;
const stripLeakedThinkingTags = (text: string): string => {
  if (!text || !/<thinking>/i.test(text)) return text;
  // Remove all closed blocks first, so any leftover open tag is necessarily the
  // still-streaming one — drop it (and everything after) until it closes.
  return text.replace(THINKING_BLOCK_RE, '').replace(THINKING_OPEN_TAIL_RE, '');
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
 * Must be called before any DB operations — creates SDK→DB ID mapping if missing.
 */
const ensureMessageIdMapping = async (sdkMessageId: string, sessionId: string, sessionState: SessionState): Promise<string | null> => {
  if (hasMessageIdMapping(sdkMessageId, sessionState)) {
    return getDbMessageId(sdkMessageId, sessionState);
  }

  if (sessionState.mappingAttempted.has(sdkMessageId)) {
    return null;
  }

  sessionState.mappingAttempted.add(sdkMessageId);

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

const savePartToDatabase = async (
  sessionId: string,
  sdkMessageId: string,
  part: any,
  sessionState: SessionState,
): Promise<boolean> => {
  let dbMessageId = getDbMessageId(sdkMessageId, sessionState);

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
 * Side effect: sets parsed.data.imageId — caller includes it in the SSE payload.
 *
 * The plugin writes the image to the session's sandbox (or tmpdir fallback)
 * and emits the absolute path as `filePath`. This handler mirrors the bytes
 * into image_generated/ so the HTTP /api/upload/image/:id route keeps working
 * after the session's sandbox is cleaned up. The sandbox copy stays put for
 * the agent's bash to cp from and for channel delivery to attach — it owns
 * its own lifecycle alongside the session.
 */
function persistGeneratedImage(parsed: any, sessionState: SessionState): void {
  const username = sessionState.username;
  const sourcePath = parsed.data.filePath;

  // Idempotent on duplicate invocation — re-reading the same path is fine
  // (we no longer unlink), but bail if anything required is missing.
  if (!username || !sourcePath || !fs.existsSync(sourcePath)) {
    if (username && sourcePath) log.debug(`Image gen source not found: ${sourcePath}`);
    return;
  }

  try {
    const imageId = parsed.data.imageId || randomUUID();
    const { imageGeneratedPath } = getUserPaths(username);
    if (!fs.existsSync(imageGeneratedPath)) fs.mkdirSync(imageGeneratedPath, { recursive: true });
    const ext = parsed.data.mimeType === 'image/jpeg' ? '.jpg' : '.png';
    const filename = `${imageId}${ext}`;
    const persistentPath = `${imageGeneratedPath}/${filename}`;
    const buffer = fs.readFileSync(sourcePath);
    fs.writeFileSync(persistentPath, buffer);
    registerGeneratedImage(imageId, filename, persistentPath, parsed.data.mimeType || 'image/png', buffer.length, username);
    parsed.data.imageId = imageId;

    const selected = parsed.data.selectedModel || sessionState.currentImageModel || 'gemini (default)';
    const usedBy = parsed.data.usedProvider || 'unknown';
    log.debug(`Saved generated image: ${imageId} (${buffer.length} bytes) [selected: ${selected}, usedBy: ${usedBy}]`);
  } catch (err) {
    log.error('Failed to save generated image:', err);
  }
}

/**
 * Side effect: sets parsed.data.screenshotImageId for completed Chrome
 * screenshot tools. The MCP proxy caches the base64 (OpenCode strips image
 * output), so we pop it here, write it under image_generated/, and register
 * it with the upload route — the same path generated images use — so the
 * desktop chat can render an inline thumbnail + lightbox via getUploadedImageUrl.
 * No-op for any other tool (popScreenshotForCompletedTool returns null).
 */
function persistToolScreenshot(
  parsed: any,
  toolName: string,
  toolInput: unknown,
  toolOutput: unknown,
  sessionState: SessionState,
): void {
  const username = sessionState.username;
  if (!username) return;
  const shot = popScreenshotForCompletedTool(toolName, toolInput, toolOutput);
  if (!shot) return;

  try {
    const imageId = randomUUID();
    const { imageGeneratedPath } = getUserPaths(username);
    if (!fs.existsSync(imageGeneratedPath)) fs.mkdirSync(imageGeneratedPath, { recursive: true });
    const ext = shot.mimeType === 'image/png' ? '.png' : '.jpg';
    const filename = `${imageId}${ext}`;
    const persistentPath = `${imageGeneratedPath}/${filename}`;
    const buffer = Buffer.from(shot.base64, 'base64');
    fs.writeFileSync(persistentPath, buffer);
    registerGeneratedImage(imageId, filename, persistentPath, shot.mimeType, buffer.length, username);
    parsed.data = { ...(parsed.data || {}), screenshotImageId: imageId };
    log.debug(`Saved tool screenshot: ${imageId} (${buffer.length} bytes)`);
  } catch (err) {
    log.warn('Failed to save tool screenshot:', (err as Error).message);
  }
}

export const handleMessagePartUpdated = async (properties: MessagePartProperties, sessionState: SessionState): Promise<void> => {
  const part = properties.part;
  if (!part) return;

  const messageId: string = part.messageID;
  const partId: string = part.id;
  const sessionId = sessionState.sessionId;

  if (isBootSessionId(sessionId)) {
    log.debug(`Ignoring boot-session message part: ${messageId}`);
    return;
  }

  // Compaction must be handled BEFORE the user-role early-return: opencode
  // attaches the compaction part to a message it tracks with role 'user' (the
  // summarize turn), so it would otherwise be dropped here. Record the start
  // once and emit a single 'start'; the matching 'done' (with duration) fires
  // from handleSessionIdle when the turn settles — the summarize turn ends with
  // session.error/idle and no assistant completion, so we can't key off that.
  if (part.type === 'compaction') {
    const auto = (part as any).auto ?? false;
    if (!sessionState.compactionStartTimes.has(messageId)) {
      sessionState.compactionStartTimes.set(messageId, Date.now());
      // Manual /compact: hide the summary opencode streams next (divider only).
      // Auto-compaction keeps its summary visible, so don't arm suppression.
      if (!auto) sessionState.pendingCompactionSummary = true;
      log.info(`Compaction started for message ${messageId} (auto=${auto})`);
      sendSSE('agent_compaction', {
        id: partId,
        messageId,
        sessionId,
        model: sessionState.currentModel,
        auto,
        status: 'start',
      });
    }
    return;
  }

  // Manual-compaction summary suppression: the first assistant message after the
  // marker is the summary. Capture its id and drop all its parts — no SSE, no
  // message state (so it's never pending → never DB-saved). The user sees only
  // the divider. The turn's usage/context is still recorded in
  // handleMessageUpdated, so the meter reflects the reduced context.
  if (sessionState.pendingCompactionSummary) {
    sessionState.compactionSummaryMessageIds.add(messageId);
    sessionState.pendingCompactionSummary = false;
  }
  if (sessionState.compactionSummaryMessageIds.has(messageId)) {
    return;
  }

  if (sessionState.messageRoles.get(messageId) === 'user') {
    return;
  }

  const isNewAssistantMessage = sessionState.currentAssistantMessageId !== messageId;
  sessionState.currentAssistantMessageId = messageId;

  // SDK messageId for in-memory tracking — DB ID resolved at save time
  const msgState = getMessageState(messageId, sessionId, sessionState);

  if (isNewAssistantMessage && sessionId) {
    log.debug(`New assistant message detected: ${messageId}`);
    await ensureMessageIdMapping(messageId, sessionId, sessionState);

    // Process any diffs that arrived before we had a messageId
    processQueuedDiffs(messageId, sessionId, sessionState);
  }

  const isNewPart = !msgState.reasoningParts.has(partId) &&
                    !msgState.textParts.has(partId) &&
                    !msgState.toolCalls.has(partId);

  // REASONING
  if (part.type === 'reasoning' && part.text) {
    const reasoningPart = addReasoningPart(messageId, partId, part.text, sessionState);

    log.debug(`Reasoning (len=${part.text.length})`);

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

    // Frontend should APPEND to thinking panel, not replace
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

  // TEXT
  else if (part.type === 'text' && part.text) {
    // Dedup duplicate `{ui_card:X}` markers within this text part. The model
    // sometimes emits the same marker twice across pre-tool / post-tool
    // sections of one assistant message; we keep the first and drop the rest.
    // Idempotent on every event because part.text is the full accumulated
    // string. The frontend has its own cross-block dedup as a final safety
    // net for the case where the duplicates land in two SEPARATE text parts.
    const cleanText = stripLeakedThinkingTags(stripDuplicateUiCardMarkers(part.text));
    const cleanDelta = properties.delta ? stripLeakedThinkingTags(stripDuplicateUiCardMarkers(properties.delta)) : properties.delta;
    const textPart = addTextPart(messageId, partId, cleanText, sessionState);
    const textJustStarted = msgState.textParts.size === 1 && isNewPart;

    log.debug(`Text (len=${cleanText.length})`);

    if (sessionId) {
      savePartToDatabase(sessionId, messageId, {
        id: textPart.id,
        type: 'text',
        text: textPart.text,
        timestamp: textPart.timestamp,
        order: textPart.order,
      }, sessionState);
    }

    sendSSE('agent_stream', {
      id: partId,
      messageId: messageId,
      sessionId: sessionId,
      text: cleanText,
      delta: cleanDelta,
      isNew: isNewPart,
      contentType: 'text',
      streamStatus: isNewPart ? 'start' : 'streaming',
      thinkingComplete: textJustStarted,
    });

    onChannelTextStream(sessionState, cleanText);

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

    log.debug(`Tool: ${toolName} - ${status}`);

    // Debug logging for MCP App responses (Excalidraw, etc.)
    const isMcpAppTool = toolName.includes('excalidraw') || toolName === 'create_view' || toolName === 'read_me' || toolName.includes('canva');
    if (isMcpAppTool) {
      log.debug('MCP app full part.state:', JSON.stringify(part.state, null, 2));
    }

    const parsed = parseToolData(toolName, input, output, status, metadata);

    const isCompletedImageGen = parsed.data?.appType === 'image_gen' && parsed.data?.filePath && status === 'completed';
    if (isCompletedImageGen) {
      persistGeneratedImage(parsed, sessionState);
      // Absolute path is for the LLM's bash; frontend + DB key off imageId.
      delete parsed.data.filePath;
    }

    // Browser-automation screenshots: persist the proxy-cached image and tag
    // parsed.data with its id so the frontend can show a thumbnail + lightbox.
    if (status === 'completed') {
      persistToolScreenshot(parsed, toolName, input, output, sessionState);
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

        // Analytics: one event per terminal tool state — never per intermediate update.
        // No tool input/output recorded (PII risk + size). Just name + outcome.
        const isFailure = status === 'error';
        event.record(isFailure ? 'tool.failed' : 'tool.called', {
          tool_name: toolName,
          status,
        }, {
          level: isFailure ? 'warn' : 'info',
          user_id: sessionState.userId,
          session_id: sessionId,
        });
      }
    }

    onChannelToolUpdate(sessionState, toolName, status, title);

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
    log.debug(`Subtask dispatched to ${agentName} (len=${description.length})`);

    onChannelAgentSwitch(sessionState, agentName, description);

    sendSSE('agent_subtask', {
      agentName,
      description,
      messageId: messageId,
      sessionId: sessionId,
    });
  }
};

// A prompt-time model rejection — "Function calling is not enabled for this
// model", "Multiturn chat is not enabled…", "…no longer available to new users",
// provider auth failures — is emitted by opencode as a standalone `session.error`
// event, NOT as an assistant message.updated{info.error}, and with NO session.idle
// to follow. If we don't handle it the real reason is dropped and the 60s
// NO_PROGRESS watchdog fires a generic "model exhausted" banner instead. This
// mirrors the info.error bridge in handleMessageUpdated so the frontend's error
// listener renders opencode's actual message immediately.
interface SessionErrorProperties {
  sessionID?: string;
  error?: { name?: string; data?: { message?: string; statusCode?: number } };
}

export const handleSessionError = (properties: SessionErrorProperties, sessionState: SessionState): void => {
  const error = properties?.error;
  if (!error) return;
  const rawMsg = error.data?.message || error.name || 'Unknown provider error';

  // Abort errors are expected when the user cancels — suppress entirely.
  const isAbortError = rawMsg.toLowerCase().includes('aborted') || error.name === 'AbortError';
  if (isAbortError) {
    log.debug(`Session abort (cancelled): ${rawMsg}`);
    return;
  }

  const code = classifyProviderError({
    name: error.name,
    message: rawMsg,
    statusCode: error.data?.statusCode,
  });

  // Dedup within a turn (reset on session.idle) so a re-emitted session.error
  // doesn't stack banners. Keyed by session+code since there's no message id here.
  const dedupKey = `${sessionState.sessionId}:${code}`;
  if (sessionState.lastErrorDedupKey === dedupKey) return;
  sessionState.lastErrorDedupKey = dedupKey;

  log.error(`Session error: ${rawMsg}`);

  sendSSE('error', {
    sessionId: sessionState.sessionId,
    code,
    message: rawMsg,
    provider: sessionState.currentProvider,
    model: sessionState.currentModel,
  });

  // Stop the in-flight assistant bubble from looking alive (mirrors info.error path).
  if (sessionState.username) {
    const username = sessionState.username;
    const sessionId = sessionState.sessionId;
    void runWithUserDb(username, async () => {
      try {
        const markedId = await markInFlightAssistantInterrupted(sessionId);
        if (markedId) {
          log.info(`Marked assistant ${markedId} as interrupted (${code})`);
        }
      } catch (err) {
        log.warn(`markInFlightAssistantInterrupted failed for ${sessionId}: ${(err as Error)?.message || err}`);
      }
    }).catch(() => { /* scope error already logged */ });
  }
};

/**
 * Tracks roles, surfaces provider errors, records usage on completion —
 * but does NOT persist to DB (that happens on session.idle).
 */
export const handleMessageUpdated = (properties: MessageUpdatedProperties, sessionState: SessionState): void => {
  const info = properties.info;
  if (!info) return;

  if (isBootSessionId(sessionState.sessionId)) {
    return;
  }

  if (info.id && info.role) {
    sessionState.messageRoles.set(info.id, info.role);
  }

  // Surface provider errors to the frontend with structured error codes
  if (info.error) {
    const rawMsg = info.error.data?.message || info.error.name || 'Unknown provider error';

    // Abort errors are expected when the user cancels — suppress entirely.
    // Don't gate on wasCancelled: session.idle can reset it before this event arrives.
    const isAbortError =
      rawMsg.toLowerCase().includes('aborted') || info.error.name === 'AbortError';
    if (isAbortError) {
      log.debug(`Provider abort (cancelled): ${rawMsg}`);
      return;
    }

    const code = classifyProviderError({
      name: info.error.name,
      message: rawMsg,
      statusCode: info.error.data?.statusCode,
    });

    // Dedup: the SDK can emit the same `info.error` on every message.updated
    // tick while it tears down. One banner per (message, code) is plenty —
    // anything more becomes the "scribbling" the user sees.
    const dedupKey = `${info.id || sessionState.sessionId}:${code}`;
    if (sessionState.lastErrorDedupKey === dedupKey) {
      return;
    }
    sessionState.lastErrorDedupKey = dedupKey;

    log.error(`Provider error: ${rawMsg}`);

    sendSSE('error', {
      sessionId: sessionState.sessionId,
      code,
      message: rawMsg,
      provider: sessionState.currentProvider,
      model: sessionState.currentModel,
    });

    // Stop the in-flight assistant bubble from looking alive. Without this,
    // the streaming cursor keeps blinking until session.idle finally arrives,
    // which can be many seconds — long enough to feel like a frozen loop.
    if (sessionState.username) {
      const username = sessionState.username;
      const sessionId = sessionState.sessionId;
      void runWithUserDb(username, async () => {
        try {
          const markedId = await markInFlightAssistantInterrupted(sessionId);
          if (markedId) {
            log.info(`Marked assistant ${markedId} as interrupted (${code})`);
          }
        } catch (err) {
          log.warn(`markInFlightAssistantInterrupted failed for ${sessionId}: ${(err as Error)?.message || err}`);
        }
      }).catch(() => { /* scope error already logged */ });
    }
  }

  if (info.role === 'assistant' && info.time?.completed && info.id) {
    if (sessionState.completedMessageIds.has(info.id)) {
      return;
    }
    sessionState.completedMessageIds.add(info.id);
    markMessageComplete(info.id, sessionState);

    // An assistant message completing while a compaction is pending means the
    // summarize turn just finished — close the inline compaction step NOW. Don't
    // wait for session.idle: its timing around summarize is unreliable (it can
    // fire before the compaction part and never again), which leaves the step
    // stuck shimmering on "Compacting context". flushPendingCompactions is
    // idempotent (clears the map), so the session.idle backstop is a no-op after.
    flushPendingCompactions(sessionState);

    // Must capture now — nulled after logTokenDistribution() below
    const breakdown = sessionState.lastTokenBreakdown;

    const sessionId = sessionState.sessionId;
    if (sessionId && (info.cost !== undefined || info.tokens !== undefined)) {
      const dbMessageId = getDbMessageId(info.id, sessionState) || info.id;
      const tokenCounts = info.tokens as any;
      const input = tokenCounts?.input || 0;
      const output = tokenCounts?.output || 0;
      const reasoning = tokenCounts?.reasoning || 0;
      const cacheRead = tokenCounts?.cache?.read || 0;
      const cacheWrite = tokenCounts?.cache?.write || 0;
      const total = tokenCounts?.total || (input + output + reasoning);

      const model = sessionState.currentModel || 'unknown';
      const totalK = (total / 1000).toFixed(1);
      const cost = (info.cost || 0).toFixed(4);
      log.success(`Complete | ${model} | ${totalK}k tokens (in:${input} out:${output}${reasoning ? ` reason:${reasoning}` : ''}) | $${cost}`);

      // Analytics: record completion with cost + tokens for the dashboard
      event.record('chat.completed', {
        model,
        provider: sessionState.currentProvider,
        agent: sessionState.activeAgent,
        source: 'main',
        tokens_in: input,
        tokens_out: output,
        tokens_reasoning: reasoning,
        cache_read: cacheRead,
        cache_write: cacheWrite,
        cost_usd: info.cost || 0,
      }, {
        user_id: sessionState.userId || null,
        session_id: sessionState.sessionId,
      });

      let inputBreakdown: {
        systemPrompt: number;
        conversationHistory: number;
        userMessage: number;
        images: number;
        agentInstructions: number;
        tools: number;
        sdkOverhead: number;
      } | undefined;

      if (breakdown) {
        breakdown.actualInput = input;
        breakdown.actualOutput = output;
        breakdown.actualReasoning = reasoning;
        breakdown.cacheRead = cacheRead;
        breakdown.cacheWrite = cacheWrite;
        logTokenDistribution(breakdown);

        // Build persisted input sub-distribution. Sub-counts are estimates —
        // scale them so measured parts sum to the provider's real input
        // count, pushing any unaccounted remainder into sdkOverhead.
        const rawMeasured =
          breakdown.systemPrompt +
          breakdown.conversationHistory +
          breakdown.userMessage +
          breakdown.images +
          breakdown.agentInstructions +
          (breakdown.totalToolTokens || 0);

        const overhead = Math.max(0, input - rawMeasured);
        const scale = rawMeasured > 0 && rawMeasured > input
          ? input / rawMeasured
          : 1;

        inputBreakdown = {
          systemPrompt: Math.round(breakdown.systemPrompt * scale),
          conversationHistory: Math.round(breakdown.conversationHistory * scale),
          userMessage: Math.round(breakdown.userMessage * scale),
          images: Math.round(breakdown.images * scale),
          agentInstructions: Math.round(breakdown.agentInstructions * scale),
          tools: Math.round((breakdown.totalToolTokens || 0) * scale),
          sdkOverhead: overhead,
        };

        sessionState.lastTokenBreakdown = null;
      }

      // ── Cost breakdown ────────────────────────────────────────────────
      // Pull per-model unit prices from the SDK's provider list, compute
      // weight_i = tokens_i * unitPrice_i, then split info.cost by weights.
      // Reasoning is billed at the output unit price. This keeps the total
      // equal to info.cost while getting the category ratios right
      // (especially cache, which is billed very differently from input).
      // Runs async & fire-and-forget — recording must not block the handler.
      const totalCostUsd = info.cost || 0;
      const client = sessionState.client;
      const providerId = sessionState.currentProvider;
      const modelId = sessionState.currentModel;
      const username = sessionState.username || undefined;

      const recordPromise = (async () => {
        let costBreakdown = {
          input: 0,
          output: 0,
          reasoning: 0,
          cacheRead: 0,
          cacheWrite: 0,
        };

        if (totalCostUsd > 0) {
          const pricing = await getModelPricing(client, providerId, modelId);

          if (pricing) {
            const w = {
              input: input * pricing.input,
              output: output * pricing.output,
              reasoning: reasoning * pricing.output,
              cacheRead: cacheRead * pricing.cacheRead,
              cacheWrite: cacheWrite * pricing.cacheWrite,
            };
            const wSum = w.input + w.output + w.reasoning + w.cacheRead + w.cacheWrite;
            if (wSum > 0) {
              const k = totalCostUsd / wSum;
              costBreakdown = {
                input: w.input * k,
                output: w.output * k,
                reasoning: w.reasoning * k,
                cacheRead: w.cacheRead * k,
                cacheWrite: w.cacheWrite * k,
              };
            } else {
              costBreakdown.input = totalCostUsd;
            }
          } else {
            // Pricing unavailable — fall back to token-proportional split.
            const tokenSum = input + output + reasoning;
            if (tokenSum > 0) {
              costBreakdown = {
                input: (input / tokenSum) * totalCostUsd,
                output: (output / tokenSum) * totalCostUsd,
                reasoning: (reasoning / tokenSum) * totalCostUsd,
                cacheRead: 0,
                cacheWrite: 0,
              };
            } else {
              costBreakdown.input = totalCostUsd;
            }
          }
        }

        recordUsage(
          sessionId,
          dbMessageId,
          modelId,
          providerId,
          totalCostUsd,
          {
            total,
            input,
            output,
            reasoning,
            cache: { read: cacheRead, write: cacheWrite },
            inputBreakdown,
          },
          costBreakdown,
          username,
        );
      })();

      recordPromise.catch((err) => {
        log.error('Failed to record usage:', err);
      });

      // ── Context-window usage meter ─────────────────────────────────────
      // "used" mirrors opencode's displayed figure: the latest turn's
      // input+output+reasoning+cache.read+cache.write. opencode re-feeds the
      // full history each turn, so this is cumulative by nature — never sum
      // across turns. percent = round(used / model.limit.context * 100).
      // Limit comes from the SDK's live catalog (never hardcoded). Fire-and-
      // forget: a context-meter failure must not block completion handling.
      const used = input + output + reasoning + cacheRead + cacheWrite;
      const contextPromise = (async () => {
        const limit = await getModelLimit(client, providerId, modelId);
        const contextLimit = limit?.context || 0;
        if (!contextLimit) {
          log.debug(`No context limit for ${providerId}/${modelId} — skipping meter`);
          return;
        }
        const percent = Math.round((used / contextLimit) * 100);
        const payload = {
          sessionId,
          messageId: dbMessageId,
          used,
          limit: contextLimit,
          percent,
          model: modelId,
          tokens: { input, output, reasoning, cacheRead, cacheWrite },
        };
        setLastContextUsage(sessionId, payload);
        log.info(`Context | ${modelId} | ${used} / ${contextLimit} (${percent}%)`);
        sendSSE('context_usage', payload);
      })();

      contextPromise.catch((err) => {
        log.error('Failed to compute context usage:', err);
      });

      // ── Durable per-session cost ───────────────────────────────────────
      // Add this turn's cost to the sessions.cost total so the session-cost
      // meter survives reloads AND backend restarts (the context map above is
      // in-memory only). Compaction turns that bill fold in via their own
      // completion. Fire-and-forget; a cost-write failure must not block.
      if (info.cost && sessionState.username) {
        const username = sessionState.username;
        const turnCost = info.cost;
        void runWithUserDb(username, async () => {
          try { await addSessionCost(sessionId, turnCost); }
          catch (err) { log.warn(`addSessionCost failed for ${sessionId}: ${(err as Error)?.message || err}`); }
        }).catch(() => { /* logged */ });
      }
    }

    // Don't save to DB yet — session.idle handles persistence after all parts arrive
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
 * Emit a 'done' for any compactions that started this turn. Called from
 * handleSessionIdle: the manual summarize turn ends with session.error/idle and
 * no assistant completion, so idle is the reliable place to close the inline
 * "Compaction" step (and report how long it took). No-op when nothing compacted.
 */
export const flushPendingCompactions = (sessionState: SessionState): void => {
  if (sessionState.compactionStartTimes.size === 0) return;
  const sid = sessionState.sessionId;
  const username = sessionState.username;
  const model = sessionState.currentModel;
  for (const [messageId, startedAt] of sessionState.compactionStartTimes) {
    sendSSE('agent_compaction', {
      id: messageId,
      messageId,
      sessionId: sid,
      model,
      status: 'done',
      durationMs: Date.now() - startedAt,
    });

    // Persist a divider marker so the compaction survives a reload. Stored as an
    // assistant message carrying a single `compaction` part (enrichMessageFromParts
    // ignores unknown part types, so it's inert everywhere else). loadSession
    // rebuilds the divider from this part. The id matches the live divider's
    // 'done' key (`compaction-<id>-done`) so the two never duplicate.
    if (sid && username && !isBootSessionId(sid)) {
      const dbId = `compaction-${messageId}-done`;
      void runWithUserDb(username, () => addMessage(sid, {
        id: dbId,
        role: 'assistant',
        content: '',
        parts: [{
          id: `${dbId}-part`,
          type: 'compaction',
          model,
          order: 0,
          timestamp: Date.now(),
        } as any],
      })).catch((e) => log.warn(`Failed to persist compaction marker: ${e}`));
    }
  }
  sessionState.compactionStartTimes.clear();
  // The compaction turn has ended — stop suppressing the manual summary.
  sessionState.pendingCompactionSummary = false;
  sessionState.compactionSummaryMessageIds.clear();
};

/**
 * Used by sessionHandlers to associate file diffs with the current message.
 */
export const getCurrentAssistantMessageId = (sessionState: SessionState): string | null => {
  return sessionState.currentAssistantMessageId;
};

export const resetMessageTracking = (sessionState: SessionState): void => {
  sessionState.messageRoles.clear();
  sessionState.completedMessageIds.clear();
  sessionState.currentAssistantMessageId = null;
  sessionState.mappingAttempted.clear();
  sessionState.compactionStartTimes.clear();
  sessionState.pendingCompactionSummary = false;
  sessionState.compactionSummaryMessageIds.clear();
  log.debug(`Message tracking reset for session ${sessionState.sessionId}`);
};

/**
 * For cases where parts haven't arrived yet but we need to associate diffs.
 */
export const setCurrentAssistantMessageId = (messageId: string, sessionState: SessionState): void => {
  sessionState.currentAssistantMessageId = messageId;
  log.debug(`Assistant message ID set manually: ${messageId}`);
};
