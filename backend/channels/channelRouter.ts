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
import { armNoProgressWatchdog } from '../listeners/sessionHandlers.js';
import { authenticate } from '../services/session/opencode.js';
import {
  createSession as dbCreateSession,
  addMessages,
  runWithUserDb,
  getSession as getDbSession,
  updateSession,
} from '../services/storage/database.js';
import { getProviderKeysForChannel } from '../services/storage/apiKeys.js';
import { getDynamicDefaults, NO_CHAT_PROVIDER_HELP } from '../config/modelConfig.js';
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
import { getUser, bindSession, ensureApprovedUser, invalidateUserCache, seedUserCache } from './pairingStore.js';
import { consumePendingClaim } from './whatsapp/pendingClaim.js';
import { getLinkedTelegramUser, getLinkedDiscordUser } from '../services/storage/channelLinks.js';
import { executeCommand } from './commandHandlers.js';
import { sendCreatedFiles } from './responseHelpers.js';
import { setCleanupSessionQueue, resolveSlug, seedSlugCache } from './sessionHelpers.js';
import { isExplicitHostedRuntime } from '../config/runtime.js';
import { isCloudDevice } from '../config/deviceKind.js';
import { enqueueChannelMessage, getSubscriberRegistry, getPresence, findSubscriberBySlug } from '../services/channels/bridgeQueue.js';
import { interceptHostedCommand, recordStickyPin, noticeFailover, offlineNoticeText } from './hostedDeviceRouting.js';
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
// pipeline: hosted intake → bridge → local handler → AI session → reply POST.
const traceTag = (msg: ChannelMessage): string => {
  const id = String(msg.rawMessageId ?? 'no-id').slice(-10);
  return `[${msg.channelType}:${id}]`;
};

// ── Adapter Registry ──
// Keyed by `${ownerCruxUserId}:${channelType}` so multiple Crux users each
// run their own isolated adapter instance (their own bot / their own phone
// pair). LOCAL runtime registers its RemoteChannelAdapter proxies under the
// LOCAL_OWNER sentinel — the local installation only ever has one user.
//
// SHARED_OWNER holds the deploy-wide bot (TELEGRAM_BOT_TOKEN /
// DISCORD_BOT_TOKEN env): Telegram allows exactly one getUpdates poller per
// token, so one instance serves every user — per-user isolation lives in the
// ChannelLink layer, not in the adapter instance.

export const LOCAL_OWNER = '__local__';
export const SHARED_OWNER = '__shared__';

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
  // through the same pipeline as text. On the split-runtime hosted/local
  // setup, this is what carries the press across the bridge — without it the
  // press would resolve on hosted (which has no per-user API keys / DB) and
  // /provider, /sessions, /projects all falsely reported empty after the user
  // tapped a numbered menu reply.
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

// Returns the adapter for the given (Crux owner, channel) pair. Falls back to
// the SHARED_OWNER deploy-wide bot, then to the LOCAL_OWNER-registered adapter
// for the same channelType so callers that don't know about per-user keying
// (legacy paths, local bridge consumer) still resolve correctly.
export const getAdapter = (
  ownerCruxUserId: string,
  channelType: ChannelType,
): ChannelAdapter | undefined => {
  return (
    adapters.get(adapterKey(ownerCruxUserId, channelType)) ??
    adapters.get(adapterKey(SHARED_OWNER, channelType)) ??
    adapters.get(adapterKey(LOCAL_OWNER, channelType))
  );
};

// Exact-key lookup — no shared/local fallback. Use where owner identity
// matters: shutting down "the user's adapter" via the fallback would tear
// down the shared bot for everyone.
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

