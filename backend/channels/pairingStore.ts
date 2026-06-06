// channels/pairingStore.ts
// Per-(channelType, channelUserId) pairing record. Runtime-aware:
//
//   - HOSTED → reads/writes the Postgres channelLink table via Prisma. Acts
//     as the master record for "who is linked to whom" since hosted is the
//     only place the bot adapters actually receive messages from the wire.
//
//   - LOCAL  → reads/writes the per-user SQLite channel_pairings table via
//     services/storage/database.ts. Local processes channel messages
//     received over the bridge (services/channels/bridgeQueue) and needs
//     its own session-binding state without round-tripping to Postgres.
//
// Hosted Prisma stays the master of ChannelLink (the link itself), but
// per-user processing state — the binding from a Discord/TG/WA user to a
// running opencode session — lives wherever the AI processing happens, which
// is local in production. In dev (CRUX_RUNTIME unset → defaults to 'hosted'),
// behavior is identical to before this change.

import { isLocalRuntime } from '../config/runtime.js';
import { prisma } from '../lib/prisma.js';
import { createLogger } from '../utils/logger.js';
import {
  getChannelPairing,
  getChannelPairingBySessionId,
  getAllChannelPairingsForCruxUser,
  upsertChannelPairing,
  bindChannelPairingSession,
  type ChannelPairingRow,
} from '../services/storage/database.js';
import type {
  ChannelType,
  ChannelUser,
} from '../types/channel.js';

const log = createLogger('PAIRING');

// Prisma error code for "Record to update not found"
const PRISMA_RECORD_NOT_FOUND = 'P2025';

// ── Helpers ──

const toChannelUserFromPrisma = (row: any): ChannelUser => ({
  channelType: row.channelType as ChannelType,
  channelUserId: row.channelUserId,
  displayName: row.displayName || '',
  status: (row.status as 'pending' | 'approved' | 'blocked') || 'pending',
  cruxSessionId: row.sessionId || null,
  cruxUserId: row.cruxUserId || null,
  createdAt: new Date(row.createdAt).getTime(),
  lastMessageAt: new Date(row.lastMessageAt).getTime(),
  pinnedDevice: row.pinnedDevice === 'cloud' || row.pinnedDevice === 'desktop' ? row.pinnedDevice : null,
});

const toChannelUserFromSqlite = (row: ChannelPairingRow): ChannelUser => ({
  channelType: row.channelType as ChannelType,
  channelUserId: row.channelUserId,
  displayName: row.displayName || '',
  status: row.status,
  cruxSessionId: row.sessionId,
  cruxUserId: row.cruxUserId,
  createdAt: new Date(row.createdAt).getTime(),
  lastMessageAt: new Date(row.lastMessageAt).getTime(),
});

// ── User Lookups ──

// 5s TTL — prevents redundant DB queries within the same message pipeline pass.
// Cache works the same on both runtimes; the entries just come from different
// underlying stores.
const userCache = new Map<string, { user: ChannelUser | null; expiresAt: number }>();
const USER_CACHE_TTL = 5000;

export const getUser = async (
  channelType: ChannelType,
  channelUserId: string,
): Promise<ChannelUser | null> => {
  const key = `${channelType}:${channelUserId}`;
  const cached = userCache.get(key);
  if (cached && cached.expiresAt > Date.now()) return cached.user;

  let user: ChannelUser | null;
  if (isLocalRuntime()) {
    const row = getChannelPairing(channelType, channelUserId);
    user = row ? toChannelUserFromSqlite(row) : null;
  } else {
    const row = await prisma.channelLink.findUnique({
      where: { channelType_channelUserId: { channelType, channelUserId } },
    });
    user = row ? toChannelUserFromPrisma(row) : null;
  }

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
  if (isLocalRuntime()) {
    return getAllChannelPairingsForCruxUser(cruxUserId).map(toChannelUserFromSqlite);
  }
  const rows = await prisma.channelLink.findMany({ where: { cruxUserId } });
  return rows.map(toChannelUserFromPrisma);
};

// ── User Creation / Update ──

export const ensureApprovedUser = async (
  channelType: ChannelType,
  channelUserId: string,
  displayName: string,
  cruxUserId: string | null,
): Promise<ChannelUser> => {
  if (isLocalRuntime()) {
    const row = upsertChannelPairing({
      channelType,
      channelUserId,
      displayName,
      status: 'approved',
      cruxUserId,
    });
    invalidateUserCache(channelType, channelUserId);
    return toChannelUserFromSqlite(row);
  }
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
  return toChannelUserFromPrisma(row);
};

// ── Device Pinning (hosted only) ──

/**
 * Persist the sticky routing pin for one channel conversation. Hosted-only:
 * routing happens before the bridge, so the local SQLite never needs this.
 * No-op on local runtime (defensive — callers are already hosted-gated).
 */
export const setPinnedDevice = async (
  channelType: ChannelType,
  channelUserId: string,
  device: 'desktop' | 'cloud' | null,
): Promise<void> => {
  if (isLocalRuntime()) return;
  try {
    await prisma.channelLink.update({
      where: { channelType_channelUserId: { channelType, channelUserId } },
      data: { pinnedDevice: device },
    });
    invalidateUserCache(channelType, channelUserId);
  } catch (err) {
    if ((err as { code?: string })?.code === PRISMA_RECORD_NOT_FOUND) {
      log.warn(`setPinnedDevice: no channelLink row for ${channelType}:${channelUserId}`);
      return;
    }
    throw err;
  }
};

// ── Session Binding ──

export const getUserBySessionId = async (sessionId: string): Promise<ChannelUser | null> => {
  if (isLocalRuntime()) {
    const row = getChannelPairingBySessionId(sessionId);
    return row ? toChannelUserFromSqlite(row) : null;
  }
  const row = await prisma.channelLink.findFirst({
    where: { sessionId },
  });
  return row ? toChannelUserFromPrisma(row) : null;
};

export const bindSession = async (
  channelType: ChannelType,
  channelUserId: string,
  cruxSessionId: string,
): Promise<void> => {
  if (isLocalRuntime()) {
    const updated = bindChannelPairingSession(channelType, channelUserId, cruxSessionId || null);
    if (!updated) {
      log.warn(
        `bindSession: no channel_pairings row for ${channelType}:${channelUserId} on local - ` +
        `session ${cruxSessionId} created but not bound. Likely an auto-link race.`,
      );
    }
    invalidateUserCache(channelType, channelUserId);
    return;
  }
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
        `bindSession: no channelLink row for ${channelType}:${channelUserId} - ` +
        `session ${cruxSessionId} created but not bound. Likely an auto-link race.`,
      );
      return;
    }
    throw err;
  }
};
