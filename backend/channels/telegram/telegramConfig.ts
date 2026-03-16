// channels/telegram/telegramConfig.ts

import { TELEGRAM_CONFIG_PATH } from '../../config.js';
import { safeReadJSON, safeWriteJSON } from '../../services/storage/storage.js';

export interface TelegramConfig {
  botToken: string;
  botUsername: string;
}

const DEFAULT_CONFIG: TelegramConfig = {
  botToken: '',
  botUsername: '',
};

export const loadTelegramConfig = (): TelegramConfig =>
  safeReadJSON<TelegramConfig>(TELEGRAM_CONFIG_PATH, DEFAULT_CONFIG);

export const saveTelegramConfig = (config: TelegramConfig): void =>
  safeWriteJSON(TELEGRAM_CONFIG_PATH, config);

export const clearTelegramConfig = (): void =>
  safeWriteJSON(TELEGRAM_CONFIG_PATH, DEFAULT_CONFIG);
