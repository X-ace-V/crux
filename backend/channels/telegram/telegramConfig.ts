// channels/telegram/telegramConfig.ts
// Persists the Telegram bot token to disk so it survives server restarts.

import { TELEGRAM_CONFIG_PATH } from '../../config.js';
import { safeReadJSON, safeWriteJSON } from '../../services/storage/storage.js';

interface TelegramConfig {
  botToken: string;
}

const DEFAULT_CONFIG: TelegramConfig = { botToken: '' };

export const loadTelegramConfig = (): TelegramConfig =>
  safeReadJSON<TelegramConfig>(TELEGRAM_CONFIG_PATH, DEFAULT_CONFIG);

export const saveTelegramConfig = (config: TelegramConfig): void =>
  safeWriteJSON(TELEGRAM_CONFIG_PATH, config);

export const clearTelegramConfig = (): void =>
  safeWriteJSON(TELEGRAM_CONFIG_PATH, DEFAULT_CONFIG);
