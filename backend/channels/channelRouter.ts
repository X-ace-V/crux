// channels/channelRouter.ts
// Core pipeline: adapter registry, message queue, session resolution, AI prompting, response delivery

import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import type { SessionState } from '../state.js';
import { globalState } from '../state.js';
import {
  createSession as smCreateSession,
  getSession as smGetSession,
  canCreateNewSession,
} from '../services/session/sessionManager.js';
import { startEventListener } from '../listeners/index.js';
import { authenticate } from '../services/session/opencode.js';
import {
  createSession as dbCreateSession,
  addMessages,
  initDatabase,
  getSession as getDbSession,
  updateSession,
} from '../services/storage/database.js';
import { getAllProviderKeys } from '../services/storage/apiKeys.js';
import { getDynamicDefaults } from '../config/modelConfig.js';
import { generateSandboxSystemPrompt } from '../services/session/systemPrompt.js';
import { buildConversationReplay } from '../services/session/contextReplay.js';
import {
  getFinalText,
  getAllParts,
  getPendingMessageIds,
} from '../utils/messageStateHelpers.js';
import { formatAIResponse, splitMessage } from './responseFormatter.js';
import { isCommand, parseCommand } from './commandParser.js';
import { getUser, bindSession, ensureApprovedUser, invalidateUserCache, seedUserCache } from './pairingStore.js';
import { getLinkedTelegramUser, getLinkedDiscordUser } from '../services/storage/database.js';
import { executeCommand, handleButtonPress } from './commandHandlers.js';
import { sendCreatedFiles } from './responseHelpers.js';
import { setCleanupSessionQueue, resolveSlug } from './sessionHelpers.js';
import type {
  ChannelAdapter,
  ChannelMessage,
  ChannelType,
  ChannelSessionBinding,
} from './types.js';
import { sendChannelError } from './errors/channelErrors.js';
import { setAdaptersRef, startTypingLoop, cleanupSession, finalizeStream, STREAM_MESSAGE_MAX_LENGTH } from './channelProgress.js';
import { generateTitle } from '../services/ai/titleGenerator.js';
import { sendSSE } from '../services/sse.js';
import { createLogger } from '../utils/logger.js';

const log = createLogger('CHANNEL');

// ---------------------------------------------------------------------------
// Adapter registry
// ---------------------------------------------------------------------------

const adapters = new Map<ChannelType, ChannelAdapter>();
setAdaptersRef(adapters);

const userQueues = new Map<string, Promise<void>>();

const processedMessages = new Map<string, number>();
const DEDUP_TTL = 5 * 60 * 1000;

// Sessions that need a title generated on first user message (no DB query needed)
const sessionsNeedingTitle = new Set<string>();

/** Mark a session to get an AI-generated title on its first user message */
export const markSessionNeedsTitle = (sessionId: string): void => {
  sessionsNeedingTitle.add(sessionId);
};

// ---------------------------------------------------------------------------
// Per-session prompt queue
// ---------------------------------------------------------------------------

interface QueuedPrompt {
  msg: ChannelMessage;
  adapter: ChannelAdapter;
}

const busySessions = new Set<string>();
const promptBuffer = new Map<string, QueuedPrompt[]>();

/** Clear prompt buffer for a session (used by /cancel command) */
export const clearSessionBuffer = (sessionId: string): number => {
  const buf = promptBuffer.get(sessionId);
  const count = buf?.length ?? 0;
  promptBuffer.delete(sessionId);
  return count;
};

// Expose queue cleanup for sessionHelpers (avoids circular dependency)
setCleanupSessionQueue((sessionId: string) => {
  busySessions.delete(sessionId);
  promptBuffer.delete(sessionId);
});

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

export const registerAdapter = (adapter: ChannelAdapter): void => {
  adapters.set(adapter.channelType, adapter);

  adapter.onMessage = (msg: ChannelMessage) => {
    enqueueMessage(msg);
  };

  adapter.onButtonPress = (userId: string, buttonId: string) => {
    handleButtonPress(adapter, userId, buttonId).catch(err => {
      log.error('Button press error:', err);
    });
  };

  log.info(`Registered adapter: ${adapter.channelType}`);
};

export const getAdapter = (channelType: ChannelType): ChannelAdapter | undefined => {
  return adapters.get(channelType);
};