// ── Internal Pipeline ──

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
      log.debug(`Telegram user ${msg.channelUserId} not linked - dropping message`);
      return false;
    }
    // Fire-and-forget — lastMessageAt update should never block message processing
    ensureApprovedUser('telegram', msg.channelUserId, msg.displayName, linked.userId).catch(() => {});
    return true;
  },
  email: async (msg) => {
    // EmailService already verified the sender (From === owner's verified
    // address + SPF/DKIM/DMARC) before emitting, and stamped the mailbox owner
    // as ownerCruxUserId. channelUserId is the per-thread key, so each thread
    // gets its own approved pairing row → its own resolveSession/binding.
    if (!msg.ownerCruxUserId) {
      log.warn(`Email message without ownerCruxUserId - dropping (thread=${msg.channelUserId})`);
      return false;
    }
    await ensureApprovedUser('email', msg.channelUserId, msg.displayName, msg.ownerCruxUserId);
    return true;
  },
  whatsapp: async (msg) => {
    const user = await getUser('whatsapp', msg.channelUserId);

    if (user?.cruxUserId) {
      ensureApprovedUser('whatsapp', msg.channelUserId, msg.displayName, user.cruxUserId).catch(() => {});
      return true;
    }

    // Auto-link: if no channelLink exists but a Crux user is pending in the
    // claim store (set during /api/channels/whatsapp/connect), atomically
    // consume that claim and link this inbound sender to that Crux user.
    // The TTL inside the module bounds the hijack window to 5 min.
    // Scoped by ownerCruxUserId — only the adapter's owner can claim this
    // message, preventing cross-bot link hijacking.
    const pendingCruxUserId = msg.ownerCruxUserId
      ? consumePendingClaim(msg.ownerCruxUserId)
      : null;
    if (pendingCruxUserId) {
      // channelUserId is a phone number (PII) — drop it from the message; the Crux user ID is enough context
      log.info(`Auto-linking WhatsApp user → Crux user ${pendingCruxUserId}`);
      // Must await — the next pipeline step (resolveSession → bindSession) needs the
      // channelLink row to exist in Postgres, not just in the in-memory cache.
      try {
        await ensureApprovedUser('whatsapp', msg.channelUserId, msg.displayName, pendingCruxUserId);
      } catch (err) {
        log.error(`Auto-link upsert failed for WhatsApp user - dropping message:`, err);
        return false;
      }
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

    log.debug(`WhatsApp user ${msg.channelUserId} not linked - dropping message`);
    return false;
  },
  discord: async (msg) => {
    const linked = await getLinkedDiscordUser(msg.channelUserId);
    if (!linked) {
      log.debug(`Discord user ${msg.channelUserId} not linked - dropping message`);
      return false;
    }
    ensureApprovedUser('discord', msg.channelUserId, msg.displayName, linked.cruxUserId).catch(() => {});
    return true;
  },
};

const handleIncomingMessage = async (msg: ChannelMessage): Promise<void> => {
  const tag = traceTag(msg);
  // Never log message content OR the raw channelUserId here — hosted is
  // multi-tenant, and channelUserId is PII for some channels (a WhatsApp phone
  // number). The trace tag correlates this message's pipeline; the resolved
  // internal cruxUserId is logged once auth passes. Content → length only.
  log.info(`${tag} hosted intake (len=${(msg.text ?? '').length})`);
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

  const authStrategy = CHANNEL_AUTH[msg.channelType];
  const approved = await authStrategy(msg);
  if (!approved) {
    log.info(`${tag} dropped - auth strategy rejected (user not linked)`);
    return;
  }

  // Resolve the Crux user's slug so we can bind a per-message DB context.
  // Without this wrapper, any DB call inside the channel pipeline (commands,
  // AI prompts, session lookups) would either throw "No active database" or
  // operate on whoever's DB happened to be the last "active" one.
  const channelUser = await getUser(msg.channelType, msg.channelUserId);
  const slug = await resolveSlug(channelUser?.cruxUserId ?? null);
  if (!slug) {
    log.warn(`${tag} dropped - no Crux slug resolved (cruxUserId=${channelUser?.cruxUserId ?? 'null'})`);
    return;
  }
  log.info(`${tag} resolved cruxUser=${channelUser?.cruxUserId} slug=${slug}`);
  // Mirror the Fastify auth hook: register this slug as active in the
  // process so background jobs (sweeper, catch-up) operate on it. Without
  // this, a user who only ever talks via Telegram/Discord would never get
  // their sessions summarized because the sweeper only walks active users.
  const { markUserActive } = await import('../services/storage/activeUsers.js');
  markUserActive(slug);

  // ── Production split-runtime fork ──
  // When this process is the hosted-only half (CRUX_RUNTIME=hosted on Render),
  // we don't have the user's files / API keys / opencode session — those live
  // on a device the user owns: their desktop and/or their self-hosted cloud
  // container. Bridge the message to ONE of them for processing. If neither
  // is online (no SSE subscriber), tell the user via the bot adapter and
  // stop. In dev (CRUX_RUNTIME unset → unified process) we fall through to
  // in-process routeApprovedMessage like before.
  if (isExplicitHostedRuntime() && channelUser?.cruxUserId) {
    // Device-routing commands (/agent) and merged catalog menus (/projects,
    // /sessions) are answered from hosted itself — no bridge round-trip. A
    // menu pick comes back as `/agent <kind> /<command>`: the pin is set here
    // and the wrapped command continues to the chosen device below.
    const intercept = await interceptHostedCommand(msg, adapter, channelUser);
    if (intercept.handled) {
      log.info(`${tag} handled on hosted (device routing / merged catalog)`);
      return;
    }
    if (intercept.rewrittenText) {
      msg = { ...msg, text: intercept.rewrittenText, isCommand: true };
    }

    const pinned = intercept.pinnedOverride ?? channelUser.pinnedDevice ?? null;
    const routedMsg = msg;

    // Stale-identity fallback: the channelLink row and a device's JWT can
    // disagree on cruxUserId when the account was deleted/recreated or the
    // link was made under an older generation (unlink deletes by the CURRENT
    // userId, so a stale row survives every unlink+relink). Slug is @unique
    // per account, so a live subscriber under the same slug is the same
    // human — deliver there instead of bouncing every message offline.
    let bridgeUserId = channelUser.cruxUserId;
    const presence = getPresence(bridgeUserId);
    if (!presence.desktop && !presence.cloud) {
      const bySlug = findSubscriberBySlug(slug);
      if (bySlug && bySlug !== bridgeUserId) {
        log.warn(
          `${tag} channelLink cruxUserId=${bridgeUserId} has no live device; ` +
          `falling back to subscriber ${bySlug} matched by slug=${slug} (stale link/token - re-link to silence this)`,
        );
        bridgeUserId = bySlug;
      }
    }

    const { delivered, target } = enqueueChannelMessage(bridgeUserId, slug, routedMsg, {
      pinned,
      // Ack timeout fired seconds after delivery and the message moved to the
      // other device: keep the pin honest and tell the user what happened —
      // they decide if/when to switch back (we never force-switch).
      onRerouted: (from, to) => {
        recordStickyPin(channelUser, to);
        noticeFailover(adapter, routedMsg, from, to);
      },
      // Ack timeout fired and NO other device was online — surfaces after the
      // synchronous delivered:false window, so it sends its own notice.
      onUndeliverable: () => {
        adapter.sendTextMessage(routedMsg.channelUserId, offlineNoticeText())
          .catch((err) => log.warn(`offline-notice send failed: ${(err as Error)?.message}`));
      },
    });
    if (delivered) {
      log.info(`${tag} bridged → ${target} SSE listener for ${slug}`);
      // Sticky routing: the conversation follows the device that actually got
      // the message. A device coming back online never steals it back — only
      // the user (via /agent) or a failover moves the pin.
      if (target) recordStickyPin(channelUser, target);
      return;
    }
    // Print the cruxUserId we tried to deliver to AND the cruxUserIds that ARE
    // currently subscribed. If our target is missing entirely → SSE consumer
    // never connected (check local logs for CHAN-BRIDGE-LOCAL). If others are
    // present but ours isn't → channelLink.cruxUserId no longer matches the
    // logged-in account's userId (stale link row, re-pair to fix).
    const registry = getSubscriberRegistry();
    log.warn(
      `bridge offline-notice: target=${channelUser.cruxUserId} slug=${slug} ` +
      `subscribers=[${registry.subscribers.map((s) => `${s.cruxUserId}(${s.username})`).join(',') || 'none'}]`,
    );
    await adapter.sendTextMessage(
      msg.channelUserId,
      offlineNoticeText(),
    ).catch((err) => log.warn(`offline-notice send failed: ${(err as Error)?.message}`));
    return;
  }

  await runWithUserDb(slug, () => routeApprovedMessage(msg, adapter));
};

