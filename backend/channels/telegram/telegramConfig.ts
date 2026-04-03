// channels/telegram/telegramConfig.ts

import { getUserPaths } from '../../config.js';
import { safeReadJSON, safeWriteJSON } from '../../services/storage/storage.js';
import type { TelegramConfig } from '../../types/channel.js';

export type { TelegramConfig };

const DEFAULT_CONFIG: TelegramConfig = {
  botToken: '',
  botUsername: '',
};

export const loadTelegramConfig = (username: string): TelegramConfig =>
  safeReadJSON<TelegramConfig>(getUserPaths(username).telegramConfigPath, DEFAULT_CONFIG);

export const saveTelegramConfig = (username: string, config: TelegramConfig): void =>
  safeWriteJSON(getUserPaths(username).telegramConfigPath, config);

export const clearTelegramConfig = (username: string): void =>
  safeWriteJSON(getUserPaths(username).telegramConfigPath, DEFAULT_CONFIG);
