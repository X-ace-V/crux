// channels/discord/discordConfig.ts

import { getUserPaths } from '../../config.js';
import { safeReadJSON, safeWriteJSON } from '../../services/storage/storage.js';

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

export const loadDiscordConfig = (username: string): DiscordConfig =>
  safeReadJSON<DiscordConfig>(getUserPaths(username).discordConfigPath, DEFAULT_CONFIG);

export const saveDiscordConfig = (username: string, config: DiscordConfig): void =>
  safeWriteJSON(getUserPaths(username).discordConfigPath, config);

export const clearDiscordConfig = (username: string): void =>
  safeWriteJSON(getUserPaths(username).discordConfigPath, DEFAULT_CONFIG);