export const removeAdapter = (channelType: ChannelType): void => {
  adapters.delete(channelType);
};

// ---------------------------------------------------------------------------
// Session idle handler (called from sessionHandlers.ts)
// ---------------------------------------------------------------------------

export const onSessionIdle = async (sessionState: SessionState): Promise<void> => {
  const sessionId = sessionState.sessionId;

  const binding = globalState.channelSessions.get(sessionId);
  if (!binding) {
    cleanupSession(sessionId);
    return;
  }

  const adapter = adapters.get(binding.channelType as ChannelType);
  if (!adapter) {
    cleanupSession(sessionId);
    return;
  }

  try {
    const pendingIds = getPendingMessageIds(sessionState);
    let combinedText = '';
    let allParts: any[] = [];

    for (const msgId of pendingIds) {
      const text = getFinalText(msgId, sessionState);
      const parts = getAllParts(msgId, sessionState);
      if (text) combinedText += (combinedText ? '\n\n' : '') + text;
      allParts = allParts.concat(parts);
    }

    if (!combinedText && allParts.length === 0) {
      busySessions.delete(sessionId);
      drainPromptBuffer(sessionId);
      cleanupSession(sessionId);
      return;
    }

    const formatted = formatAIResponse(combinedText, allParts);

    const chunks = splitMessage(formatted, STREAM_MESSAGE_MAX_LENGTH);
    const [streamChunk, ...remainingChunks] = chunks;
    const finalizedStream = streamChunk
      ? await finalizeStream(sessionId, streamChunk)
      : false;

    if (!finalizedStream) {
      // No streaming happened (e.g. WhatsApp) — send normally
      const fullChunks = splitMessage(formatted);
      for (const chunk of fullChunks) {
        await adapter.sendTextMessage(binding.channelUserId, chunk);
      }
    } else {
      for (const chunk of remainingChunks) {
        await adapter.sendTextMessage(binding.channelUserId, chunk);
      }
    }

    await sendCreatedFiles(sessionState, allParts, combinedText, binding, adapter);

    log.debug(`Delivered response to ${binding.channelType}:${binding.channelUserId}`);
  } catch (err) {
    log.error(`Failed to deliver response to ${binding.channelUserId}:`, err);
  } finally {
    busySessions.delete(sessionId);
    drainPromptBuffer(sessionId);
    cleanupSession(sessionId);
  }
};

// ---------------------------------------------------------------------------
// Internal pipeline
// ---------------------------------------------------------------------------

const enqueueMessage = (msg: ChannelMessage): void => {
  const queueKey = `${msg.channelType}:${msg.channelUserId}`;
  const prev = userQueues.get(queueKey) ?? Promise.resolve();
  const next = prev.then(() => handleIncomingMessage(msg)).catch((err) => {
    log.error(`Error processing message from ${queueKey}:`, err);
  });
  userQueues.set(queueKey, next);
};

// ── Channel auth strategies ──

type AuthStrategy = (msg: ChannelMessage) => Promise<boolean>;

const CHANNEL_AUTH: Record<ChannelType, AuthStrategy> = {
  telegram: async (msg) => {
    const linked = await getLinkedTelegramUser(msg.channelUserId);
    if (!linked) {
      log.debug(`Telegram user ${msg.channelUserId} not linked — dropping message`);
      return false;
    }
    // Fire-and-forget — don't block the message pipeline for a lastMessageAt update
    ensureApprovedUser('telegram', msg.channelUserId, msg.displayName, linked.userId).catch(() => {});
    return true;
  },
  whatsapp: async (msg) => {
    const user = await getUser('whatsapp', msg.channelUserId);

    if (user?.cruxUserId) {
      ensureApprovedUser('whatsapp', msg.channelUserId, msg.displayName, user.cruxUserId).catch(() => {});
      return true;
    }

    // Auto-link: if no channelLink exists but the WhatsApp adapter has a pending Crux user
    // (set during /api/channels/whatsapp/connect by the authenticated web user)
    const wa = adapters.get('whatsapp');
    const pendingCruxUserId = (wa as any)?.pendingCruxUserId as string | undefined;
    if (pendingCruxUserId) {
      log.info(`Auto-linking WhatsApp ${msg.channelUserId} to Crux user ${pendingCruxUserId}`);
      // Fire-and-forget the DB write
      ensureApprovedUser('whatsapp', msg.channelUserId, msg.displayName, pendingCruxUserId).catch(() => {});
      delete (wa as any).pendingCruxUserId;
      // Seed cache directly so resolveSession finds it without a DB round-trip
      const now = Date.now();
      seedUserCache({
        channelType: 'whatsapp',
        channelUserId: msg.channelUserId,
        displayName: msg.displayName,
        status: 'approved',
        cruxSessionId: null,
        cruxUserId: pendingCruxUserId,
        createdAt: now,
        lastMessageAt: now,
      });
      return true;
    }

    log.debug(`WhatsApp user ${msg.channelUserId} not linked — dropping message`);
    return false;
  },
  discord: async (msg) => {
    const linked = await getLinkedDiscordUser(msg.channelUserId);
    if (!linked) {
      log.debug(`Discord user ${msg.channelUserId} not linked — dropping message`);
      return false;
    }
    ensureApprovedUser('discord', msg.channelUserId, msg.displayName, linked.cruxUserId).catch(() => {});
    return true;
  },
};

