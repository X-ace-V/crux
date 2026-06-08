// services/storage/emailAccounts.ts
// Per-Crux-user EMAIL channel credentials (BYOK). Lives in hosted Postgres so
// the hosted backend can resurrect each user's IMAP listener at boot. The
// mailbox secret (password / app-password) is AES-256-GCM encrypted with the
// per-install ENCRYPTION_KEY — same envelope as Telegram/Discord bot tokens.
//
// Mirrors services/storage/userChannelCredentials.ts; email gets its own table
// (EmailAccount) because it needs far more fields than a single bot token.

import crypto from 'crypto';
import { prisma } from '../../lib/prisma.js';
import { encrypt, decrypt } from '../../lib/encryption.js';
import { createLogger } from '../../utils/logger.js';

const log = createLogger('EMAIL_ACCT');

export interface EmailAccountInput {
  agentAddress: string;
  ownerAddress: string;
  imapHost: string;
  imapPort: number;
  smtpHost: string;
  smtpPort: number;
  secret: string; // plaintext mailbox password / app-password
}

// What the EmailService needs to run. Secret is decrypted on read.
export interface EmailAccountRow {
  cruxUserId: string;
  agentAddress: string;
  ownerAddress: string;
  imapHost: string;
  imapPort: number;
  smtpHost: string;
  smtpPort: number;
  secret: string;
  verified: boolean;
  connected: boolean;
  lastSeenUid: number;
}

const safeEncrypt = (value: string): string | null => {
  try {
    return encrypt(value);
  } catch (err) {
    log.error('Failed to encrypt mailbox secret:', (err as Error)?.message);
    return null;
  }
};

const safeDecrypt = (blob: string): string | null => {
  try {
    return decrypt(blob);
  } catch (err) {
    log.error('Failed to decrypt mailbox secret:', (err as Error)?.message);
    return null;
  }
};

/** sha256 hex of the one-time owner-address confirmation code. */
export const hashVerifyCode = (code: string): string =>
  crypto.createHash('sha256').update(code.trim()).digest('hex');

const toRow = (row: any): EmailAccountRow | null => {
  const secret = safeDecrypt(row.secretEnc);
  if (secret === null) return null;
  return {
    cruxUserId: row.cruxUserId,
    agentAddress: row.agentAddress,
    ownerAddress: row.ownerAddress,
    imapHost: row.imapHost,
    imapPort: row.imapPort,
    smtpHost: row.smtpHost,
    smtpPort: row.smtpPort,
    secret,
    verified: row.verified,
    connected: row.connected,
    lastSeenUid: row.lastSeenUid ?? 0,
  };
};

// Upsert the account in an unverified state and stamp a fresh confirmation
// code. Resets verified/connected because the credentials (and therefore the
// proof-of-control handshake) just changed.
export const saveEmailAccount = async (
  cruxUserId: string,
  input: EmailAccountInput,
  verifyCodeHash: string,
  verifyExpiresAt: Date,
): Promise<void> => {
  const enc = safeEncrypt(input.secret);
  if (!enc) throw new Error('Failed to encrypt mailbox secret');
  await prisma.emailAccount.upsert({
    where: { cruxUserId },
    create: {
      cruxUserId,
      agentAddress: input.agentAddress,
      ownerAddress: input.ownerAddress,
      imapHost: input.imapHost,
      imapPort: input.imapPort,
      smtpHost: input.smtpHost,
      smtpPort: input.smtpPort,
      secretEnc: enc,
      verified: false,
      connected: false,
      verifyCodeHash,
      verifyExpiresAt,
    },
    update: {
      agentAddress: input.agentAddress,
      ownerAddress: input.ownerAddress,
      imapHost: input.imapHost,
      imapPort: input.imapPort,
      smtpHost: input.smtpHost,
      smtpPort: input.smtpPort,
      secretEnc: enc,
      verified: false,
      connected: false,
      verifyCodeHash,
      verifyExpiresAt,
    },
  });
};

export const getEmailAccount = async (cruxUserId: string): Promise<EmailAccountRow | null> => {
  const row = await prisma.emailAccount.findUnique({ where: { cruxUserId } });
  return row ? toRow(row) : null;
};

// Non-sensitive view for status/link endpoints — never decrypts the secret.
export const getEmailAccountPublic = async (
  cruxUserId: string,
): Promise<{ agentAddress: string; ownerAddress: string; verified: boolean; connected: boolean } | null> => {
  return prisma.emailAccount.findUnique({
    where: { cruxUserId },
    select: { agentAddress: true, ownerAddress: true, verified: true, connected: true },
  });
};

// Returns the stored verify-code hash + expiry without decrypting the secret.
export const getEmailVerifyState = async (
  cruxUserId: string,
): Promise<{ verifyCodeHash: string | null; verifyExpiresAt: Date | null } | null> => {
  const row = await prisma.emailAccount.findUnique({
    where: { cruxUserId },
    select: { verifyCodeHash: true, verifyExpiresAt: true },
  });
  if (!row) return null;
  return { verifyCodeHash: row.verifyCodeHash, verifyExpiresAt: row.verifyExpiresAt };
};

export const markEmailVerified = async (cruxUserId: string): Promise<void> => {
  await prisma.emailAccount.update({
    where: { cruxUserId },
    data: { verified: true, verifyCodeHash: null, verifyExpiresAt: null },
  });
};

export const markEmailConnected = async (cruxUserId: string, connected: boolean): Promise<void> => {
  await prisma.emailAccount.updateMany({
    where: { cruxUserId },
    data: { connected },
  });
};

// Persist the IMAP UID high-watermark so a restart only fetches mail that
// arrived while the listener was down. updateMany so a missing row is a no-op.
export const updateEmailLastSeenUid = async (cruxUserId: string, uid: number): Promise<void> => {
  await prisma.emailAccount.updateMany({
    where: { cruxUserId },
    data: { lastSeenUid: uid },
  });
};

export const deleteEmailAccount = async (cruxUserId: string): Promise<void> => {
  await prisma.emailAccount.deleteMany({ where: { cruxUserId } });
};

// Every verified+connected account — used at boot to resurrect IMAP listeners.
export const listConnectedEmailAccounts = async (): Promise<EmailAccountRow[]> => {
  const rows = await prisma.emailAccount.findMany({
    where: { verified: true, connected: true },
  });
  const out: EmailAccountRow[] = [];
  for (const row of rows) {
    const decoded = toRow(row);
    if (decoded) out.push(decoded);
  }
  return out;
};
