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
import { applyProviderKey } from '../services/session/providerKeys.js';
import { startEventListener } from '../listeners/index.js';
import { armNoProgressWatchdog } from '../listeners/sessionHandlers.js';
import {
  createSession as dbCreateSession,
  addMessages,
  runWithUserDb,
  getSession as getDbSession,
  updateSession,
} from '../services/storage/database.js';
import { getAllProviderKeys } from '../services/storage/apiKeys.js';
import { contextModel, getDynamicDefaults, NO_CHAT_PROVIDER_HELP } from '../config/modelConfig.js';
import { getOpencodeFreeModels } from '../routes/models.js';
import { generateSandboxSystemPrompt } from '../services/session/systemPrompt.js';
import { buildMarkdownMemoryPrompt, ensureMarkdownMemoryFiles } from '../services/memory/markdownMemory.js';
import { buildConversationReplay } from '../services/session/contextReplay.js';
import {
  getFinalText,
  getAllParts,
  getPendingMessageIds,
} from '../utils/messageStateHelpers.js';
import { formatAIResponse, splitMessage } from './responseFormatter.js';
import { isCommand, parseCommand } from './commandParser.js';
import { getUser, bindSession, ensureApprovedUser, invalidateUserCache } from './pairingStore.js';
import { getLocalIdentity } from '../auth/localTokenValidator.js';
import { executeCommand } from './commandHandlers.js';
import { sendCreatedFiles } from './responseHelpers.js';
import { setCleanupSessionQueue, resolveSlug } from './sessionHelpers.js';
import type {
  ChannelAdapter,
  ChannelMessage,
  ChannelType,
  ChannelSessionBinding,
} from '../types/channel.js';
import { sendChannelError } from './errors/channelErrors.js';
import { setAdaptersRef, startTypingLoop, cleanupSession, finalizeStream, STREAM_MESSAGE_MAX_LENGTH } from './channelProgress.js';
import { generateTitle } from '../services/ai/titleGenerator.js';
import { sendSSE } from '../services/sse.js';
import { createLogger } from '../utils/logger.js';

const log = createLogger('CHANNEL');

// Short, stable tag derived from (channelType, rawMessageId) so every log line
// for a single inbound DM correlates. Grep one tag and you see the whole
// pipeline: intake → AI session → reply.
const traceTag = (msg: ChannelMessage): string => {
  const id = String(msg.rawMessageId ?? 'no-id').slice(-10);
  return `[${msg.channelType}:${id}]`;
};

// ── Adapter Registry ──
// Keyed by `${ownerCruxUserId}:${channelType}` so multiple Crux users each
// run their own isolated adapter instance (their own bot / their own phone
// pair). LOCAL_OWNER is the sentinel for the single local user.

export const LOCAL_OWNER = '__local__';

const adapterKey = (ownerCruxUserId: string, channelType: ChannelType): string =>
  `${ownerCruxUserId}:${channelType}`;

const adapters = new Map<string, ChannelAdapter>();
setAdaptersRef(adapters);

const userQueues = new Map<string, Promise<void>>();

const processedMessages = new Map<string, number>();
const DEDUP_TTL = 5 * 60 * 1000;
const DEDUP_CLEANUP_INTERVAL_MS = 5 * 60 * 1000;
const MAX_PROMPT_BUFFER = 5;
const ERROR_MESSAGE_TRUNCATE_LENGTH = 200;

// ── Channel File Size Limits ──
const MAX_IMAGE_SIZE = 10 * 1024 * 1024;
const MAX_VIDEO_SIZE = 30 * 1024 * 1024;
const MAX_AUDIO_SIZE = 10 * 1024 * 1024;
const MAX_FILE_SIZE = 10 * 1024 * 1024;

const sessionsNeedingTitle = new Set<string>();

export const markSessionNeedsTitle = (sessionId: string): void => {
  sessionsNeedingTitle.add(sessionId);
};

// ── Per-Session Prompt Queue ──

interface QueuedPrompt {
  msg: ChannelMessage;
  adapter: ChannelAdapter;
}

const busySessions = new Set<string>();
const promptBuffer = new Map<string, QueuedPrompt[]>();

