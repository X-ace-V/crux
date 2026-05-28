// services/browser-extension/extensionEventListener.ts

import fs from 'fs';
import path from 'path';
import { randomUUID } from 'crypto';
import type { SessionState } from '../../state.js';
import type { ExtensionSession } from './extensionState.js';
import { sendExtensionSse } from './extensionSse.js';
import { touchSession, savePart, nextPartOrder, updateMessageFinalText, saveUploadedImage } from './extensionDb.js';
import { getUserPaths } from '../../config.js';
import { popLatestScreenshot, popScreenshotById } from '../../utils/screenshotCache.js';
import { createLogger, errMsg } from '../../utils/logger.js';
import { event } from '../../services/analytics/index.js';
import { releaseBrowserControl } from '../mcp/browserControlLock.js';

const log = createLogger('EXT-EVENTS');

/** Pull the screenshot cache id out of the tool's output payload. The proxy
 *  (chromeBridgeProxy.ts) embeds `cacheId` in the text half of the MCP
 *  response because OpenCode strips image content but keeps text. We tolerate
 *  both shapes OpenCode hands us — a raw JSON string, and a parsed object. */
function extractScreenshotCacheId(toolOutput: unknown): string | null {
  if (!toolOutput) return null;

  // Parsed object: { cacheId, ... } directly, or { content: [{ type: 'text', text: JSON }] }.
  if (typeof toolOutput === 'object') {
    const direct = (toolOutput as any).cacheId;
    if (typeof direct === 'string' && direct.length > 0) return direct;
    const content = (toolOutput as any).content;
    if (Array.isArray(content)) {
      for (const item of content) {
        if (item?.type === 'text' && typeof item.text === 'string') {
          try {
            const parsed = JSON.parse(item.text);
            if (typeof parsed?.cacheId === 'string') return parsed.cacheId;
          } catch { /* not JSON */ }
        }
      }
    }
  }

  // Raw string: could be plain JSON, or a stringified content array.
  if (typeof toolOutput === 'string' && toolOutput.length > 0) {
    try {
      const parsed = JSON.parse(toolOutput);
      if (typeof parsed?.cacheId === 'string') return parsed.cacheId;
      if (Array.isArray(parsed?.content)) {
        for (const item of parsed.content) {
          if (item?.type === 'text' && typeof item.text === 'string') {
            try {
              const inner = JSON.parse(item.text);
              if (typeof inner?.cacheId === 'string') return inner.cacheId;
            } catch { /* not JSON */ }
          }
        }
      }
    } catch { /* not JSON */ }
  }

  return null;
}

function resolveDatabaseMessageId(sdkMessageId: string, extensionSession: ExtensionSession): string {
  if (sdkMessageId && extensionSession.sdkToDbMessageId.has(sdkMessageId)) {
    return extensionSession.sdkToDbMessageId.get(sdkMessageId)!;
  }

  const databaseMessageId = extensionSession.currentAssistantMessageId || `assistant-${Date.now()}`;

  if (sdkMessageId) {
    extensionSession.sdkToDbMessageId.set(sdkMessageId, databaseMessageId);
    log.debug(`Mapped SDK message ${sdkMessageId} -> DB message ${databaseMessageId}`);
  }

  return databaseMessageId;
}

interface OpenCodeEvent {
  type: string;
  properties: Record<string, any>;
}