const handleIncomingMessage = async (msg: ChannelMessage): Promise<void> => {
  if (processedMessages.has(msg.rawMessageId)) return;
  processedMessages.set(msg.rawMessageId, Date.now());

  const adapter = adapters.get(msg.channelType);
  if (!adapter) return;

  const authStrategy = CHANNEL_AUTH[msg.channelType];
  const approved = await authStrategy(msg);
  if (!approved) return;

  await routeApprovedMessage(msg, adapter);
};

const routeApprovedMessage = async (
  msg: ChannelMessage,
  adapter: ChannelAdapter,
): Promise<void> => {
  if (msg.isCommand || isCommand(msg.text)) {
    const cmd = parseCommand(msg.text);
    await executeCommand(cmd, msg, adapter);
  } else {
    await sendToAI(msg, adapter);
  }
};

// ---------------------------------------------------------------------------
// AI message pipeline
// ---------------------------------------------------------------------------

const sendToAI = async (
  msg: ChannelMessage,
  adapter: ChannelAdapter,
): Promise<void> => {
  try {
    await adapter.sendTypingIndicator(msg.channelUserId).catch(() => {});

    const sessionState = await resolveSession(msg);
    if (!sessionState || !sessionState.client || !sessionState.opencodeSession?.id) {
      sendChannelError(msg.channelType as 'whatsapp' | 'telegram' | 'discord', 'SESSION_FAILED');
      await adapter.sendTextMessage(msg.channelUserId, 'Failed to initialize AI session. Please try again.');
      return;
    }

    const sessionId = sessionState.sessionId;

    if (busySessions.has(sessionId)) {
      const buf = promptBuffer.get(sessionId) ?? [];
      const MAX_BUFFER = 5;
      if (buf.length >= MAX_BUFFER) {
        // Coalesce: drop oldest, keep latest messages
        await adapter.sendTextMessage(msg.channelUserId, `Message queued. (${MAX_BUFFER} messages waiting — older messages will be combined)`).catch(() => {});
        // Merge the oldest messages into one combined prompt
        const oldest = buf.shift()!;
        if (buf.length > 0) {
          buf[0].msg = {
            ...buf[0].msg,
            text: `${oldest.msg.text}\n\n${buf[0].msg.text}`,
          };
        }
      }
      buf.push({ msg, adapter });
      promptBuffer.set(sessionId, buf);
      log.debug(`Session ${sessionId} busy — buffered message (${buf.length} in queue)`);
      return;
    }

    busySessions.add(sessionId);

    await firePrompt(sessionState, msg, adapter);
  } catch (err) {
    log.error('sendToAI error:', err);
    await adapter.sendTextMessage(msg.channelUserId, 'Something went wrong. Please try again.').catch(() => {});
  }
};