export const clearSessionBuffer = (sessionId: string): number => {
  const buf = promptBuffer.get(sessionId);
  const count = buf?.length ?? 0;
  promptBuffer.delete(sessionId);
  return count;
};

// sessionHelpers needs this to clean up on /exit — can't import directly due to circular dependency
setCleanupSessionQueue((sessionId: string) => {
  busySessions.delete(sessionId);
  promptBuffer.delete(sessionId);
});

// ── Public API ──

// Inline-button / numbered-menu reply ids encode the command they map to.
// `cmd:<word>` → `/<word>` (sometimes with a space-separated subcommand baked
// in like `cmd:mcp list`); `provider:<id>` → `/provider <id>`; `model:<id>` →
// `/model <id>`. Anything else is unknown and dropped.
const buttonIdToCommandText = (buttonId: string): string | null => {
  const sep = buttonId.indexOf(':');
  if (sep < 0) return null;
  const action = buttonId.slice(0, sep);
  const value = buttonId.slice(sep + 1).trim();
  if (!value) return null;
  if (action === 'cmd') return `/${value}`;
  if (action === 'provider') return `/provider ${value}`;
  if (action === 'model') return `/model ${value}`;
  return null;
};

export const registerAdapter = (adapter: ChannelAdapter): void => {
  adapters.set(adapterKey(adapter.ownerCruxUserId, adapter.channelType), adapter);

  adapter.onMessage = (msg: ChannelMessage) => {
    // Stamp every inbound with the owning Crux user so the rest of the
    // pipeline can route to the right adapter without re-looking-up.
    const stamped: ChannelMessage = msg.ownerCruxUserId
      ? msg
      : { ...msg, ownerCruxUserId: adapter.ownerCruxUserId };
    enqueueMessage(stamped);
  };

  // Convert button presses into synthetic command messages and route them
  // through the same pipeline as text.
  adapter.onButtonPress = (userId: string, buttonId: string) => {
    const text = buttonIdToCommandText(buttonId);
    if (!text) {
      log.warn(`unknown button id from ${adapter.channelType}:${userId}: ${buttonId}`);
      return;
    }
    const synthetic: ChannelMessage = {
      channelType: adapter.channelType,
      channelUserId: userId,
      displayName: '',
      text,
      isCommand: true,
      rawMessageId: `btn-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      timestamp: Date.now(),
      ownerCruxUserId: adapter.ownerCruxUserId,
    };
    enqueueMessage(synthetic);
  };

  log.debug(`Registered adapter: ${adapter.channelType} (owner=${adapter.ownerCruxUserId})`);
};

// Returns the adapter for the given (Crux owner, channel) pair, falling back to
// the LOCAL_OWNER-registered adapter for the same channelType.
export const getAdapter = (
  ownerCruxUserId: string,
  channelType: ChannelType,
): ChannelAdapter | undefined => {
  return (
    adapters.get(adapterKey(ownerCruxUserId, channelType)) ??
    adapters.get(adapterKey(LOCAL_OWNER, channelType))
  );
};

// Exact-key lookup, no LOCAL_OWNER fallback.
export const getOwnedAdapter = (
  ownerCruxUserId: string,
  channelType: ChannelType,
): ChannelAdapter | undefined => adapters.get(adapterKey(ownerCruxUserId, channelType));

export const removeAdapter = (
  ownerCruxUserId: string,
  channelType: ChannelType,
): void => {
  adapters.delete(adapterKey(ownerCruxUserId, channelType));
};

// List every adapter registered for the given Crux user. Used by lifecycle
// teardown (logout, account deletion) so we can shut down all of a user's
// adapters in one sweep.
export const getAdaptersForOwner = (ownerCruxUserId: string): ChannelAdapter[] => {
  const result: ChannelAdapter[] = [];
  for (const adapter of adapters.values()) {
    if (adapter.ownerCruxUserId === ownerCruxUserId) result.push(adapter);
  }
  return result;
};

// Iterate every registered adapter (across all owners). Process-shutdown
// uses this to walk every live socket/client and close it cleanly.
export const allAdapters = (): ChannelAdapter[] => Array.from(adapters.values());

// ── Session Idle Handler ──

export const onSessionIdle = async (sessionState: SessionState): Promise<void> => {
  const sessionId = sessionState.sessionId;

  const binding = globalState.channelSessions.get(sessionId);
  if (!binding) {
    cleanupSession(sessionId);
    return;
  }

  const adapter = getAdapter(binding.ownerCruxUserId, binding.channelType as ChannelType);
  if (!adapter) {
    cleanupSession(sessionId);
    return;
  }

  // onSessionIdle is invoked by the OpenCode event listener — that's a fresh
  // async context with no DB scope. Re-bind to the session's user so that
  // drainPromptBuffer → firePrompt → addMessages/updateSession all hit the
  // right SQLite file.
  if (sessionState.username) {
    return runWithUserDb(sessionState.username, () => onSessionIdleInner(sessionState, sessionId, binding, adapter));
  }
  return onSessionIdleInner(sessionState, sessionId, binding, adapter);
};

const onSessionIdleInner = async (
  sessionState: SessionState,
  sessionId: string,
  binding: ChannelSessionBinding,
  adapter: ChannelAdapter,
): Promise<void> => {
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

    if (!combinedText && allParts.length === 0) return; // finally relays any error and frees the session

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
    // One plain message per failed prompt; '' marks it delivered so a second idle stays quiet.
    if (sessionState.turnError) {
      const text = formatTurnError(sessionState.turnError, sessionState.currentProvider, sessionState.username);
      sessionState.turnError = '';
      await adapter.sendTextMessage(binding.channelUserId, text).catch(() => {});
    }
    busySessions.delete(sessionId);
    drainPromptBuffer(sessionId);
    cleanupSession(sessionId);
  }
};

// Known key prefixes (OpenAI/Anthropic/OpenRouter/Zen sk-, Google, xAI, Groq, Tavily, GitHub/Copilot tokens), redacted anywhere.
const KEY_PREFIXED = /\b(?:sk-|AIza|xai-|gsk_|tvly-|gh[opsu]_)[\w-]{8,}/g;
// Unprefixed keys (e.g. Deepgram's 40 hex): a 24+ char run mixing letters and digits with a 20+ char
// alphanumeric stretch, so dated ids like claude-haiku-4-5-20251001 stay. Not applied to URL paths.
// Each run is matched once and tested in the callback: lookaheads at every \b were quadratic.
const redactKeyLike = (s: string): string => s.replace(/[\w-]{24,}/g, (run) =>
  /\d/.test(run) && /[A-Za-z]/.test(run) && /[A-Za-z0-9]{20}/.test(run) ? '[redacted]' : run);
// `Bearer <token>` / `Basic <credentials>`; a plain word after it ("Basic plan") is kept.
const AUTH_SCHEME = /\b(Bearer|Basic)(\s+)([^\s,;"']+)/gi;
// A URL ends at whitespace or a common delimiter, so `url=https://a/v1,key=...` leaves the key outside it.
const URL_RE = /(https?:\/\/[^\s,)"'<>]+)/;
// Whole param names (or *_key / *-token / *_secret forms), so author=, design= or keyword= stay.
const SECRET_PARAM = /^(?:(?:[\w.-]*[_-])?(?:key|token|secret)|apikey|auth|authorization|sig|signature|password|passwd|pwd|credentials?)$/i;
// A path segment is only a secret on a high bar (32+ chars mixing digits, upper and lower case),
// so the Zen billing link's wrk_ id and ordinary ids/uuids stay.
const isSecretSegment = (seg: string): boolean =>
  seg.length >= 32 && /^[\w-]+$/.test(seg) && /\d/.test(seg) && /[a-z]/.test(seg) && /[A-Z]/.test(seg);
// Paths are kept except userinfo, Telegram's bot<id>:<token> and secret-looking segments; query/fragment
// values are redacted when the param name is secret-like or the value looks like a key.
const redactUrl = (url: string): string => {
  url = url.replace(/^(https?:\/\/)[^/?#@]*@/, '$1[redacted]@');
  const q = url.search(/[?#]/);
  const urlPath = (q < 0 ? url : url.slice(0, q)).replace(/\/bot(\d+):[\w-]+/g, '/bot$1:[redacted]')
    .split('/').map((seg) => (isSecretSegment(seg) ? '[redacted]' : seg)).join('/');
  if (q < 0) return urlPath;
  // Names and values stop at `?` too, so `?a?a?a…` can't make each match scan to the end.
  return urlPath + url.slice(q).replace(/([?&#;])([^?=&#;]*)=([^?&#;]*)/g, (_m, sep: string, name: string, value: string) =>
    `${sep}${name}=${value && SECRET_PARAM.test(name) ? '[redacted]' : redactKeyLike(value)}`);
};
// A saved value is redacted verbatim when it is 12+ chars and not plain words: it has a digit or symbol,
// mixes cases, or is 20+ long. Placeholders such as `lm-studio` or `my-local-endpoint` stay.
const looksLikeSecret = (v: string): boolean =>
  v.length >= 12 && (v.length >= 20 || /[^A-Za-z_. -]/.test(v) || (/[a-z]/.test(v) && /[A-Z]/.test(v)));
// Error text is cut to this before redacting, so a huge provider message can't stall the turn.
const REDACT_MAX_CHARS = 4096;
// The user's saved key values are redacted verbatim: catches keys with no digits or with .+/ characters.
export const redactKeys = (text: string, username?: string | null): string => {
  // The cut may split a key below the patterns' length, so its partial last token goes too.
  if (text.length > REDACT_MAX_CHARS) text = `${text.slice(0, REDACT_MAX_CHARS).replace(/(?<!\S)\S+$/, '')}…`;
  for (const { apiKey } of username ? getAllProviderKeys(username) : []) {
    if (looksLikeSecret(apiKey)) text = text.split(apiKey).join('[redacted]');
  }
  return text.replace(KEY_PREFIXED, '[redacted]')
    .replace(AUTH_SCHEME, (m, scheme: string, space: string, cred: string) => (/^[A-Za-z][a-z]*$/.test(cred) ? m : `${scheme}${space}[redacted]`))
    .split(URL_RE)
    .map((part, i) => (i % 2 ? redactUrl(part) : redactKeyLike(part)))
    .join('');
};

// The provider's own error text: first line only (no stack), trimmed, keys redacted.
export const formatTurnError = (raw: string, provider: string, username?: string | null): string => {
  const text = redactKeys(raw.split('\n')[0].trim(), username).slice(0, ERROR_MESSAGE_TRUNCATE_LENGTH);
  const { userMessage } = classifyPromptError(text, provider);
  return userMessage.includes(text) ? userMessage : `${userMessage}\n${text}`;
};

// ── Internal Pipeline ──

const enqueueMessage = (msg: ChannelMessage): void => {
  const queueKey = `${msg.channelType}:${msg.channelUserId}`;
  const prev = userQueues.get(queueKey) ?? Promise.resolve();
  const next = prev.then(() => handleIncomingMessage(msg)).catch((err) => {
    log.error(`Error processing message from ${queueKey}:`, err);
  });
  userQueues.set(queueKey, next);
};

const handleIncomingMessage = async (msg: ChannelMessage): Promise<void> => {
  const tag = traceTag(msg);
  // Never log message content OR the raw channelUserId here — channelUserId
  // is PII for some channels (a WhatsApp phone number). The trace tag correlates this message's pipeline; the resolved
  // internal cruxUserId is logged once auth passes. Content → length only.
  log.info(`${tag} intake (len=${(msg.text ?? '').length})`);
    // Telegram message_ids are per-chat integers, not globally unique — keying
  // on rawMessageId alone collides across users at scale and silently drops messages.
  const dedupKey = `${msg.channelType}:${msg.channelUserId}:${msg.rawMessageId}`;
  if (processedMessages.has(dedupKey)) {
    log.info(`${tag} dropped - duplicate (already processed)`);
    return;
  }
  processedMessages.set(dedupKey, Date.now());

  // The adapter that received this message stamped its owner on the message.
  // Look it up directly — falls back to LOCAL_OWNER for local-runtime callers.
  const adapter = msg.ownerCruxUserId
    ? getAdapter(msg.ownerCruxUserId, msg.channelType)
    : getAdapter(LOCAL_OWNER, msg.channelType);
  if (!adapter) {
    log.warn(`${tag} dropped - no adapter registered for owner=${msg.ownerCruxUserId ?? 'local'} channel=${msg.channelType}`);
    return;
  }

  // The only gate between a remote sender and the agent (see ChannelAdapter.isAuthorizedSender).
  if (!adapter.isAuthorizedSender(msg.channelUserId)) {
    log.info(`${tag} dropped - sender not authorized`);
    return;
  }

  // Bind a per-message DB context: every DB call in the pipeline (commands,
  // AI prompts, session lookups) needs one.
  const slug = getLocalIdentity().slug;
  // Background jobs (sweeper, catch-up) only walk active users.
  const { markUserActive } = await import('../services/storage/activeUsers.js');
  markUserActive(slug);

  await runWithUserDb(slug, async () => {
    await ensureApprovedUser(msg.channelType, msg.channelUserId, msg.displayName, slug);
    await routeApprovedMessage(msg, adapter);
  });
};

const routeApprovedMessage = async (
  msg: ChannelMessage,
  adapter: ChannelAdapter,
): Promise<void> => {
  const tag = traceTag(msg);
  if (msg.isCommand || isCommand(msg.text)) {
    const cmd = parseCommand(msg.text);
    log.info(`${tag} routing as command="${cmd.command}"`);
    // Without this, a transient throw inside any command handler (DB context
    // race, project registry not ready, MCP auth file IO) bubbles up to the
    // outer enqueueMessage catch and the user sees nothing — the symptom
    // people read as "slash commands sometimes don't work."
    try {
      await executeCommand(cmd, msg, adapter);
      log.info(`${tag} command "${cmd.command}" completed`);
    } catch (err) {
      log.error(`${tag} command "${cmd.command}" failed:`, err);
      await adapter.sendTextMessage(
        msg.channelUserId,
        `Couldn't run /${cmd.command}. Try again, or send /help for available commands.`,
      ).catch((sendErr) => log.warn(`${tag} failed to deliver command-error reply: ${(sendErr as Error)?.message}`));
    }
  } else {
    log.info(`${tag} routing as AI prompt (len=${(msg.text ?? '').length})`);
    if (agentForTests) agentForTests(msg);
    else await sendToAI(msg, adapter);
  }
};

// Tests only: replaces the agent so a smoke test can never spawn a real opencode.
let agentForTests: ((msg: ChannelMessage) => void) | null = null;
export const setAgentForTests = (fn: (msg: ChannelMessage) => void): void => { agentForTests = fn; };

// ── AI Message Pipeline ──

const sendToAI = async (
  msg: ChannelMessage,
  adapter: ChannelAdapter,
): Promise<void> => {
  const tag = traceTag(msg);
  try {
    log.info(`${tag} sendToAI: sending typing indicator`);
    await adapter.sendTypingIndicator(msg.channelUserId).catch((err) => {
      log.warn(`${tag} typing indicator failed: ${(err as Error)?.message}`);
    });

    log.info(`${tag} resolving AI session`);
    const sessionState = await resolveSession(msg);
    if (!sessionState || !sessionState.client || !sessionState.opencodeSession?.id) {
      log.error(`${tag} session resolution failed (state=${!!sessionState} client=${!!sessionState?.client} opencodeId=${sessionState?.opencodeSession?.id ?? 'null'})`);
    sendChannelError(msg.channelType as 'whatsapp' | 'telegram' | 'discord', 'SESSION_FAILED');
      await adapter.sendTextMessage(msg.channelUserId, 'Failed to initialize AI session. Please try again.');
      return;
    }
    log.info(`${tag} session resolved sessionId=${sessionState.sessionId} opencode=${sessionState.opencodeSession.id}`);
    const sessionId = sessionState.sessionId;

    if (busySessions.has(sessionId)) {
      const buf = promptBuffer.get(sessionId) ?? [];
      if (buf.length >= MAX_PROMPT_BUFFER) {
        // Buffer full — merge oldest into second-oldest to prevent unbounded growth
        await adapter.sendTextMessage(msg.channelUserId, `Message queued. (${MAX_PROMPT_BUFFER} messages waiting - older messages will be combined)`).catch(() => {});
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
      log.info(`${tag} session ${sessionId} busy - buffered (${buf.length} in queue)`);
    return;
    }

    busySessions.add(sessionId);
    log.info(`${tag} firing prompt to AI`);
    await firePrompt(sessionState, msg, adapter);
    log.info(`${tag} firePrompt returned (response will arrive via stream/idle handler)`);
  } catch (err) {
    log.error(`${tag} sendToAI error:`, err);
    await adapter.sendTextMessage(msg.channelUserId, 'Something went wrong. Please try again.').catch(() => {});
  }
};

// An explicit /provider or /model choice wins; else a saved chat key; else the
// keyless opencode Free model. Both undefined only when none of those exist.
// An auto-picked default is re-resolved each time, so a newly saved key wins.
export const resolveChannelChat = async (
  s: Pick<SessionState, 'username' | 'currentProvider' | 'currentModel' | 'modelExplicit'>,
  storedKeys: { id: string }[],
): Promise<{ provider: string | undefined; model: string | undefined }> =>
  s.modelExplicit && s.currentProvider && s.currentModel
    ? { provider: s.currentProvider, model: s.currentModel }
    : getDynamicDefaults(() => storedKeys, await getOpencodeFreeModels(s.username));

const firePrompt = async (
  sessionState: SessionState,
  msg: ChannelMessage,
  adapter: ChannelAdapter,
): Promise<void> => {
  const tag = traceTag(msg);
  if (!sessionState.username) {
    log.error(`${tag} firePrompt: sessionState.username is empty - aborting`);
    busySessions.delete(sessionState.sessionId);
    await adapter.sendTextMessage(msg.channelUserId, 'Pair this chat from Crux > Settings > Remote first.');
    return;
  }

  const storedKeys = getAllProviderKeys(sessionState.username);
  log.info(`${tag} firePrompt: ${storedKeys.length} provider key(s) configured for ${sessionState.username}`);
  const { provider, model } = await resolveChannelChat(sessionState, storedKeys);

  if (!provider || !model) {
    log.error(`${tag} firePrompt: no provider/model resolved (storedKeys=${storedKeys.length}, current=${sessionState.currentProvider}/${sessionState.currentModel})`);
    busySessions.delete(sessionState.sessionId);
    await adapter.sendTextMessage(msg.channelUserId, NO_CHAT_PROVIDER_HELP);
    return;
  }
  log.info(`${tag} firePrompt: provider=${provider} model=${model}`);
  // Runs under the busy lock, so the instance reset in applyProviderKey can't abort a reply.
  const providerKey = storedKeys.find((k) => k.id === provider);
  if (providerKey) await applyProviderKey(sessionState, provider, providerKey.apiKey);

  sessionState.currentProvider = provider;
  sessionState.currentModel = model;
  ensureMarkdownMemoryFiles(sessionState.username);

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

    const isImage = mimetype.startsWith('image/');
    const isVideo = mimetype.startsWith('video/');
    const isAudio = mimetype.startsWith('audio/');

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
  log.info(`${tag} → opencode prompt() session=${sessionState.sessionId} parts=${promptParts.length}`);
  const markdownMemoryPrompt = buildMarkdownMemoryPrompt(sessionState.username);
  if (
    markdownMemoryPrompt &&
    sessionState.client &&
    sessionState.opencodeSession?.id &&
    sessionState.lastMarkdownMemoryPrompt !== markdownMemoryPrompt
  ) {
    await sessionState.client.session.prompt({
      path: { id: sessionState.opencodeSession.id },
      body: { noReply: true, model: contextModel(sessionState.currentProvider, sessionState.currentModel), parts: [{ type: 'text', text: markdownMemoryPrompt }] },
    });
    sessionState.lastMarkdownMemoryPrompt = markdownMemoryPrompt;
  }
  // Arm before send so a silently-retrying provider SDK can't leave the
  // channel session hanging forever — first session event clears it.
  armNoProgressWatchdog(sessionState);
    try {
    await sessionState.client!.session.prompt({
      path: { id: sessionState.opencodeSession!.id },
      body: {
        parts: promptParts,
        model: { providerID: provider, modelID: model },
        agent: 'build',
      },
    });
    log.info(`${tag} ← opencode prompt() completed for session=${sessionState.sessionId}`);
  } catch (err: any) {
    log.error(`${tag} opencode prompt() threw:`, err);
    sessionState.turnError = ''; // reported here; the idle path must not repeat it
    const { userMessage, errorCode } = classifyPromptError(redactKeys(err?.message || '', sessionState.username), provider!);
    if (errorCode) {
      sendChannelError(msg.channelType as 'whatsapp' | 'telegram' | 'discord', errorCode);
    }

    cleanupSession(sessionState.sessionId);
    adapter.sendTextMessage(msg.channelUserId, userMessage).catch(() => {});

    // onSessionIdle handles the normal cleanup path — this is the error fallback
    busySessions.delete(sessionState.sessionId);
    drainPromptBuffer(sessionState.sessionId);
  }
};

const classifyPromptError = (errMsg: string, provider: string): { userMessage: string; errorCode: 'RATE_LIMITED' | 'SESSION_FAILED' | null } => {
  if (/401|Unauthorized|invalid.*key|authentication/i.test(errMsg)) {
    return { userMessage: `Your API key for ${provider} is invalid or expired. Please update it in the web interface.`, errorCode: null };
  }
  // Quota / spending-cap exhaustion: won't recover by waiting. Match before
  // generic rate-limit so a 429 carrying "quota exceeded" doesn't get the
  // wrong copy.
  if (/quota.*(exceed|exhaust)|insufficient.*(quota|credit|balance)|out of (credit|balance)|monthly limit|spending.?(limit|cap)|hard limit|usage limit/i.test(errMsg)) {
    return { userMessage: `Your ${provider} API limit is reached. Raise your provider spending cap or wait until the period resets - retrying now won't help.`, errorCode: 'RATE_LIMITED' };
  }
  if (/429|rate.?limit|too many/i.test(errMsg)) {
    return { userMessage: 'AI provider rate limit hit. Please wait a moment and try again.', errorCode: 'RATE_LIMITED' };
  }
  if (/ECONNREFUSED|ENOTFOUND|network|timeout|fetch failed/i.test(errMsg)) {
    return { userMessage: 'AI service temporarily unavailable. Please try again.', errorCode: null };
  }
  return { userMessage: `AI error: ${errMsg.substring(0, ERROR_MESSAGE_TRUNCATE_LENGTH)}`, errorCode: 'SESSION_FAILED' };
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

  // Must use global state directly — pairing store could return a different session if the user switched channels mid-drain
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

// ── Session Resolution ──

const resolveSession = async (msg: ChannelMessage): Promise<SessionState | null> => {
  const tag = traceTag(msg);
  const user = await getUser(msg.channelType, msg.channelUserId);
  log.info(`${tag} resolveSession: user.cruxUserId=${user?.cruxUserId ?? 'null'} boundSessionId=${user?.cruxSessionId ?? 'null'}`);
  if (user?.cruxSessionId) {
    const existing = smGetSession(user.cruxSessionId);
    if (existing?.client && existing.opencodeSession?.id && existing.serverProcess) {
      log.info(`${tag} reusing live session ${user.cruxSessionId} (opencode=${existing.opencodeSession.id})`);
    // Backfill username if missing (sessions created before slug system)
      if (!existing.username && user.cruxUserId) {
        const slug = await resolveSlug(user.cruxUserId);
        if (slug) existing.username = slug;
      }
      return existing;
    }
    log.warn(`${tag} bound session ${user.cruxSessionId} is dead - recreating (existing=${!!existing} client=${!!existing?.client} opencodeId=${existing?.opencodeSession?.id ?? 'null'} proc=${!!existing?.serverProcess})`);
    globalState.channelSessions.delete(user.cruxSessionId);
  }

  if (!canCreateNewSession()) {
    log.warn(`Channel session creation refused: MAX_CONCURRENT_SESSIONS reached. msg=${msg.channelType}:${msg.channelUserId}`);
    return null;
  }

  const sessionId = `channel-${crypto.randomUUID()}`;

  try {
    // Resolve the Crux user's slug (username) — API keys are stored by slug
    const userSlug = await resolveSlug(user?.cruxUserId ?? null);
    const resolvedUsername = userSlug;
    if (!resolvedUsername) {
      log.warn(`Channel session creation refused: no Crux user linked. channelUser=${msg.channelType}:${msg.channelUserId}`);
      return null;
    }

    const storedKeys = getAllProviderKeys(resolvedUsername);
    const { provider, model } = getDynamicDefaults(() => storedKeys, await getOpencodeFreeModels(resolvedUsername));

    // Log the auth posture before we hand off to opencode — when smCreateSession
    // throws downstream, this line is the breadcrumb that tells you whether
    // it's a "no API keys" problem vs an opencode-spawn problem.
    log.info(`Channel session ${sessionId}: storedProviders=${storedKeys.length}, hasGeminiEnv=${!!process.env.GEMINI_API_KEY}, provider=${provider ?? '<none>'}, model=${model ?? '<none>'}`);

    log.info(`${tag} smCreateSession start (id=${sessionId} provider=${provider} model=${model})`);
    const sessionState = await smCreateSession({
      sessionId,
      userId: user?.cruxUserId || '',
      username: resolvedUsername,
      sandboxMode: true,
      provider,
      model,
    });
    log.info(`${tag} smCreateSession done (client=${!!sessionState?.client} opencodeId=${sessionState?.opencodeSession?.id ?? 'null'})`);
    // debug-level: fires per inbound channel message + channelUserId may be PII (phone number)
    log.debug(`Created session ${sessionId} for ${msg.channelType}:${msg.channelUserId}`);
    sessionsNeedingTitle.add(sessionId);

    // DB context is already bound by handleIncomingMessage's runWithUserDb wrapper.
    await dbCreateSession(
      sessionId, 'sandbox', null, sessionState.sandboxPath, resolvedUsername, msg.channelType,
    );

    if (sessionState.client && sessionState.opencodeSession && provider && model) {
      sessionState.currentProvider = provider;
      sessionState.currentModel = model;
      const sysPrompt = generateSandboxSystemPrompt(sessionState.sandboxPath, model, provider, true);
      await sessionState.client.session.prompt({
        path: { id: sessionState.opencodeSession.id },
        body: { noReply: true, model: contextModel(provider, model), parts: [{ type: 'text', text: sysPrompt }] },
      });

      // Inject conversation history if resuming an existing session (matches web chat behavior)
      const existingDbSession = await getDbSession(sessionId);
      if (existingDbSession && existingDbSession.messages.length > 0) {
        const conversationContext = buildConversationReplay(existingDbSession.messages);
        await sessionState.client.session.prompt({
          path: { id: sessionState.opencodeSession.id },
          body: { noReply: true, model: contextModel(provider, model), parts: [{ type: 'text', text: conversationContext }] },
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
      ownerCruxUserId: msg.ownerCruxUserId ?? LOCAL_OWNER,
    };
    globalState.channelSessions.set(sessionId, binding);

    // Start event listener AFTER binding is set (so channelOnSessionIdle can find the binding)
    // and AFTER system prompt has settled (avoids catching noReply idle events)
    startEventListener(sessionState);

    return sessionState;
  } catch (err) {
    const error = err as Error;
    log.error(`${tag} channel session create failed: name=${error?.name}, message=${error?.message}, stack=${(error?.stack || '').split('\n').slice(0, 4).join(' | ')}`);
    return null;
  }
};

// ── Helpers ──

const cleanupDedup = (): void => {
  const now = Date.now();
  for (const [id, ts] of processedMessages) {
    if (now - ts > DEDUP_TTL) processedMessages.delete(id);
  }
};

setInterval(() => {
  cleanupDedup();
  for (const [key, promise] of userQueues) {
    Promise.race([promise, Promise.resolve('pending')]).then(result => {
      if (result !== 'pending') userQueues.delete(key);
    });
  }
}, DEDUP_CLEANUP_INTERVAL_MS);
