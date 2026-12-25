// listeners/sessionHandlers.ts
import { ulid } from 'ulid';
import { SessionState } from '../state.js';
import { sendSSE } from '../services/sse.js';
import { parseDiff } from '../utils/diffParser.js';
import {
  updateMessageFinals,
  updateLastEmptyAssistantMessage,
  addMessage,
  appendMessagePart,
  markInFlightAssistantInterrupted,
  runWithUserDb,
} from '../services/storage/database.js';
import { PROVIDER } from '../utils/errors/codes.js';
import { classifyProviderError } from '../utils/errors/providerErrors.js';
import {
  addFileDiffPart,
  getFinalText,
  getFinalReasoning,
  getAllParts,
  clearAllPendingMessages,
  getPendingMessageIds,
  getDbMessageId,
  hasMessageIdMapping,
  registerMessageIdMapping,
  clearAllMessageIdMappings,
} from '../utils/messageStateHelpers.js';
import { getCurrentAssistantMessageId, resetMessageTracking, flushPendingCompactions, handleSessionError } from './messageHandlers.js';
import { onSessionIdle as channelOnSessionIdle } from '../channels/channelRouter.js';
import { createLogger } from '../utils/logger.js';
import { releaseBrowserControl } from '../services/mcp/browserControlLock.js';
const log = createLogger('SESSION');
const isBootSessionId = (sessionId: string | null | undefined): boolean =>
  !!sessionId && sessionId.startsWith('boot-');

export interface SessionStatusProperties {
  status?: any;
  [key: string]: any;
}

export interface SessionDiffProperties {
  path?: string;
  diff?: string;
}

const getMessageIdForDiff = (sessionState: SessionState): string | null => {
  const currentId = getCurrentAssistantMessageId(sessionState);
  if (currentId) return currentId;

  const pendingIds = getPendingMessageIds(sessionState);
  if (pendingIds.length > 0) {
    return pendingIds[pendingIds.length - 1];
  }

  return null;
};

// A retry that carries an `action` (Zen's "Free limit reached", Go's usage cap) won't recover
// by waiting: opencode would retry it for minutes with no other event. Returns the text to
// report (null for an ordinary backoff retry) so callers end the turn with it and abort.
export const unrecoverableRetryMessage = (status: any): string | null => {
  if (status?.type !== 'retry' || !status.action) return null;
  const text = status.message || status.action.title || 'Provider unavailable';
  const link = status.action.link;
  // Go's usage-limit message already ends with the link.
  return link && !text.includes(link) ? `${text} ${link}` : text;
};

// True for an event from a child (subagent) session: the root turn goes on after it.
export const isChildSessionEvent = (properties: { sessionID?: string } | undefined, sessionState: SessionState): boolean => {
  const root = sessionState.opencodeSession?.id;
  return !!(root && properties?.sessionID && properties.sessionID !== root);
};

// Aborts the root session, which ends the whole turn, plus the event's child session if it
// came from a subagent: aborting only the child would leave the parent retrying.
export const abortTurnSessions = (sessionState: SessionState, eventSessionId?: string): void => {
  for (const id of new Set([sessionState.opencodeSession?.id, eventSessionId])) {
    if (!id) continue;
    void sessionState.client?.session.abort({ path: { id } })
      .catch((err: unknown) => log.warn(`Abort after unrecoverable retry failed: ${(err as Error)?.message || err}`));
  }
};

export const handleSessionStatus = (properties: SessionStatusProperties, sessionState: SessionState): void => {
  const status = properties.status || properties;
  log.debug(`(${sessionState.sessionId}): ${JSON.stringify(status)}`);

  if (isBootSessionId(sessionState.sessionId)) {
    return;
  }

  // Stale diffs from previous turn must not bleed into a new session
  if (status === 'started' || status?.state === 'started') {
    sessionState.pendingDiffs = [];
  }

  if (status?.type === 'retry' && typeof status.message === 'string' && status.message) {
    sessionState.lastRetryError = status.message;
  }

  // Report it like a session.error and abort, once per turn (turnError is reset when a prompt
  // is armed); the abort's session.idle then ends the turn, so channels relay one message
  // and busy/queue state is freed.
  const fatal = unrecoverableRetryMessage(status);
  if (fatal && (properties.sessionID || sessionState.opencodeSession?.id) && sessionState.turnError == null) {
    handleSessionError({ error: { name: 'APIError', data: { message: fatal } } }, sessionState);
    abortTurnSessions(sessionState, properties.sessionID);
  }

  sendSSE('session_status', { status, sessionId: sessionState.sessionId });
};

