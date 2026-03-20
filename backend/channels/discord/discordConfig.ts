// channels/discord/discordConfig.ts

import path from 'path';
import { CRUX_DATA_DIR } from '../../config.js';
import { safeReadJSON, safeWriteJSON } from '../../services/storage/storage.js';

const DISCORD_CONFIG_PATH = path.join(CRUX_DATA_DIR, 'discord-config.json');

export interface DiscordConfig {
  botToken: string;
  botUsername: string;
  botId: string;
}

const DEFAULT_CONFIG: DiscordConfig = {
  botToken: '',
  botUsername: '',
  botId: '',
};

export const loadDiscordConfig = (): DiscordConfig =>
  safeReadJSON<DiscordConfig>(DISCORD_CONFIG_PATH, DEFAULT_CONFIG);

export const saveDiscordConfig = (config: DiscordConfig): void =>
  safeWriteJSON(DISCORD_CONFIG_PATH, config);

export const clearDiscordConfig = (): void =>
  safeWriteJSON(DISCORD_CONFIG_PATH, DEFAULT_CONFIG);