// ── Bridged-message entry point (LOCAL runtime) ──
// Hosted validates channelLink + resolves the Crux user before pushing into
// the bridge queue, so by the time we get here we already have a trusted
// (cruxUserId, username) pair from the BridgedChannelMessage envelope. This
// path skips the prisma-backed CHANNEL_AUTH check (would throw on local
// since prisma is stubbed there) and the hosted resolveSlug round-trip.
//
// What it still does, by design:
//   • Dedup on rawMessageId — the bridge may redeliver if its SSE listener
//     reconnects during a flush, and we don't want to re-run a session
//     creation for the same message.
//   • ensureApprovedUser to make sure the local channel_pairings row exists
//     so resolveSession's getUser/bindSession lookups find it.
//   • markUserActive + runWithUserDb so the rest of the pipeline (commands,
//     AI session, response delivery) is scoped to the right per-user SQLite.
export const handleBridgedMessage = async (
  msg: ChannelMessage,
  cruxUserId: string,
  username: string,
): Promise<void> => {
  const tag = traceTag(msg);
  log.info(`${tag} local received from bridge (cruxUser=${cruxUserId} slug=${username})`);
    const dedupKey = `${msg.channelType}:${msg.channelUserId}:${msg.rawMessageId}`;
  if (processedMessages.has(dedupKey)) {
    log.info(`${tag} dropped - duplicate on local (already processed)`);
    return;
  }
  processedMessages.set(dedupKey, Date.now());

  // Local runtime: the bridge consumer hands us the cruxUserId from the
  // envelope, but the RemoteChannelAdapter is registered under LOCAL_OWNER.
  // getAdapter() falls back to LOCAL_OWNER when the exact (user,channel) key
  // isn't present.
  const adapter = getAdapter(cruxUserId, msg.channelType);
  if (!adapter) {
    log.warn(`${tag} dropped - no adapter registered on local for ${msg.channelType}`);
    return;
  }

  // Seed so resolveSlug() inside the pipeline returns immediately without
  // hitting the (stubbed) prisma client on local.
  seedSlugCache(cruxUserId, username);

  const { markUserActive } = await import('../services/storage/activeUsers.js');
  markUserActive(username);

  // Stamp owner on the bridged message so downstream code (binding creation,
  // adapter resolution) can find the right adapter.
  if (!msg.ownerCruxUserId) msg.ownerCruxUserId = cruxUserId;

  // ensureApprovedUser → upsertChannelPairing writes to the per-user SQLite,
  // which requires an active runWithUserDb context. Same for routeApprovedMessage's
  // session/AI/reply path. Wrap them BOTH in one runWithUserDb so the local pairing
  // upsert no longer throws "No active database" on the first DM through this
  // process (the bug that silently swallowed every channel reply prior to this).
  try {
    await runWithUserDb(username, async () => {
      await ensureApprovedUser(msg.channelType, msg.channelUserId, msg.displayName, cruxUserId);
      log.info(`${tag} local pairing ensured - entering routing`);
      await routeApprovedMessage(msg, adapter);
    });
    log.info(`${tag} routeApprovedMessage returned cleanly`);
  } catch (err) {
    log.error(`${tag} bridged-message handler threw:`, err);
  }
};

