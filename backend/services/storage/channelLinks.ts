// services/storage/channelLinks.ts
// Telegram / Discord / WhatsApp account link bookkeeping. Backed by the
// hosted Postgres `ChannelLink` table via Prisma — this file is HOSTED-ONLY
// and must NOT appear in the local bundle's import graph. The esbuild
// forbidden-imports plugin verifies no local file reaches it.
//
// Previously lived at the bottom of services/storage/database.ts, which
// made the per-user SQLite module transitively depend on Prisma and broke
// the local bundle. Extracted here so database.ts stays SQLite-only.

import crypto from 'crypto';
import { prisma } from '../../lib/prisma.js';
import type { TelegramLink, DiscordLink } from '../../types/storage.js';

// Link tokens are the capability to bind a channel account to a Crux account, so
// they must be unguessable. Math.random() leaks its PRNG state across draws and
// is predictable — use CSPRNG bytes, matching pair.ts / forgotPassword.ts.
const LINK_TOKEN_BYTES = 32;
const generateLinkToken = (): string => crypto.randomBytes(LINK_TOKEN_BYTES).toString('hex');

const PENDING_PREFIX = 'pending:';

const toTelegramLink = (row: {
  id: string;
  channelUserId: string;
  cruxUserId: string | null;
  displayName: string | null;
  sessionId: string | null;
  status: string;
  createdAt: Date;
  lastMessageAt: Date;
}): TelegramLink => {
  const isPending = row.channelUserId.startsWith(PENDING_PREFIX);
  return {
    linkToken: isPending ? row.channelUserId.slice(PENDING_PREFIX.length) : row.id,
    userId: row.cruxUserId,
    telegramUserId: isPending ? (row.sessionId || null) : row.channelUserId,
    telegramDisplayName: row.displayName,
    status: row.status === 'approved' ? 'linked' : row.status as TelegramLink['status'],
    createdAt: row.createdAt.toISOString(),
    linkedAt: ['approved', 'linked'].includes(row.status) ? row.lastMessageAt.toISOString() : null,
  };
};

// ── Flow A: Web → Telegram (deep-link) ──

export const createTelegramLink = async (userId: string, _email: string | null): Promise<TelegramLink> => {
  const token = generateLinkToken();
  const row = await prisma.channelLink.create({
    data: { channelType: 'telegram', channelUserId: `${PENDING_PREFIX}${token}`, cruxUserId: userId, status: 'pending' },
  });
  return toTelegramLink(row);
};

export const getTelegramLinkByToken = async (token: string): Promise<TelegramLink | undefined> => {
  const row = await prisma.channelLink.findUnique({
    where: { channelType_channelUserId: { channelType: 'telegram', channelUserId: `${PENDING_PREFIX}${token}` } },
  });
  return row ? toTelegramLink(row) : undefined;
};

export const completeTelegramLink = async (
  token: string,
  telegramUserId: string,
  displayName: string,
): Promise<TelegramLink | undefined> => {
  try {
    const pending = await prisma.channelLink.findUnique({
      where: { channelType_channelUserId: { channelType: 'telegram', channelUserId: `${PENDING_PREFIX}${token}` } },
    });
    if (!pending || pending.status !== 'pending') return undefined;

    // Mirror completeDiscordLink: reject stale tokens and consume the pending
    // row on completion so a deep-link token can't re-bind indefinitely.
    const age = Date.now() - new Date(pending.createdAt).getTime();
    if (age > 10 * 60 * 1000) {
      await prisma.channelLink.delete({ where: { id: pending.id } });
      return undefined;
    }

    await prisma.channelLink.delete({ where: { id: pending.id } });

    const row = await prisma.channelLink.upsert({
      where: { channelType_channelUserId: { channelType: 'telegram', channelUserId: telegramUserId } },
      create: { channelType: 'telegram', channelUserId: telegramUserId, displayName, cruxUserId: pending.cruxUserId, status: 'approved' },
      update: { displayName, cruxUserId: pending.cruxUserId, status: 'approved', lastMessageAt: new Date() },
    });

    telegramLinkCache.delete(telegramUserId);

    return {
      linkToken: token,
      userId: row.cruxUserId,
      telegramUserId: row.channelUserId,
      telegramDisplayName: row.displayName,
      status: 'linked',
      createdAt: row.createdAt.toISOString(),
      linkedAt: row.lastMessageAt.toISOString(),
    };
  } catch {
    return undefined;
  }
};

// ── Flow B: Telegram → Web (auth flow) ──

const telegramLinkCache = new Map<string, { result: TelegramLink | null; expiresAt: number }>();