const firePrompt = async (
  sessionState: SessionState,
  msg: ChannelMessage,
  adapter: ChannelAdapter,
): Promise<void> => {
  if (!sessionState.username) {
    busySessions.delete(sessionState.sessionId);
    await adapter.sendTextMessage(msg.channelUserId, 'Account not linked. Please link your account from the Crux web interface.');
    return;
  }

  const storedKeys = getAllProviderKeys(sessionState.username);

  // Use the user's switched model/provider if set, otherwise fall back to defaults
  let provider: string | undefined = sessionState.currentProvider;
  let model: string | undefined = sessionState.currentModel;
  if (!provider || !model) {
    const defaults = getDynamicDefaults(() => storedKeys);
    provider = defaults.provider;
    model = defaults.model;
  }

  if (!provider || !model) {
    busySessions.delete(sessionState.sessionId);
    await adapter.sendTextMessage(msg.channelUserId, 'No AI provider configured. Please set up an API key in the web interface.');
    return;
  }

  // Skip redundant auth — session is already authenticated during creation (smCreateSession)
  // Only re-auth if the provider changed since session creation
  if (sessionState.currentProvider !== provider) {
    const providerKey = storedKeys.find((k) => k.id === provider);
    if (providerKey) {
      await authenticate(sessionState, provider, providerKey.apiKey).catch((err) => {
        log.error(`Auth failed for ${provider}:`, err);
      });
    }
  }

  sessionState.currentProvider = provider;
  sessionState.currentModel = model;

  const userMessageId = `user-${Date.now()}`;
  const assistantMessageId = `assistant-${Date.now()}`;
  await addMessages(sessionState.sessionId, [
    {
      id: userMessageId,
      role: 'user',
      content: msg.text,
    },
    {
      id: assistantMessageId,
      role: 'assistant',
      finalText: '',
      parts: [],
    },
  ]);

  // Generate title on first message (fire-and-forget, no blocking)
  if (sessionsNeedingTitle.has(sessionState.sessionId)) {
    sessionsNeedingTitle.delete(sessionState.sessionId);
    generateTitle(msg.text, sessionState.username || undefined, sessionState.currentProvider).then(async (title) => {
      await updateSession(sessionState.sessionId, { title });
      sendSSE('session_updated', { sessionId: sessionState.sessionId, title });
    }).catch(() => {});
  }

  const promptParts: any[] = [];

  if (msg.fileAttachment) {
    const { buffer, mimetype, filename } = msg.fileAttachment;
    const sessionPath = sessionState.sandboxPath || sessionState.folderPath;

    // File size limits per media type
    const isImage = mimetype.startsWith('image/');
    const isVideo = mimetype.startsWith('video/');
    const isAudio = mimetype.startsWith('audio/');
    const MAX_IMAGE_SIZE = 10 * 1024 * 1024;  // 10MB
    const MAX_VIDEO_SIZE = 30 * 1024 * 1024;  // 30MB
    const MAX_AUDIO_SIZE = 10 * 1024 * 1024;  // 10MB
    const MAX_FILE_SIZE  = 10 * 1024 * 1024;  // 10MB (documents, etc.)

    const sizeMB = (buffer.length / 1024 / 1024).toFixed(1);
    let sizeLimit = MAX_FILE_SIZE;
    let limitLabel = '10MB';
    let mediaLabel = 'File';

    if (isImage) { sizeLimit = MAX_IMAGE_SIZE; limitLabel = '10MB'; mediaLabel = 'Image'; }
    else if (isVideo) { sizeLimit = MAX_VIDEO_SIZE; limitLabel = '30MB'; mediaLabel = 'Video'; }
    else if (isAudio) { sizeLimit = MAX_AUDIO_SIZE; limitLabel = '10MB'; mediaLabel = 'Audio/Voice'; }

    if (buffer.length > sizeLimit) {
      await adapter.sendTextMessage(msg.channelUserId, `${mediaLabel} too large (${sizeMB}MB). Maximum: ${limitLabel}.`);
      sendChannelError(msg.channelType as any, 'MEDIA_TOO_LARGE', `${mediaLabel} ${sizeMB}MB exceeds ${limitLabel} limit`);
      busySessions.delete(sessionState.sessionId);
      return;
    }

    if (sessionPath) {
      const fileDest = path.join(sessionPath, filename);
      fs.writeFileSync(fileDest, buffer);
      log.debug(`Saved attachment to ${fileDest}`);
    }

    if (mimetype.startsWith('image/')) {
      const base64 = buffer.toString('base64');
      promptParts.push({ type: 'file', url: `data:${mimetype};base64,${base64}`, mime: mimetype });
      promptParts.push({ type: 'text', text: msg.text || `I've sent an image (${filename}). Please analyze it.` });
    } else if ((isVideo || isAudio) && sessionPath) {
      const fileDest = path.join(sessionPath, filename);
      const mediaType = isVideo ? 'video' : 'audio';
      promptParts.push({ type: 'text', text: `The user has uploaded a ${mediaType} file: ${filename} (${mimetype})\nFile path: ${fileDest}\nUse the analyze_media tool with this file path to analyze the ${mediaType}.${msg.text ? '\n\nUser message: ' + msg.text : ''}` });
    } else {
      const textContent = `I've uploaded a file: ${filename} (${mimetype})`;
      if (sessionPath) {
        promptParts.push({ type: 'text', text: `${textContent}\nFile saved at: ${path.join(sessionPath, filename)}${msg.text ? '\n\n' + msg.text : ''}` });
      } else {
        promptParts.push({ type: 'text', text: `${textContent}${msg.text ? '\n\n' + msg.text : ''}` });
      }
    }
  } else {
    promptParts.push({ type: 'text', text: msg.text });
  }

  startTypingLoop(sessionState.sessionId);

  // Await the prompt — don't fire-and-forget. This ensures busySessions is
  // cleaned up correctly and drainPromptBuffer only runs after completion.
  try {
    await sessionState.client!.session.prompt({
      path: { id: sessionState.opencodeSession!.id },
      body: {
        parts: promptParts,
        model: { providerID: provider, modelID: model },
        agent: 'build',
      },
    });
    log.debug(`Prompt completed for ${msg.channelType}:${msg.channelUserId} -> session ${sessionState.sessionId}`);
  } catch (err: any) {
    log.error(`Prompt error for ${msg.channelUserId}:`, err);
    const errMsg = err?.message || '';

    let userMessage: string;
    if (/401|Unauthorized|invalid.*key|authentication/i.test(errMsg)) {
      userMessage = `Your API key for ${provider} is invalid or expired. Please update it in the web interface.`;
    } else if (/429|rate.?limit|quota|too many/i.test(errMsg)) {
      userMessage = 'AI provider rate limit hit. Please wait a moment and try again.';
      sendChannelError(msg.channelType as 'whatsapp' | 'telegram' | 'discord', 'RATE_LIMITED');
    } else if (/ECONNREFUSED|ENOTFOUND|network|timeout|fetch failed/i.test(errMsg)) {
      userMessage = 'AI service temporarily unavailable. Please try again.';
    } else {
      userMessage = `AI error: ${errMsg.substring(0, 200)}`;
      sendChannelError(msg.channelType as 'whatsapp' | 'telegram' | 'discord', 'SESSION_FAILED');
    }

    cleanupSession(sessionState.sessionId);
    adapter.sendTextMessage(msg.channelUserId, userMessage).catch(() => {});

    // busySessions cleanup and drain happen in the finally of sendToAI's caller
    // NOT here — onSessionIdle handles the normal path
    busySessions.delete(sessionState.sessionId);
    drainPromptBuffer(sessionState.sessionId);
  }
};

