// channels/discord/discordConfig.ts

import { getUserPaths } from '../../config.js';
import { encrypt, decrypt } from '../../lib/encryption.js';
import { safeReadJSON, safeWriteJSON } from '../../services/storage/storage.js';
import type { DiscordConfig } from '../../types/channel.js';

export type { DiscordConfig };

const DEFAULT_CONFIG: DiscordConfig = {
  botToken: '',
  botUsername: '',
  botId: '',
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

export const loadDiscordConfig = (username: string): DiscordConfig => {
  const config = safeReadJSON<DiscordConfig>(getUserPaths(username).discordConfigPath, DEFAULT_CONFIG);
  return { ...config, botToken: decryptBotToken(config.botToken) };
};

export const saveDiscordConfig = (username: string, config: DiscordConfig): void =>
  safeWriteJSON(getUserPaths(username).discordConfigPath, {
    ...config,
    botToken: encryptBotToken(config.botToken),
  });

export const clearDiscordConfig = (username: string): void =>
  safeWriteJSON(getUserPaths(username).discordConfigPath, DEFAULT_CONFIG);