export const getLinkedTelegramUser = async (telegramUserId: string): Promise<TelegramLink | null> => {
  const cached = telegramLinkCache.get(telegramUserId);
  if (cached && cached.expiresAt > Date.now()) return cached.result;

  const row = await prisma.channelLink.findUnique({
    where: { channelType_channelUserId: { channelType: 'telegram', channelUserId: telegramUserId } },
  });

  if (!row || row.status !== 'approved' || !row.cruxUserId) {
    telegramLinkCache.set(telegramUserId, { result: null, expiresAt: Date.now() + 30000 });
    return null;
  }

  const result = toTelegramLink(row);
  telegramLinkCache.set(telegramUserId, { result, expiresAt: Date.now() + 30000 });
  return result;
};

export const getLinkedTelegramByCruxUser = async (cruxUserId: string): Promise<TelegramLink | null> => {
  const row = await prisma.channelLink.findFirst({
    where: { channelType: 'telegram', cruxUserId, status: 'approved' },
  });
  return row ? toTelegramLink(row) : null;
};

export const unlinkTelegramByCruxUser = async (cruxUserId: string): Promise<boolean> => {
  // Full purge so a reconnect starts clean: delete EVERY telegram row for this
  // user (any status, including in-flight pending tokens), and drop the
  // per-telegram-user auth cache for each so the bot stops accepting the old
  // account immediately instead of within the 30s cache window.
  const rows = await prisma.channelLink.findMany({
    where: { channelType: 'telegram', cruxUserId },
    select: { channelUserId: true },
  });
  for (const r of rows) {
    if (r.channelUserId && !r.channelUserId.startsWith(PENDING_PREFIX)) {
      telegramLinkCache.delete(r.channelUserId);
    }
  }
  const result = await prisma.channelLink.deleteMany({
    where: { channelType: 'telegram', cruxUserId },
  });
  return result.count > 0;
};

export const unlinkTelegramByTelegramUser = async (telegramUserId: string): Promise<boolean> => {
  telegramLinkCache.delete(telegramUserId);
  const result = await prisma.channelLink.deleteMany({
    where: { channelType: 'telegram', channelUserId: telegramUserId, status: 'approved' },
  });
  return result.count > 0;
};

export const getLinkedWhatsAppByCruxUser = async (cruxUserId: string): Promise<{ channelUserId: string; displayName: string | null } | null> => {
  const row = await prisma.channelLink.findFirst({
    where: { channelType: 'whatsapp', cruxUserId, status: 'approved' },
    select: { channelUserId: true, displayName: true },
  });
  return row ? { channelUserId: row.channelUserId, displayName: row.displayName } : null;
};

export const unlinkWhatsAppByCruxUser = async (cruxUserId: string): Promise<boolean> => {
  // Full purge (any status) so disconnect leaves nothing behind to auto-relink.
  const result = await prisma.channelLink.deleteMany({
    where: { channelType: 'whatsapp', cruxUserId },
  });
  return result.count > 0;
};

// Email disconnect: drop every email link row for this user (channelUserId is
// the per-thread key) so no old thread can resolve after disconnect. The
// EmailAccount credentials row is deleted separately by the route.
export const unlinkEmailByCruxUser = async (cruxUserId: string): Promise<boolean> => {
  const result = await prisma.channelLink.deleteMany({
    where: { channelType: 'email', cruxUserId },
  });
  return result.count > 0;
};

export const createTelegramAuthToken = async (telegramUserId: string, displayName: string): Promise<TelegramLink> => {
  const token = generateLinkToken();
  const row = await prisma.channelLink.create({
    data: {
      channelType: 'telegram',
      channelUserId: `${PENDING_PREFIX}${token}`,
      displayName,
      status: 'pending_auth',
      sessionId: telegramUserId,
    },
  });
  return toTelegramLink(row);
};

export const completeTelegramAuthToken = async (
  linkToken: string,
  telegramUserId: string,
  userId: string,
  _email: string | null,
): Promise<TelegramLink | undefined> => {
  try {
    const pending = await prisma.channelLink.findUnique({
      where: { channelType_channelUserId: { channelType: 'telegram', channelUserId: `${PENDING_PREFIX}${linkToken}` } },
    });
    if (!pending || pending.status !== 'pending_auth') return undefined;

    // Same status + TTL guard as completeDiscordLink, so the auth token can't
    // re-bind indefinitely even if the caller doesn't pre-check.
    const age = Date.now() - new Date(pending.createdAt).getTime();
    if (age > 10 * 60 * 1000) {
      await prisma.channelLink.delete({ where: { id: pending.id } });
      return undefined;
    }

    await prisma.channelLink.delete({ where: { id: pending.id } });

    const row = await prisma.channelLink.upsert({
      where: { channelType_channelUserId: { channelType: 'telegram', channelUserId: telegramUserId } },
      create: { channelType: 'telegram', channelUserId: telegramUserId, displayName: pending.displayName, cruxUserId: userId, status: 'approved' },
      update: { cruxUserId: userId, status: 'approved', lastMessageAt: new Date() },
    });

    telegramLinkCache.delete(telegramUserId);

    return {
      linkToken,
      userId: row.cruxUserId,
      telegramUserId: row.channelUserId,
      telegramDisplayName: row.displayName,
      status: 'linked',
      createdAt: row.createdAt.toISOString(),
      linkedAt: row.lastMessageAt.toISOString(),
    };
  } catch {
    return undefined;
  }
};

