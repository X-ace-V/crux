// channels/sessionHelpers.ts
// Session-related utilities shared by the router and command handlers

import type { SessionState } from '../state.js';
import type { ChannelType } from '../types/channel.js';
import { globalState } from '../state.js';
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

// Permanent cache — slugs never change once assigned
const slugCache = new Map<string, string>();

// API keys and storage are keyed by slug (e.g. 'shivansh'), not by userId — this bridges the two
export const resolveSlug = async (cruxUserId: string | null): Promise<string | null> => {
  if (!cruxUserId) return null;
  const cached = slugCache.get(cruxUserId);
  if (cached) return cached;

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
    ? generateSandboxSystemPrompt(model, provider)
    : generateSystemPrompt(folderPath!, model, provider);

  await sessionState.client.session.prompt({
    path: { id: opencodeSessionId },
    body: {
      noReply: true,
      parts: [{ type: 'text', text: systemPrompt }],
    },
  });
};
