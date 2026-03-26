// services/browser-extension/agentEventListener.ts
// Subscribes to OpenCode SDK events and translates them to the extension's SSE format

import fs from 'fs';
import path from 'path';
import { randomUUID } from 'crypto';
import type { SessionState } from '../../state.js';
import { agentState, type AgentSession } from './agentState.js';
import { sendAgentSSE } from './agentSse.js';
import { saveMessage, touchSession, savePart, nextPartOrder, updateMessageFinalText, saveUploadedImage } from './extensionDb.js';
import { getUserPaths } from '../../config.js';
import { popLatestScreenshot } from '../../utils/screenshotCache.js';
import { createLogger } from '../../utils/logger.js';

const log = createLogger('AGENT-EVT');

/**
 * Resolve the DB message ID for a given SDK message ID.
 * Uses a stable mapping (like main backend's ensureMessageIdMapping + getDbMessageId).
 * On first encounter, maps the SDK ID to the current assistant message ID set by chat.ts.
 */
function resolveDbMessageId(sdkMessageId: string, agentSession: AgentSession): string {
  // Check existing mapping
  if (sdkMessageId && agentSession.sdkToDbMessageId.has(sdkMessageId)) {
    return agentSession.sdkToDbMessageId.get(sdkMessageId)!;
  }

  // No mapping yet — register using the stable currentAssistantMessageId
  const dbId = agentSession.currentAssistantMessageId || `assistant-${Date.now()}`;

  if (sdkMessageId) {
    agentSession.sdkToDbMessageId.set(sdkMessageId, dbId);
    log.debug(`Mapped SDK message ${sdkMessageId} → DB message ${dbId}`);
  }

  return dbId;
}

interface Event {
  type: string;
  properties: Record<string, any>;
}

/**
 * Start the event listener for a browser extension agent session.
 * Translates OpenCode SDK events into the extension's expected SSE format.
 */
export const startAgentEventListener = async (
  agentSession: AgentSession,
  sessionState: SessionState,
): Promise<void> => {
  if (!sessionState.client) throw new Error('Client not initialized');

  // Abort any previous listener
  if (sessionState.eventAbortController) {
    sessionState.eventAbortController.abort();
  }

  const abortController = new AbortController();
  sessionState.eventAbortController = abortController;

  const sessionId = agentSession.id;

  try {
    const events = await sessionState.client.event.subscribe();
    log.info(`Agent event listener started for session ${sessionId}`);

    for await (const event of events.stream as AsyncIterable<Event>) {
      if (abortController.signal.aborted) break;

      const { type, properties } = event;

      switch (type) {
        case 'message.part.updated':
          handlePartUpdated(properties, agentSession);
          break;

        case 'message.updated':
          handleMessageUpdated(properties, agentSession);
          break;

        case 'session.idle':
          handleSessionIdle(agentSession);
          break;

        case 'message.part.delta':
        case 'server.heartbeat':
          // Ignored
          break;

        default:
          break;
      }
    }
  } catch (err) {
    if (abortController.signal.aborted) {
      log.info(`Agent listener cleanly stopped for session ${sessionId}`);
      return;
    }
    log.error(`Agent listener crash for session ${sessionId}:`, err);
    sendAgentSSE(sessionId, 'error', {
      sessionId,
      error: (err as Error).message,
    });
  }
};

/**
 * Handle message.part.updated — translate to extension's "message" SSE event
 */