// ============================================
// Discord Link Functions (uses ChannelLink model)
// ============================================

const discordLinkCache = new Map<string, { result: DiscordLink | null; expiresAt: number }>();

export const getLinkedDiscordUser = async (discordUserId: string): Promise<DiscordLink | null> => {
  const cached = discordLinkCache.get(discordUserId);
  if (cached && cached.expiresAt > Date.now()) return cached.result;

  const row = await prisma.channelLink.findUnique({
    where: { channelType_channelUserId: { channelType: 'discord', channelUserId: discordUserId } },
  });
  if (!row || row.status !== 'approved' || !row.cruxUserId) {
    discordLinkCache.set(discordUserId, { result: null, expiresAt: Date.now() + 30000 });
    return null;
  }
  const result: DiscordLink = {
    id: row.id, discordUserId: row.channelUserId, displayName: row.displayName,
    cruxUserId: row.cruxUserId, status: row.status, createdAt: row.createdAt.toISOString(),
  };
  discordLinkCache.set(discordUserId, { result, expiresAt: Date.now() + 30000 });
  return result;
};

export const getLinkedDiscordByCruxUser = async (cruxUserId: string): Promise<DiscordLink | null> => {
  const row = await prisma.channelLink.findFirst({
    where: { channelType: 'discord', cruxUserId, status: 'approved' },
  });
  if (!row) return null;
  return {
    id: row.id, discordUserId: row.channelUserId, displayName: row.displayName,
    cruxUserId: row.cruxUserId, status: row.status, createdAt: row.createdAt.toISOString(),
  };
};

export const createDiscordLink = async (userId: string): Promise<{ linkToken: string }> => {
  const linkToken = generateLinkToken();
  await prisma.channelLink.upsert({
    where: { channelType_channelUserId: { channelType: 'discord', channelUserId: `pending:${linkToken}` } },
    create: { channelType: 'discord', channelUserId: `pending:${linkToken}`, cruxUserId: userId, status: 'pending' },
    update: {},
  });
  return { linkToken };
};

export const completeDiscordLink = async (
  linkToken: string, discordUserId: string, displayName: string,
): Promise<DiscordLink | null> => {
  const pending = await prisma.channelLink.findUnique({
    where: { channelType_channelUserId: { channelType: 'discord', channelUserId: `pending:${linkToken}` } },
  });
  if (!pending || pending.status !== 'verified') return null;

  const age = Date.now() - new Date(pending.createdAt).getTime();
  if (age > 10 * 60 * 1000) {
    await prisma.channelLink.delete({ where: { id: pending.id } });
    return null;
  }

  await prisma.channelLink.delete({ where: { id: pending.id } });

  const row = await prisma.channelLink.upsert({
    where: { channelType_channelUserId: { channelType: 'discord', channelUserId: discordUserId } },
    create: { channelType: 'discord', channelUserId: discordUserId, displayName, cruxUserId: pending.cruxUserId, status: 'approved' },
    update: { displayName, cruxUserId: pending.cruxUserId, status: 'approved', lastMessageAt: new Date() },
  });

  return {
    id: row.id, discordUserId: row.channelUserId, displayName: row.displayName,
    cruxUserId: row.cruxUserId, status: row.status, createdAt: row.createdAt.toISOString(),
  };
};

export const unlinkDiscordByCruxUser = async (cruxUserId: string): Promise<boolean> => {
  // Mirror the telegram path: discordLinkCache is keyed by discordUserId, so a
  // delete-by-cruxUserId leaves the per-discord-user cache entry alive for up
  // to 30s and the bot keeps replying after the user clicks Disconnect.
  const rows = await prisma.channelLink.findMany({
    where: { channelType: 'discord', cruxUserId },
    select: { channelUserId: true },
  });
  for (const r of rows) {
    if (r.channelUserId && !r.channelUserId.startsWith('pending:')) {
      discordLinkCache.delete(r.channelUserId);
    }
  }
  const result = await prisma.channelLink.deleteMany({ where: { channelType: 'discord', cruxUserId } });
  return result.count > 0;
};

export const unlinkDiscordByDiscordUser = async (discordUserId: string): Promise<boolean> => {
  discordLinkCache.delete(discordUserId);
  const result = await prisma.channelLink.deleteMany({ where: { channelType: 'discord', channelUserId: discordUserId, status: 'approved' } });
  return result.count > 0;
};
