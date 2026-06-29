// channels/sessionHelpers.ts
// Session-related utilities shared by the router and command handlers.
//
// resolveSlug is runtime-aware: hosted reads it from Postgres via Prisma;
// local has no Postgres, so the bridge consumer seeds the cache with the
// slug it received from hosted (carried in every BridgedChannelMessage)
// before invoking the channel pipeline. Any local-runtime call that misses
// the cache returns null — that's a bug at the bridge boundary, not here.

import type { SessionState } from '../state.js';
import type { ChannelType } from '../types/channel.js';
import { globalState } from '../state.js';
import { isLocalRuntime } from '../config/runtime.js';
import { stopSession } from '../services/session/sessionManager.js';
import { generateSandboxSystemPrompt, generateSystemPrompt } from '../services/session/systemPrompt.js';
import { getUser, bindSession } from './pairingStore.js';
import { prisma } from '../lib/prisma.js';
import { createLogger } from '../utils/logger.js';

const log = createLogger('CHANNEL');

// Set by channelRouter at import time — avoids circular dependency between router ↔ sessionHelpers
let _cleanupSessionQueue: ((sessionId: string) => void) | null = null;

export const setCleanupSessionQueue = (fn: (sessionId: string) => void): void => {
  _cleanupSessionQueue = fn;
};

// Permanent cache — slugs never change once assigned. Populated either by
// resolveSlug's hosted Prisma lookup, or — on local — by seedSlugCache(...)
// from the bridge consumer right before it dispatches a message.
const slugCache = new Map<string, string>();

/**
 * Prime the userId → slug mapping. The local bridge consumer calls this with
 * (cruxUserId, username) carried on every BridgedChannelMessage so the rest
 * of the channel pipeline can call resolveSlug() without touching Prisma.
 * Safe to call on either runtime.
 */
export const seedSlugCache = (cruxUserId: string, slug: string): void => {
  if (cruxUserId && slug) slugCache.set(cruxUserId, slug);
};

// API keys and storage are keyed by slug (e.g. 'shivansh'), not by userId — this bridges the two
export const resolveSlug = async (cruxUserId: string | null): Promise<string | null> => {
  if (!cruxUserId) return null;
  const cached = slugCache.get(cruxUserId);
  if (cached) return cached;

  if (isLocalRuntime()) {
    // Local has no Postgres. The bridge consumer should have seeded this
    // before the channel pipeline ever reached us; an absent entry means
    // either the seed step was skipped or someone is calling resolveSlug
    // outside the bridge flow on local.
    log.warn(`resolveSlug miss on local for ${cruxUserId} - bridge consumer should have seeded the cache`);
    return null;
  }

  const cruxUser = await prisma.user.findUnique({ where: { id: cruxUserId }, select: { slug: true } });
  const slug = cruxUser?.slug || null;
  if (slug) slugCache.set(cruxUserId, slug);
  return slug;
};

export const exitCurrentSession = async (
  channelType: ChannelType,
  channelUserId: string,
): Promise<void> => {
  const user = await getUser(channelType, channelUserId);
  if (!user?.cruxSessionId) return;

  const sessionId = user.cruxSessionId;

  _cleanupSessionQueue?.(sessionId);

  try {
    await stopSession(sessionId);
  } catch (err) {
    log.error(`Error stopping session ${sessionId}:`, err);
  }

  globalState.channelSessions.delete(sessionId);
  await bindSession(channelType, channelUserId, '');
};

export const injectSystemPrompt = async (
  sessionState: SessionState,
  opencodeSessionId: string,
  isSandbox: boolean,
  folderPath: string | null,
  model: string,
  provider: string,
): Promise<void> => {
  if (!sessionState.client) return;

  const systemPrompt = isSandbox
    ? generateSandboxSystemPrompt(sessionState.sandboxPath, model, provider, true)
    : generateSystemPrompt(folderPath!, model, provider, true);

  await sessionState.client.session.prompt({
    path: { id: opencodeSessionId },
    body: {
      noReply: true,
      parts: [{ type: 'text', text: systemPrompt }],
    },
  });
};