export const startExtensionEventListener = async (
  extensionSession: ExtensionSession,
  sessionState: SessionState,
): Promise<void> => {
  if (!sessionState.client) throw new Error('Client not initialized');

  // If a listener is already active (not aborted), do NOT subscribe again.
  // Previously we aborted the old controller and started a fresh subscription,
  // but the old for-await-of loop kept pulling from its stream and only
  // checked the abort signal on the NEXT event — so for a few events each
  // new tool-use fired both the old and new handlers. Visible as Session
  // idle / Message complete / Screenshot completed firing 2–3 times in a
  // row and tool-output caches being popped by the duplicate handler before
  // the UI-bound one could read them.
  if (sessionState.eventAbortController && !sessionState.eventAbortController.signal.aborted) {
    log.debug(`Listener already active for session ${extensionSession.id}; skipping re-subscribe`);
    return;
  }

  const abortController = new AbortController();
  sessionState.eventAbortController = abortController;

  const sessionId = extensionSession.id;

  try {
    const eventSubscription = await sessionState.client.event.subscribe();
    log.info(`Extension event listener started for session ${sessionId}`);

    for await (const event of eventSubscription.stream as AsyncIterable<OpenCodeEvent>) {
      if (abortController.signal.aborted) break;

      const { type, properties: eventProperties } = event;

      switch (type) {
        case 'message.part.updated':
          handlePartUpdated(eventProperties, extensionSession);
          break;

        case 'message.updated':
          handleMessageUpdated(eventProperties, extensionSession);
          break;

        case 'session.idle':
          handleSessionIdle(extensionSession);
          break;

        case 'message.part.delta':
        case 'server.heartbeat':
          // Ignored
          break;

        default:
          break;
      }
    }
  } catch (err: unknown) {
    if (abortController.signal.aborted) {
      log.info(`Extension listener cleanly stopped for session ${sessionId}`);
      return;
    }
    const msg = errMsg(err);
    log.error(`Extension listener crash for session ${sessionId}: ${msg}`);
    sendExtensionSse(sessionId, 'error', {
      sessionId,
      error: msg,
    });
  }
};