const drainPromptBuffer = async (sessionId: string): Promise<void> => {
  const buf = promptBuffer.get(sessionId);
  if (!buf || buf.length === 0) {
    promptBuffer.delete(sessionId);
    return;
  }

  const next = buf.shift()!;
  if (buf.length === 0) promptBuffer.delete(sessionId);

  log.debug(`Draining prompt buffer for ${sessionId} (${buf.length} remaining)`);

  // Use session directly from global state — don't re-fetch through pairing store
  // which could return a different session if the user switched channels mid-drain
  const sessionState = smGetSession(sessionId);

  if (sessionState?.client && sessionState.opencodeSession?.id && sessionState.serverProcess) {
    busySessions.add(sessionId);
    next.adapter.sendTypingIndicator(next.msg.channelUserId).catch(() => {});
    await firePrompt(sessionState, next.msg, next.adapter).catch((err) => {
      log.error('Drain firePrompt error:', err);
      busySessions.delete(sessionId);
    });
  } else {
    log.warn(`Session ${sessionId} no longer alive, discarding ${buf.length + 1} buffered messages`);
    promptBuffer.delete(sessionId);
  }
};

// ---------------------------------------------------------------------------
// Session resolution
// ---------------------------------------------------------------------------

const resolveSession = async (msg: ChannelMessage): Promise<SessionState | null> => {
  const user = await getUser(msg.channelType, msg.channelUserId);

  if (user?.cruxSessionId) {
    const existing = smGetSession(user.cruxSessionId);
    if (existing?.client && existing.opencodeSession?.id && existing.serverProcess) {
      // Backfill username if missing (sessions created before slug system)
      if (!existing.username && user.cruxUserId) {
        const slug = await resolveSlug(user.cruxUserId);
        if (slug) existing.username = slug;
      }
      return existing;
    }
    globalState.channelSessions.delete(user.cruxSessionId);
  }

  if (!canCreateNewSession()) {
    log.warn('Max concurrent sessions reached — cannot create channel session');
    return null;
  }

  const sessionId = `channel-${crypto.randomUUID()}`;

  try {
    // Resolve the Crux user's slug (username) — API keys are stored by slug
    const userSlug = await resolveSlug(user?.cruxUserId ?? null);
    const resolvedUsername = userSlug;
    if (!resolvedUsername) {
      log.warn(`Channel user ${msg.channelUserId} has no linked Crux account — cannot create session`);
      return null;
    }

    const storedKeys = getAllProviderKeys(resolvedUsername);
    const { provider, model } = getDynamicDefaults(() => storedKeys);

    const sessionState = await smCreateSession({
      sessionId,
      userId: user?.cruxUserId || '',
      username: resolvedUsername,
      sandboxMode: true,
      provider,
      model,
    });

    log.info(`Created session ${sessionId} for ${msg.channelType}:${msg.channelUserId}`);
    sessionsNeedingTitle.add(sessionId);

    await initDatabase(resolvedUsername);
    await dbCreateSession(sessionId, 'sandbox', null, sessionState.sandboxPath, resolvedUsername);

    if (sessionState.client && sessionState.opencodeSession && provider && model) {
      sessionState.currentProvider = provider;
      sessionState.currentModel = model;
      const sysPrompt = generateSandboxSystemPrompt(model, provider);
      await sessionState.client.session.prompt({
        path: { id: sessionState.opencodeSession.id },
        body: { noReply: true, parts: [{ type: 'text', text: sysPrompt }] },
      });

      // Inject conversation history if resuming an existing session (matches web chat behavior)
      const existingDbSession = await getDbSession(sessionId);
      if (existingDbSession && existingDbSession.messages.length > 0) {
        const conversationContext = buildConversationReplay(existingDbSession.messages);
        await sessionState.client.session.prompt({
          path: { id: sessionState.opencodeSession.id },
          body: { noReply: true, parts: [{ type: 'text', text: conversationContext }] },
        });
      }

      // Link OpenCode session ID to DB (matches web chat behavior)
      updateSession(sessionId, {
        opencodeSessionId: sessionState.opencodeSession.id,
        opencodeProjectId: (sessionState.opencodeSession as any).projectID || null,
      }).catch(() => {});
    }

    await bindSession(msg.channelType, msg.channelUserId, sessionId);

    const binding: ChannelSessionBinding = {
      channelType: msg.channelType,
      channelUserId: msg.channelUserId,
      adapterKey: msg.channelType,
    };
    globalState.channelSessions.set(sessionId, binding);

    // Start event listener AFTER binding is set (so channelOnSessionIdle can find the binding)
    // and AFTER system prompt has settled (avoids catching noReply idle events)
    startEventListener(sessionState);

    return sessionState;
  } catch (err) {
    log.error(`Failed to create session for ${msg.channelUserId}:`, err);
    return null;
  }
};

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const cleanupDedup = (): void => {
  const now = Date.now();
  for (const [id, ts] of processedMessages) {
    if (now - ts > DEDUP_TTL) processedMessages.delete(id);
  }
};

// Periodic cleanup — runs every 5 minutes regardless of message activity
setInterval(() => {
  cleanupDedup();
  // Clean up resolved userQueues entries
  for (const [key, promise] of userQueues) {
    // If the promise is settled, remove the entry
    Promise.race([promise, Promise.resolve('pending')]).then(result => {
      if (result !== 'pending') userQueues.delete(key);
    });
  }
}, 5 * 60 * 1000);