// Per-(channel,user) serialized entry — bridge consumer feeds events here
// instead of calling handleBridgedMessage directly so two messages from the
// same Discord user don't race each other through session creation.
export const enqueueBridgedMessage = (
  msg: ChannelMessage,
  cruxUserId: string,
  username: string,
): void => {
  const queueKey = `${msg.channelType}:${msg.channelUserId}`;
  const prev = userQueues.get(queueKey) ?? Promise.resolve();
  const next = prev.then(() => handleBridgedMessage(msg, cruxUserId, username)).catch((err) => {
    log.error(`Error processing bridged message from ${queueKey}:`, err);
  });
  userQueues.set(queueKey, next);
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
    await sendToAI(msg, adapter);
  }
};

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

const firePrompt = async (
  sessionState: SessionState,
  msg: ChannelMessage,
  adapter: ChannelAdapter,
): Promise<void> => {
  const tag = traceTag(msg);
  if (!sessionState.username) {
    log.error(`${tag} firePrompt: sessionState.username is empty - aborting`);
    busySessions.delete(sessionState.sessionId);
    await adapter.sendTextMessage(msg.channelUserId, 'Account not linked. Please link your account from the Crux web interface.');
    return;
  }

  const storedKeys = getProviderKeysForChannel(sessionState.username);
  log.info(`${tag} firePrompt: ${storedKeys.length} provider key(s) configured for ${sessionState.username}`);
  // User may have switched provider/model via /provider or /model commands mid-session
  let provider: string | undefined = sessionState.currentProvider;
  let model: string | undefined = sessionState.currentModel;
  if (!provider || !model) {
    const defaults = getDynamicDefaults(() => storedKeys);
    provider = defaults.provider;
    model = defaults.model;
  }

  if (!provider || !model) {
    log.error(`${tag} firePrompt: no provider/model resolved (storedKeys=${storedKeys.length}, current=${sessionState.currentProvider}/${sessionState.currentModel})`);
    busySessions.delete(sessionState.sessionId);
    await adapter.sendTextMessage(msg.channelUserId, NO_CHAT_PROVIDER_HELP);
    return;
  }
  log.info(`${tag} firePrompt: provider=${provider} model=${model}`);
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
  // Persist the chat's provider/model so a later /continue resumes with this
  // choice instead of the account default. (Channel messages are human-paced,
  // so this extra cheap UPDATE per message is negligible.)
  updateSession(sessionState.sessionId, { provider, model }).catch(() => {});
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
      body: { noReply: true, parts: [{ type: 'text', text: markdownMemoryPrompt }] },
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
    const { userMessage, errorCode } = classifyPromptError(err?.message || '', provider!);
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

    const storedKeys = getProviderKeysForChannel(resolvedUsername);
    const { provider, model } = getDynamicDefaults(() => storedKeys);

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
    // Stamp runtime by device: a channel chat created on the cloud container is a
    // 'cloud' session, so the desktop classifies it correctly (cloud-first reads,
    // file/image proxy) when it surfaces in the merged sidebar.
    await dbCreateSession(
      sessionId, 'sandbox', null, sessionState.sandboxPath, resolvedUsername, msg.channelType,
      isCloudDevice() ? 'cloud' : 'local',
    );

    if (sessionState.client && sessionState.opencodeSession && provider && model) {
      sessionState.currentProvider = provider;
      sessionState.currentModel = model;
      const sysPrompt = generateSandboxSystemPrompt(sessionState.sandboxPath, model, provider, true);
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
