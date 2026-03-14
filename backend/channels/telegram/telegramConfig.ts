// channels/telegram/telegramConfig.ts
// Persists the Telegram user-client session config to disk.

import { TELEGRAM_CONFIG_PATH } from '../../config.js';
import { safeReadJSON, safeWriteJSON } from '../../services/storage/storage.js';

export interface TelegramConfig {
  sessionString: string;
  cruxGroupId: string;
  cruxGroupAccessHash: string;
  userId: string;
  displayName: string;
}

const DEFAULT_CONFIG: TelegramConfig = {
  sessionString: '',
  cruxGroupId: '',
  cruxGroupAccessHash: '',
  userId: '',
  displayName: '',
};

export const loadTelegramConfig = (): TelegramConfig =>
  safeReadJSON<TelegramConfig>(TELEGRAM_CONFIG_PATH, DEFAULT_CONFIG);

export const saveTelegramConfig = (config: TelegramConfig): void =>
  safeWriteJSON(TELEGRAM_CONFIG_PATH, config);

export const clearTelegramConfig = (): void =>
  safeWriteJSON(TELEGRAM_CONFIG_PATH, DEFAULT_CONFIG);
