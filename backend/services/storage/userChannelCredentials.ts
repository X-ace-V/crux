// services/storage/userChannelCredentials.ts
// Per-Crux-user Telegram/Discord bot tokens. Lives in hosted Postgres so the
// hosted backend can resurrect each user's adapter at boot. Tokens are
// AES-GCM encrypted with the per-install ENCRYPTION_KEY (same envelope as
// MCP connector tokens).

import { prisma } from '../../lib/prisma.js';
import { encrypt, decrypt } from '../../lib/encryption.js';
import { createLogger } from '../../utils/logger.js';

const log = createLogger('USER_CHAN_CRED');

export type StoredChannelType = 'telegram' | 'discord';

export interface UserChannelCredentialRow {
  cruxUserId: string;
  channelType: StoredChannelType;
  botToken: string;
  botUsername: string | null;
  connected: boolean;
}

const safeEncrypt = (token: string): string | null => {
  try {
    return encrypt(token);
  } catch (err) {
    log.error('Failed to encrypt bot token:', (err as Error)?.message);
    return null;
  }
};

const safeDecrypt = (blob: string): string | null => {
  try {
    return decrypt(blob);
  } catch (err) {
    log.error('Failed to decrypt bot token:', (err as Error)?.message);
    return null;
  }
};

export const saveUserChannelCredentials = async (
  cruxUserId: string,
  channelType: StoredChannelType,
  botToken: string,
  botUsername?: string | null,
): Promise<void> => {
  const enc = safeEncrypt(botToken);
  if (!enc) throw new Error('Failed to encrypt bot token');
  await prisma.userChannelCredentials.upsert({
    where: { cruxUserId_channelType: { cruxUserId, channelType } },
    create: {
      cruxUserId,
      channelType,
      botTokenEnc: enc,
      botUsername: botUsername ?? null,
      connected: false,
    },
    update: {
      botTokenEnc: enc,
      botUsername: botUsername ?? undefined,
    },
  });
};

export const getUserChannelCredentials = async (
  cruxUserId: string,
  channelType: StoredChannelType,
): Promise<UserChannelCredentialRow | null> => {
  const row = await prisma.userChannelCredentials.findUnique({
    where: { cruxUserId_channelType: { cruxUserId, channelType } },
  });
  if (!row) return null;
  const decrypted = safeDecrypt(row.botTokenEnc);
  if (!decrypted) return null;
  return {
    cruxUserId: row.cruxUserId,
    channelType: row.channelType as StoredChannelType,
    botToken: decrypted,
    botUsername: row.botUsername,
    connected: row.connected,
  };
};

export const markUserChannelConnected = async (
  cruxUserId: string,
  channelType: StoredChannelType,
  botUsername: string | null,
  connected: boolean,
): Promise<void> => {
  await prisma.userChannelCredentials.updateMany({
    where: { cruxUserId, channelType },
    data: { connected, botUsername: botUsername ?? undefined },
  });
};

export const deleteUserChannelCredentials = async (
  cruxUserId: string,
  channelType: StoredChannelType,
): Promise<void> => {
  await prisma.userChannelCredentials.deleteMany({
    where: { cruxUserId, channelType },
  });
};

// Returns every user whose stored row is marked connected — used at boot to
// lazily resurrect adapters for users who were connected at last shutdown.
export const listConnectedUsers = async (
  channelType: StoredChannelType,
): Promise<UserChannelCredentialRow[]> => {
  const rows = await prisma.userChannelCredentials.findMany({
    where: { channelType, connected: true },
  });
  const out: UserChannelCredentialRow[] = [];
  for (const row of rows) {
    const decrypted = safeDecrypt(row.botTokenEnc);
    if (!decrypted) continue;
    out.push({
      cruxUserId: row.cruxUserId,
      channelType: row.channelType as StoredChannelType,
      botToken: decrypted,
      botUsername: row.botUsername,
      connected: row.connected,
    });
  }
  return out;
};