/**
 * All parts have arrived — safe to finalize and persist to DB.
 */
export const handleSessionIdle = async (sessionState: SessionState): Promise<void> => {
  const sessionId = sessionState.sessionId;
  log.debug(`Session idle (${sessionId})`);

  // Guard against concurrent calls (session.idle can fire twice rapidly)
  if ((sessionState as any)._idleSaving) {
    log.debug(`Session idle already in progress, skipping (${sessionId})`);
    return;
  }
  (sessionState as any)._idleSaving = true;

  // Cancel any pending fetch-failed watchdog — OpenCode recovered naturally
  if (sessionState.fetchFailedWatchdog) {
    clearTimeout(sessionState.fetchFailedWatchdog);
    sessionState.fetchFailedWatchdog = null;
  }
  // Same for the no-progress watchdog: idle means events flowed (or the prompt
  // ended) so the silence-detector is no longer needed.
  clearNoProgressWatchdog(sessionState);

  if (isBootSessionId(sessionId)) {
    log.debug(`Ignoring boot-session idle event: ${sessionId}`);
    clearAllPendingMessages(sessionState);
    clearAllMessageIdMappings(sessionState);
    sessionState.pendingDiffs = [];
    sessionState.wasCancelled = false;
    sessionState.lastErrorDedupKey = null;
    (sessionState as any)._idleSaving = false;
    return;
  }

  if (sessionId) {
    const pendingMessageIds = getPendingMessageIds(sessionState);

    log.info(`Saving ${pendingMessageIds.length} pending messages`);

    for (const sdkMessageId of pendingMessageIds) {
      try {
        processQueuedDiffs(sdkMessageId, sessionId, sessionState);

        let dbMessageId = getDbMessageId(sdkMessageId, sessionState);

        // If no mapping exists, create a proper DB record instead of relying on fallback
        if (dbMessageId === sdkMessageId && !hasMessageIdMapping(sdkMessageId, sessionState)) {
          const newId = `auto-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
          const created = await addMessage(sessionId, {
            id: newId,
            role: 'assistant',
            content: '',
            parts: [],
          });
          if (created) {
            registerMessageIdMapping(sdkMessageId, newId, sessionState);
            dbMessageId = newId;
            log.debug(`Created DB message ${newId} for unmapped SDK ${sdkMessageId}`);
          } else {
            log.warn(`Failed to create DB message for unmapped SDK: ${sdkMessageId}`);
            continue;
          }
        }

        const finalText = getFinalText(sdkMessageId, sessionState);
        const finalReasoning = getFinalReasoning(sdkMessageId, sessionState);

        log.debug(
          `Saving message: ${sdkMessageId}\n` +
          `  - DB ID: ${dbMessageId}\n` +
          `  - Text: ${finalText.length} chars\n` +
          `  - Reasoning: ${finalReasoning.length} chars`
        );

        const updated = await updateMessageFinals(
          sessionId,
          dbMessageId,
          finalText,
          finalReasoning || undefined,
        );

        if (updated) {
          log.debug(`Saved message ${sdkMessageId} -> DB ID: ${dbMessageId}`);
        } else {
          log.warn(`updateMessageFinals failed for ${sdkMessageId} (DB ID: ${dbMessageId})`);
        }

      } catch (err) {
        log.error(`Failed to save message ${sdkMessageId}:`, err);
      }
    }

    // Must deliver before clearing — channel handlers read pending message state
    await channelOnSessionIdle(sessionState).catch(err => {
      log.error('Channel delivery error:', err);
    });

    clearAllPendingMessages(sessionState);
    // Stale mappings would cause writes to wrong DB messages on next turn
    clearAllMessageIdMappings(sessionState);
    sessionState.pendingDiffs = [];
  }

  // Reset cancel flag AFTER all saving, not before — avoids race with message.updated errors
  sessionState.wasCancelled = false;
  releaseBrowserControl('desktop', sessionId);
  // Clear so the next prompt's failures get a fresh banner instead of being
  // suppressed as duplicates of the prior turn's error.
  sessionState.lastErrorDedupKey = null;
  (sessionState as any)._idleSaving = false;

  // Close any in-flight compaction step now the turn has settled.
  flushPendingCompactions(sessionState);

  sendSSE('session_idle', {
    idle: true,
    sessionId: sessionId,
  });
};

/**
 * Associates file diffs with the current assistant message, or queues them if no message yet.
 */
export const handleSessionDiff = (properties: SessionDiffProperties, sessionState: SessionState): void => {
  const filePath = properties.path;
  const diffString = properties.diff;

  if (isBootSessionId(sessionState.sessionId)) {
    return;
  }

  if (!filePath) {
    log.debug('File change: no path, skipping');
    return;
  }

  log.debug(`File change: ${filePath}`);

  const sessionId = sessionState.sessionId;
  const messageId = getMessageIdForDiff(sessionState);

  if (!messageId) {
    log.debug(`No messageId available, queuing diff for: ${filePath}`);
    sessionState.pendingDiffs.push({
      path: filePath,
      diffString,
      timestamp: Date.now(),
    });

    // Send SSE even when queuing — frontend needs live updates regardless
    const parsedDiff = parseDiff(diffString, filePath);
    sendSSE('file_change', {
      messageId: null,
      sessionId: sessionId,
      path: filePath,
      raw: diffString,
      ...parsedDiff,
    });
    return;
  }

  processDiff(filePath, diffString, messageId, sessionId, sessionState);
};

const processDiff = (
  filePath: string,
  diffString: string | undefined,
  sdkMessageId: string,
  sessionId: string | null,
  sessionState: SessionState,
): void => {
  const parsedDiff = parseDiff(diffString, filePath);
  // ULID ensures proper chronological sorting when multiple diffs arrive in the same millisecond
  const partId = ulid();

  log.debug(`Processing diff for message: ${sdkMessageId}, path: ${filePath}`);
  log.debug('Parsed diff:', parsedDiff ? {
    operation: parsedDiff.operation,
    summary: parsedDiff.summary,
    hunksCount: parsedDiff.hunks.length,
  } : 'null');

  if (parsedDiff) {
    const fileDiffPart = addFileDiffPart(
      sdkMessageId,
      partId,
      filePath,
      parsedDiff.operation,
      parsedDiff.summary,
      parsedDiff.hunks,
      diffString,
      sessionState,
    );

    log.debug(`Added diff part: ${fileDiffPart.id}, order: ${fileDiffPart.order}`);

    if (sessionId) {
      const dbMessageId = getDbMessageId(sdkMessageId, sessionState);

      if (hasMessageIdMapping(sdkMessageId, sessionState)) {
        appendMessagePart(sessionId, dbMessageId, {
          id: fileDiffPart.id,
          type: 'file_diff',
          path: fileDiffPart.path,
          operation: fileDiffPart.operation,
          summary: fileDiffPart.summary,
          hunks: fileDiffPart.hunks,
          raw: fileDiffPart.raw,
          timestamp: fileDiffPart.timestamp,
          order: fileDiffPart.order,
        }).catch((err) => log.error('Failed to append file diff:', err));
      } else {
        log.debug(`No DB mapping yet for ${sdkMessageId}, will save at session.idle`);
      }
    }
  }

  sendSSE('file_change', {
    messageId: sdkMessageId,
    sessionId: sessionId,
    path: filePath,
    raw: diffString,
    ...parsedDiff,
  });
};

/**
 * Call when messageId becomes available — drains the pending diffs queue.
 */
export const processQueuedDiffs = (sdkMessageId: string, sessionId: string | null, sessionState: SessionState): void => {
  if (sessionState.pendingDiffs.length === 0) return;

  log.debug(`Processing ${sessionState.pendingDiffs.length} queued diffs for message: ${sdkMessageId}`);

  for (const pending of sessionState.pendingDiffs) {
    processDiff(pending.path, pending.diffString, sdkMessageId, sessionId, sessionState);
  }

  sessionState.pendingDiffs = [];
};

export const resetSessionTracking = (sessionState: SessionState): void => {
  sessionState.pendingDiffs = [];
  clearAllMessageIdMappings(sessionState);
  resetMessageTracking(sessionState);
  log.debug(`Session tracking reset for ${sessionState.sessionId}`);
};

// ── No-progress watchdog ──
//
// Fires if a prompt has been in flight for `NO_PROGRESS_WINDOW_MS` without
// emitting a single session event (text part, reasoning, tool, diff). The
// canonical case: an exhausted/invalid API key where the provider SDK retries
// silently inside opencode and never surfaces info.error — the user sees the
// spinner forever. Any real activity clears the watchdog before it fires, so
// legitimate slow responses (long thinks, image gen) don't trip it.

const NO_PROGRESS_WINDOW_MS = 60_000;

export const clearNoProgressWatchdog = (sessionState: SessionState): void => {
  if (sessionState.noProgressWatchdog) {
    clearTimeout(sessionState.noProgressWatchdog);
    sessionState.noProgressWatchdog = null;
  }
};

export const armNoProgressWatchdog = (sessionState: SessionState): void => {
  clearNoProgressWatchdog(sessionState);
  sessionState.lastRetryError = null;
  sessionState.turnError = null;
  const sessionId = sessionState.sessionId;
  sessionState.noProgressWatchdog = setTimeout(() => {
    sessionState.noProgressWatchdog = null;

    // No pendingMessageIds guard: when the SDK silently retries an exhausted
    // key, no assistant message ever registers — that's exactly the case
    // we need to escape, so we always emit the synthetic stuck-error to
    // unblock the user's spinner.
    log.warn(`[NO_PROGRESS] ${sessionId} produced no events for ${NO_PROGRESS_WINDOW_MS / 1000}s - surfacing synthetic stuck error`);

    const { lastRetryError } = sessionState;
    sessionState.turnError ??= "The model didn't respond." + (lastRetryError ? ` Last error: ${lastRetryError}` : '');
    sendSSE('error', {
      sessionId,
      // A known retry reason gets the same code a session.error with that text would.
      code: lastRetryError ? classifyProviderError({ message: lastRetryError }) : PROVIDER.NO_PROGRESS,
      message: "The model didn't respond. Check your connection or try another model."
        + (lastRetryError ? ` Last error: ${lastRetryError.slice(0, 200)}` : ''),
      provider: sessionState.currentProvider,
      model: sessionState.currentModel,
    });

    // Mirror the info.error path: flip the in-flight bubble to interrupted so
    // the streaming cursor stops blinking immediately.
    if (sessionState.username) {
      const username = sessionState.username;
      void runWithUserDb(username, async () => {
        try {
          const markedId = await markInFlightAssistantInterrupted(sessionId);
          if (markedId) {
            log.info(`[NO_PROGRESS] Marked assistant ${markedId} as interrupted`);
          }
        } catch (err) {
          log.warn(`[NO_PROGRESS] markInFlightAssistantInterrupted failed: ${(err as Error)?.message || err}`);
        }
      }).catch(() => { /* logged */ });
    }

    // Force-idle so pendingMessageIds is cleared and the next prompt is unblocked.
    handleSessionIdle(sessionState).catch((err) => log.error('No-progress force-idle error:', err));
  }, NO_PROGRESS_WINDOW_MS);
};