function handlePartUpdated(properties: Record<string, any>, agentSession: AgentSession): void {
  const part = properties.part;
  if (!part) return;

  const sessionId = agentSession.id;
  const requestId = agentSession.activeRequestId;
  const username = agentSession.username;

  // Resolve the DB message ID using stable mapping (like main backend's ensureMessageIdMapping)
  const sdkMessageId = part.messageID || part.id || '';
  const messageId = resolveDbMessageId(sdkMessageId, agentSession);

  // TEXT — streaming assistant response
  if (part.type === 'text' && part.text) {
    // Skip user message echo — OpenCode echoes the user's prompt back as a text part.
    // The frontend SSE handler already filters this (ChatContext.tsx), but we must also
    // skip it here to prevent the echo from being persisted to the DB.
    const lastUserMsg = [...agentSession.messages].reverse().find(m => m.role === 'user');
    if (lastUserMsg && part.text.trim() === lastUserMsg.content.trim()) {
      log.debug('Skipping user message echo');
      return;
    }

    agentSession.streamBuffer = part.text;

    // Update the correct in-memory message using the mapped ID
    const targetMsg = agentSession.messages.find(m => m.id === messageId);
    if (targetMsg && targetMsg.role === 'assistant') {
      targetMsg.content = part.text;
      targetMsg.isStreaming = true;
    }

    log.debug(`Text event: ${part.text.substring(0, 80)}...`);

    sendAgentSSE(sessionId, 'message', {
      id: part.messageID || part.id,
      sessionId,
      role: 'assistant',
      content: part.text,
      messageType: 'chat',
      requestId,
      isStreaming: true,
      isFinal: false,
      createdAt: new Date().toISOString(),
    });

    // Persist text part to DB
    if (username) {
      try {
        savePart(username, {
          sessionId,
          messageId,
          id: part.id || `text-${Date.now()}`,
          type: 'text',
          data: { text: part.text },
          partOrder: nextPartOrder(),
          timestamp: Date.now(),
        });
      } catch (err) {
        log.warn('Failed to persist text part:', (err as Error).message);
      }
    }
  }

  // TOOL — browser tool call in progress
  else if (part.type === 'tool') {
    const toolName: string = part.tool || '';
    const status = part.state?.status || 'pending';
    const input = part.state?.input || {};
    const output = part.state?.output || {};
    const title = part.state?.title || toolName;

    log.debug(`Tool event: ${toolName} — ${status}`);

    let content: string;
    if (status === 'running' || status === 'pending') {
      content = `Using tool: ${title}...`;
    } else if (status === 'completed') {
      content = `Tool ${title} completed.`;
    } else if (status === 'error') {
      content = `Tool ${title} failed.`;
    } else {
      content = `Tool: ${title} (${status})`;
    }

    const toolId = part.id || `tool-${Date.now()}`;

    // Build metadata — enrich web_search_images with parsed images/results
    const metadata: Record<string, any> = {
      tool: toolName, status, input,
      output: status === 'completed' ? output : undefined,
      title,
    };

    // Enrich chrome_screenshot: pop base64 from proxy cache, save to disk, send data URL via SSE
    if ((toolName === 'chrome_screenshot' || toolName === 'chrome-browser_chrome_screenshot' || toolName === 'mcp_chrome-browser_chrome_screenshot') && status === 'completed') {
      const cached = popLatestScreenshot();
      if (cached && username) {
        try {
          const { base64, mimeType } = cached;
          // Save screenshot to disk as a persistent file
          const screenshotId = randomUUID();
          const ext = mimeType === 'image/png' ? '.png' : '.jpg';
          const filename = `screenshot-${screenshotId}${ext}`;
          const { uploadsPath } = getUserPaths(username);
          fs.mkdirSync(uploadsPath, { recursive: true });
          const filePath = path.join(uploadsPath, filename);
          fs.writeFileSync(filePath, Buffer.from(base64, 'base64'));

          // Save to uploaded_images table so history can reconstruct the data URL
          saveUploadedImage(username, {
            id: screenshotId, filename, originalName: filename,
            mimeType, path: filePath, size: Buffer.byteLength(base64, 'base64'),
            createdAt: new Date().toISOString(),
          });

          metadata.screenshotDataUrl = `data:${mimeType};base64,${base64}`;
          metadata.screenshotId = screenshotId;
          metadata.output = undefined;
          log.info(`Screenshot saved: ${screenshotId} (${filename})`);
        } catch (err) {
          log.warn('Screenshot save failed:', (err as Error).message);
        }
      } else if (!cached) {
        log.warn('Screenshot completed but no cached base64 found (proxy may not have intercepted)');
      }
    }

    if (toolName === 'web_search_images' && status === 'completed') {
      try {
        const outputData = typeof output === 'string' ? JSON.parse(output) : output;
        if (outputData?.success) {
          metadata.webSearch = {
            query: outputData.query || input?.query || '',
            topic: outputData.topic || input?.topic || 'general',
            images: (outputData.images || []).map((img: any) => ({
              url: img.url || '', description: img.description || '',
            })),
            results: (outputData.results || []).map((r: any) => ({
              title: r.title || '', url: r.url || '', content: r.content || '',
              publishedDate: r.publishedDate || '', domain: r.domain || '', favicon: r.favicon || '',
            })),
          };
        }
      } catch { /* parse failure — send raw output */ }
    }

    sendAgentSSE(sessionId, 'message', {
      id: toolId,
      sessionId,
      role: 'assistant',
      content,
      messageType: 'tool_use',
      requestId,
      isStreaming: status === 'running' || status === 'pending',
      isFinal: false,
      metadata,
      createdAt: new Date().toISOString(),
    });

    // Persist tool part to DB
    if (username) {
      try {
        // For screenshots, store screenshotId instead of huge base64 output
        const persistOutput = metadata.screenshotId ? undefined : output;
        savePart(username, {
          sessionId,
          messageId,
          id: toolId,
          type: 'tool',
          data: {
            tool: toolName, status, input, output: persistOutput, title,
            ...(metadata.screenshotId ? { screenshotId: metadata.screenshotId } : {}),
          },
          partOrder: nextPartOrder(),
          timestamp: Date.now(),
        });
      } catch (err) {
        log.warn('Failed to persist tool part:', (err as Error).message);
      }
    }
  }

  // REASONING — send full reasoning text + persist
  else if (part.type === 'reasoning' && part.text) {
    log.debug(`Reasoning event: ${part.text.substring(0, 80)}...`);

    const reasoningId = part.id || `reasoning-${Date.now()}`;

    sendAgentSSE(sessionId, 'reasoning', {
      id: reasoningId,
      sessionId,
      requestId,
      text: part.text,
    });

    // Persist reasoning part to DB
    if (username) {
      try {
        savePart(username, {
          sessionId,
          messageId,
          id: reasoningId,
          type: 'reasoning',
          data: { text: part.text },
          partOrder: nextPartOrder(),
          timestamp: Date.now(),
        });
      } catch (err) {
        log.warn('Failed to persist reasoning part:', (err as Error).message);
      }
    }
  }
}