function handlePartUpdated(eventProperties: Record<string, any>, extensionSession: ExtensionSession): void {
  const updatedPart = eventProperties.part;
  if (!updatedPart) return;

  const sessionId = extensionSession.id;
  const requestId = extensionSession.activeRequestId;
  const username = extensionSession.username;

  const sdkMessageId = updatedPart.messageID || updatedPart.id || '';
  const messageId = resolveDatabaseMessageId(sdkMessageId, extensionSession);

  if (updatedPart.type === 'text' && updatedPart.text) {
    const lastUserMessage = [...extensionSession.messages].reverse().find(message => message.role === 'user');
    if (lastUserMessage && updatedPart.text.trim() === lastUserMessage.content.trim()) {
      log.debug('Skipping user message echo');
      return;
    }

    extensionSession.streamBuffer = updatedPart.text;

    const targetMessage = extensionSession.messages.find(message => message.id === messageId);
    if (targetMessage && targetMessage.role === 'assistant') {
      targetMessage.content = updatedPart.text;
      targetMessage.isStreaming = true;
    }

    log.debug(`Text event: ${updatedPart.text.substring(0, 80)}...`);

    sendExtensionSse(sessionId, 'message', {
      id: updatedPart.messageID || updatedPart.id,
      sessionId,
      role: 'assistant',
      content: updatedPart.text,
      messageType: 'chat',
      requestId,
      isStreaming: true,
      isFinal: false,
      createdAt: new Date().toISOString(),
    });

    if (username) {
      try {
        savePart(username, {
          sessionId,
          messageId,
          id: updatedPart.id || `text-${Date.now()}`,
          type: 'text',
          data: { text: updatedPart.text },
          partOrder: nextPartOrder(),
          timestamp: Date.now(),
        });
      } catch (err) {
        log.warn('Failed to persist text part:', (err as Error).message);
      }
    }
  }

  else if (updatedPart.type === 'tool') {
    const toolName: string = updatedPart.tool || '';
    const toolStatus = updatedPart.state?.status || 'pending';
    const toolInput = updatedPart.state?.input || {};
    const toolOutput = updatedPart.state?.output || {};
    const toolTitle = updatedPart.state?.title || toolName;

    log.debug(`Tool event: ${toolName} - ${toolStatus}`);

    let toolMessageText: string;
    if (toolStatus === 'running' || toolStatus === 'pending') {
      toolMessageText = `Using tool: ${toolTitle}...`;
    } else if (toolStatus === 'completed') {
      toolMessageText = `Tool ${toolTitle} completed.`;
    } else if (toolStatus === 'error') {
      toolMessageText = `Tool ${toolTitle} failed.`;
    } else {
      toolMessageText = `Tool: ${toolTitle} (${toolStatus})`;
    }

    const toolMessageId = updatedPart.id || `tool-${Date.now()}`;

    const toolMetadata: Record<string, any> = {
      tool: toolName,
      status: toolStatus,
      input: toolInput,
      output: toolStatus === 'completed' ? toolOutput : undefined,
      title: toolTitle,
    };

    // Match any tool whose id contains `chrome_screenshot` — covers the bare
    // name, `chrome-browser_chrome_screenshot`, `mcp_chrome-browser_…`, and
    // any future MCP prefix the bridge/OpenCode happens to use. The proxy
    // already uses the same substring match when deciding to cache.
    //
    // `chrome_computer` with action='screenshot' produces the same image
    // payload — the modify-web skill bans chrome_screenshot, so this is the
    // fallback path. Keep in sync with the proxy's isScreenshot gate.
    const computerAction = typeof toolName === 'string' && toolName.includes('chrome_computer')
      ? (toolInput as any)?.action
      : undefined;
    const isScreenshotTool = typeof toolName === 'string'
      && (toolName.includes('chrome_screenshot') || computerAction === 'screenshot');
    if (isScreenshotTool && toolStatus === 'completed') {
      // Prefer id-based lookup — the proxy embeds `cacheId` in the tool
      // output's text payload. Fall back to "latest" only when the id is
      // missing (older proxy build, malformed output) so behavior degrades
      // gracefully instead of breaking entirely.
      const cacheId = extractScreenshotCacheId(toolOutput);
      const cachedScreenshot = cacheId
        ? popScreenshotById(cacheId) ?? popLatestScreenshot()
        : popLatestScreenshot();
      if (cachedScreenshot && username) {
        try {
          const { base64, mimeType } = cachedScreenshot;
          const screenshotId = randomUUID();
          const screenshotExtension = mimeType === 'image/png' ? '.png' : '.jpg';
          const filename = `screenshot-${screenshotId}${screenshotExtension}`;
          const { uploadsPath } = getUserPaths(username);
          fs.mkdirSync(uploadsPath, { recursive: true });
          const filePath = path.join(uploadsPath, filename);
          fs.writeFileSync(filePath, Buffer.from(base64, 'base64'));

          saveUploadedImage(username, {
            id: screenshotId, filename, originalName: filename,
            mimeType, path: filePath, size: Buffer.byteLength(base64, 'base64'),
            createdAt: new Date().toISOString(),
          });

          toolMetadata.screenshotDataUrl = `data:${mimeType};base64,${base64}`;
          toolMetadata.screenshotId = screenshotId;
          toolMetadata.output = undefined;
          log.info(`Screenshot saved: ${screenshotId} (${filename})`);
        } catch (err) {
          log.warn('Screenshot save failed:', (err as Error).message);
        }
      } else if (!cachedScreenshot) {
        log.warn('Screenshot completed but no cached base64 found (proxy may not have intercepted)');
      }
    }

    if (toolName === 'web_search_images' && toolStatus === 'completed') {
      try {
        const outputData = typeof toolOutput === 'string' ? JSON.parse(toolOutput) : toolOutput;
        if (outputData?.success) {
          toolMetadata.webSearch = {
            query: outputData.query || toolInput?.query || '',
            topic: outputData.topic || toolInput?.topic || 'general',
            images: (outputData.images || []).map((img: any) => ({
              url: img.url || '', description: img.description || '',
            })),
            results: (outputData.results || []).map((r: any) => ({
              title: r.title || '', url: r.url || '', content: r.content || '',
              publishedDate: r.publishedDate || '', domain: r.domain || '', favicon: r.favicon || '',
            })),
          };
        }
      } catch {}
    }

    sendExtensionSse(sessionId, 'message', {
      id: toolMessageId,
      sessionId,
      role: 'assistant',
      content: toolMessageText,
      messageType: 'tool_use',
      requestId,
      isStreaming: toolStatus === 'running' || toolStatus === 'pending',
      isFinal: false,
      metadata: toolMetadata,
      createdAt: new Date().toISOString(),
    });

    if (username) {
      try {
        const persistedToolOutput = toolMetadata.screenshotId ? undefined : toolOutput;
        savePart(username, {
          sessionId,
          messageId,
          id: toolMessageId,
          type: 'tool',
          data: {
            tool: toolName,
            status: toolStatus,
            input: toolInput,
            output: persistedToolOutput,
            title: toolTitle,
            ...(toolMetadata.screenshotId ? { screenshotId: toolMetadata.screenshotId } : {}),
          },
          partOrder: nextPartOrder(),
          timestamp: Date.now(),
        });
      } catch (err) {
        log.warn('Failed to persist tool part:', (err as Error).message);
      }
    }
  }

  else if (updatedPart.type === 'reasoning' && updatedPart.text) {
    log.debug(`Reasoning event: ${updatedPart.text.substring(0, 80)}...`);

    const reasoningId = updatedPart.id || `reasoning-${Date.now()}`;

    sendExtensionSse(sessionId, 'reasoning', {
      id: reasoningId,
      sessionId,
      requestId,
      text: updatedPart.text,
    });

    if (username) {
      try {
        savePart(username, {
          sessionId,
          messageId,
          id: reasoningId,
          type: 'reasoning',
          data: { text: updatedPart.text },
          partOrder: nextPartOrder(),
          timestamp: Date.now(),
        });
      } catch (err) {
        log.warn('Failed to persist reasoning part:', (err as Error).message);
      }
    }
  }
}

