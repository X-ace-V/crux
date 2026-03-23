// channels/pairingStore.ts
// Channel user store backed by Prisma (Neon Postgres)

import { prisma } from '../lib/prisma.js';
import type {
  ChannelType,
  ChannelUser,
} from './types.js';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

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

// ---------------------------------------------------------------------------
// User lookups
// ---------------------------------------------------------------------------

// Short-lived cache to avoid redundant DB queries within the same message pipeline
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

export const seedUserCache = (user: ChannelUser): void => {
  const key = `${user.channelType}:${user.channelUserId}`;
  userCache.set(key, { user, expiresAt: Date.now() + USER_CACHE_TTL });
};

export const getAllUsers = async (): Promise<ChannelUser[]> => {
  const rows = await prisma.channelLink.findMany();
  return rows.map(toChannelUser);
};

// ---------------------------------------------------------------------------
// User creation / update helpers
// ---------------------------------------------------------------------------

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

// ---------------------------------------------------------------------------
// Session binding
// ---------------------------------------------------------------------------

export const bindSession = async (
  channelType: ChannelType,
  channelUserId: string,
  cruxSessionId: string,
): Promise<void> => {
  await prisma.channelLink.updateMany({
    where: { channelType, channelUserId },
    data: { sessionId: cruxSessionId || null },
  });
};

export const getUserBySessionId = async (sessionId: string): Promise<ChannelUser | null> => {
  const row = await prisma.channelLink.findFirst({
    where: { sessionId },
  });
  return row ? toChannelUser(row) : null;
};
