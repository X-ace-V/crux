// channels/telegram/telegramConfig.ts

import { getUserPaths } from '../../config.js';
import { encrypt, decrypt } from '../../lib/encryption.js';
import { safeReadJSON, safeWriteJSON } from '../../services/storage/storage.js';
import type { TelegramConfig } from '../../types/channel.js';

export type { TelegramConfig };

const DEFAULT_CONFIG: TelegramConfig = {
  botToken: '',
  botUsername: '',
};

// ── Bot token at-rest encryption (AES-256-GCM via lib/encryption) ──

/** Encrypt the bot token for storage; empty tokens are left as-is. */
const encryptBotToken = (token: string): string => {
  if (!token) return token;
  try {
    return encrypt(token);
  } catch {
    return token;
  }
};

/**
 * Decrypt a stored bot token. Read-back compatibility: pre-encryption configs
 * hold plaintext tokens, so if the value isn't in the "iv:tag:ciphertext"
 * format we fall back to treating it as plaintext (it gets re-encrypted on next save).
 */
const decryptBotToken = (token: string): string => {
  if (!token || token.split(':').length !== 3) return token;
  try {
    return decrypt(token);
  } catch {
    return token;
  }
};

export const loadTelegramConfig = (username: string): TelegramConfig => {
  const config = safeReadJSON<TelegramConfig>(getUserPaths(username).telegramConfigPath, DEFAULT_CONFIG);
  return { ...config, botToken: decryptBotToken(config.botToken) };
};

export const saveTelegramConfig = (username: string, config: TelegramConfig): void =>
  safeWriteJSON(getUserPaths(username).telegramConfigPath, {
    ...config,
    botToken: encryptBotToken(config.botToken),
  });

export const clearTelegramConfig = (username: string): void =>
  safeWriteJSON(getUserPaths(username).telegramConfigPath, DEFAULT_CONFIG);