function handleMessageUpdated(eventProperties: Record<string, any>, extensionSession: ExtensionSession): void {
  const messageInfo = eventProperties.info;
  if (!messageInfo) return;

  const sessionId = extensionSession.id;
  const requestId = extensionSession.activeRequestId;

  if (messageInfo.role === 'assistant' && messageInfo.time?.completed) {
    const finalContent = extensionSession.streamBuffer;
    log.info(`Message complete: ${finalContent.substring(0, 80)}...`);

    const sdkMessageId = messageInfo.id || '';
    const dbMessageId = resolveDatabaseMessageId(sdkMessageId, extensionSession);

    const targetMessage = extensionSession.messages.find(message => message.id === dbMessageId);
    if (targetMessage && targetMessage.role === 'assistant') {
      targetMessage.isStreaming = false;
      targetMessage.isFinal = true;
      targetMessage.content = finalContent;
    }

    if (finalContent) {
      sendExtensionSse(sessionId, 'message', {
        id: messageInfo.id || `msg-${Date.now()}`,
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

    if (extensionSession.username) {
      try {
        updateMessageFinalText(extensionSession.username, sessionId, dbMessageId, finalContent);
        touchSession(extensionSession.username, sessionId);
      } catch (err) {
        log.warn('Failed to update final text:', (err as Error).message);
      }
    }

    const tokens = messageInfo.tokens as any;
    sendExtensionSse(sessionId, 'usage', {
      sessionId,
      inputTokens: tokens?.input || 0,
      outputTokens: tokens?.output || 0,
      totalCostUsd: messageInfo.cost || 0,
      durationMs: 0,
      numTurns: 1,
    });

    // Analytics: record extension model completion. Mirrors what messageHandlers.ts
    // does for the main app, but tagged with source='extension' so the dashboard
    // can split costs and activity by surface.
    event.record('chat.completed', {
      provider: extensionSession.provider,
      model: extensionSession.model,
      source: 'extension',
      tokens_in: tokens?.input || 0,
      tokens_out: tokens?.output || 0,
      tokens_reasoning: tokens?.reasoning || 0,
      cache_read: tokens?.cache?.read || 0,
      cache_write: tokens?.cache?.write || 0,
      cost_usd: messageInfo.cost || 0,
    }, {
      user_id: extensionSession.userId,
      session_id: sessionId,
      request_id: requestId || undefined,
    });
  }
}

function handleSessionIdle(extensionSession: ExtensionSession): void {
  const sessionId = extensionSession.id;
  const requestId = extensionSession.activeRequestId;

  log.info(`Extension session idle: ${sessionId}`);

  if (requestId) {
    sendExtensionSse(sessionId, 'status', {
      sessionId,
      requestId,
      status: 'completed',
    });
  }

  extensionSession.activeRequestId = null;
  extensionSession.streamBuffer = '';
  releaseBrowserControl('extension', sessionId, requestId || undefined);
}

export const startAgentEventListener = startExtensionEventListener;