/**
 * Handle message.updated — message completed
 */
function handleMessageUpdated(properties: Record<string, any>, agentSession: AgentSession): void {
  const info = properties.info;
  if (!info) return;

  const sessionId = agentSession.id;
  const requestId = agentSession.activeRequestId;

  // Only handle assistant message completion
  if (info.role === 'assistant' && info.time?.completed) {
    const finalContent = agentSession.streamBuffer;
    log.info(`Message complete: ${finalContent.substring(0, 80)}...`);

    // Resolve the correct DB message ID via mapping
    const sdkMsgId = info.id || '';
    const dbMessageId = resolveDbMessageId(sdkMsgId, agentSession);

    // Update the correct in-memory message
    const targetMsg = agentSession.messages.find(m => m.id === dbMessageId);
    if (targetMsg && targetMsg.role === 'assistant') {
      targetMsg.isStreaming = false;
      targetMsg.isFinal = true;
      targetMsg.content = finalContent;
    }

    // If no streaming events fired (response came all at once), send the content now
    if (finalContent) {
      sendAgentSSE(sessionId, 'message', {
        id: info.id || `msg-${Date.now()}`,
        sessionId,
        role: 'assistant',
        content: finalContent,
        messageType: 'chat',
        requestId,
        isStreaming: false,
        isFinal: true,
        createdAt: new Date().toISOString(),
      });
    }

    // Update assistant message final text in DB
    if (agentSession.username) {
      try {
        updateMessageFinalText(agentSession.username, sessionId, dbMessageId, finalContent);
        touchSession(agentSession.username, sessionId);
      } catch (err) {
        log.warn('Failed to update final text:', (err as Error).message);
      }
    }

    // Send usage data — extension expects specific fields with .toFixed() calls
    const tokens = info.tokens as any;
    sendAgentSSE(sessionId, 'usage', {
      sessionId,
      inputTokens: tokens?.input || 0,
      outputTokens: tokens?.output || 0,
      totalCostUsd: info.cost || 0,
      durationMs: 0,
      numTurns: 1,
    });
  }
}

/**
 * Handle session.idle — all work complete
 */
function handleSessionIdle(agentSession: AgentSession): void {
  const sessionId = agentSession.id;
  const requestId = agentSession.activeRequestId;

  log.info(`Agent session idle: ${sessionId}`);

  // Send status to mark the request as done (not the session)
  // The extension uses this to stop the "Working..." spinner
  if (requestId) {
    sendAgentSSE(sessionId, 'status', {
      sessionId,
      requestId,
      status: 'completed',
    });
  }

  // Reset state for next request (but keep session alive)
  agentSession.activeRequestId = null;
  agentSession.streamBuffer = '';
}
