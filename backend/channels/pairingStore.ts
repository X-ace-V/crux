// channels/pairingStore.ts
// Channel user store backed by Prisma (Neon Postgres)

import { prisma } from '../lib/prisma.js';
import { createLogger } from '../utils/logger.js';
import type {
  ChannelType,
  ChannelUser,
} from '../types/channel.js';

const log = createLogger('PAIRING');

// Prisma error code for "Record to update not found"
const PRISMA_RECORD_NOT_FOUND = 'P2025';

// ── Helpers ──

const toChannelUser = (row: any): ChannelUser => ({
  channelType: row.channelType as ChannelType,
  channelUserId: row.channelUserId,
  displayName: row.displayName || '',
  status: (row.status as 'pending' | 'approved' | 'blocked') || 'pending',
  cruxSessionId: row.sessionId || null,
  cruxUserId: row.cruxUserId || null,
  createdAt: new Date(row.createdAt).getTime(),
  lastMessageAt: new Date(row.lastMessageAt).getTime(),
});

// ── User Lookups ──

// 5s TTL — prevents redundant DB queries within the same message pipeline pass
const userCache = new Map<string, { user: ChannelUser | null; expiresAt: number }>();
const USER_CACHE_TTL = 5000;

export const getUser = async (
  channelType: ChannelType,
  channelUserId: string,
): Promise<ChannelUser | null> => {
  const key = `${channelType}:${channelUserId}`;
  const cached = userCache.get(key);
  if (cached && cached.expiresAt > Date.now()) return cached.user;

  const row = await prisma.channelLink.findUnique({
    where: { channelType_channelUserId: { channelType, channelUserId } },
  });
  const user = row ? toChannelUser(row) : null;
  userCache.set(key, { user, expiresAt: Date.now() + USER_CACHE_TTL });
  return user;
};

export const invalidateUserCache = (channelType: ChannelType, channelUserId: string): void => {
  userCache.delete(`${channelType}:${channelUserId}`);
};

/** Drop all cache entries belonging to a Crux user. Call after link/unlink operations. */
export const invalidateUserCacheByCruxUser = (cruxUserId: string): void => {
  for (const [key, entry] of userCache) {
    if (entry.user?.cruxUserId === cruxUserId) {
      userCache.delete(key);
    }
  }
};

export const seedUserCache = (user: ChannelUser): void => {
  const key = `${user.channelType}:${user.channelUserId}`;
  userCache.set(key, { user, expiresAt: Date.now() + USER_CACHE_TTL });
};

export const getUsersForCruxUser = async (cruxUserId: string): Promise<ChannelUser[]> => {
  const rows = await prisma.channelLink.findMany({ where: { cruxUserId } });
  return rows.map(toChannelUser);
};

// ── User Creation / Update ──

export const ensureApprovedUser = async (
  channelType: ChannelType,
  channelUserId: string,
  displayName: string,
  cruxUserId: string | null,
): Promise<ChannelUser> => {
  const row = await prisma.channelLink.upsert({
    where: { channelType_channelUserId: { channelType, channelUserId } },
    create: {
      channelType,
      channelUserId,
      displayName,
      status: 'approved',
      cruxUserId,
    },
    update: {
      displayName,
      status: 'approved',
      lastMessageAt: new Date(),
      ...(cruxUserId ? { cruxUserId } : {}),
    },
  });
  return toChannelUser(row);
};

// ── Session Binding ──

export const getUserBySessionId = async (sessionId: string): Promise<ChannelUser | null> => {
  const row = await prisma.channelLink.findFirst({
    where: { sessionId },
  });
  return row ? toChannelUser(row) : null;
};

export const bindSession = async (
  channelType: ChannelType,
  channelUserId: string,
  cruxSessionId: string,
): Promise<void> => {
  // Use strict update (not updateMany) so a missing row throws instead of
  // silently no-op'ing — surfaces the auto-link race that previously caused
  // duplicate session creation on every subsequent message.
  try {
    await prisma.channelLink.update({
      where: { channelType_channelUserId: { channelType, channelUserId } },
      data: { sessionId: cruxSessionId || null },
    });
  } catch (err) {
    if ((err as { code?: string })?.code === PRISMA_RECORD_NOT_FOUND) {
      log.warn(
        `bindSession: no channelLink row for ${channelType}:${channelUserId} — ` +
        `session ${cruxSessionId} created but not bound. Likely an auto-link race.`,
      );
      return;
    }
    throw err;
  }
};

