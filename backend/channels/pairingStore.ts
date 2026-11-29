// channels/pairingStore.ts
// Per-(channelType, channelUserId) pairing record, stored in the per-user
// SQLite channel_pairings table (services/storage/database.ts): who is linked
// to this Crux user and which opencode session their chat is bound to.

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

// ── Helpers ──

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
const userCache = new Map<string, { user: ChannelUser | null; expiresAt: number }>();
const USER_CACHE_TTL = 5000;

export const getUser = async (
  channelType: ChannelType,
  channelUserId: string,
): Promise<ChannelUser | null> => {
  const key = `${channelType}:${channelUserId}`;
  const cached = userCache.get(key);
  if (cached && cached.expiresAt > Date.now()) return cached.user;

  const row = getChannelPairing(channelType, channelUserId);
  const user = row ? toChannelUserFromSqlite(row) : null;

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
  return getAllChannelPairingsForCruxUser(cruxUserId).map(toChannelUserFromSqlite);
};

// ── User Creation / Update ──

export const ensureApprovedUser = async (
  channelType: ChannelType,
  channelUserId: string,
  displayName: string,
  cruxUserId: string | null,
): Promise<ChannelUser> => {
  const row = upsertChannelPairing({
    channelType,
    channelUserId,
    displayName,
    status: 'approved',
    cruxUserId,
  });
  invalidateUserCache(channelType, channelUserId);
  return toChannelUserFromSqlite(row);
};

// ── Session Binding ──

export const getUserBySessionId = async (sessionId: string): Promise<ChannelUser | null> => {
  const row = getChannelPairingBySessionId(sessionId);
  return row ? toChannelUserFromSqlite(row) : null;
};

export const bindSession = async (
  channelType: ChannelType,
  channelUserId: string,
  cruxSessionId: string,
): Promise<void> => {
  const updated = bindChannelPairingSession(channelType, channelUserId, cruxSessionId || null);
  if (!updated) {
    log.warn(
      `bindSession: no channel_pairings row for ${channelType}:${channelUserId} - ` +
      `session ${cruxSessionId} created but not bound. Likely an auto-link race.`,
    );
  }
  invalidateUserCache(channelType, channelUserId);
};
