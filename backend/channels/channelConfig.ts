// channels/channelConfig.ts
// Per-channel settings in <user dir>/channels/<channel>-config.json. Secrets (bot
// tokens, mailbox passwords) are one AES-256-GCM blob (lib/encryption); the rest
// is plain JSON the desktop status view can show.

import fs from 'fs';
import path from 'path';
import { getUserPaths } from '../config.js';
import { encrypt, decrypt } from '../lib/encryption.js';
import { safeReadJSON, writeJSONAtomic } from '../services/storage/storage.js';
import { getLocalIdentity } from '../auth/localTokenValidator.js';
import type { ChannelType } from '../types/channel.js';
import { createLogger } from '../utils/logger.js';

const log = createLogger('CHANNEL');

export interface StoredChannelConfig<P, S> {
  pub: P;
  secrets: S;
}

interface OnDisk<P> {
  pub?: P;
  secretsEnc?: string;
}

// Throws on failure, so callers never report "saved" / "deleted" when the disk says otherwise.
// Owner-only: the dir is 0700 and each file 0600.
export const writeOwnerOnlyJSON = (file: string, data: unknown): void => {
  const dir = path.dirname(file);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  fs.chmodSync(dir, 0o700);
  writeJSONAtomic(file, data, 0o600);
};

/** A file in the user's channels dir (0700). */
export const channelFilePath = (name: string): string =>
  path.join(getUserPaths(getLocalIdentity().slug).channelsDir, name);

export const channelConfigPath = (channel: ChannelType): string => channelFilePath(`${channel}-config.json`);

/** null when not configured, or when the file predates this format / can't be decrypted. */
export const loadChannelConfig = <P, S>(channel: ChannelType): StoredChannelConfig<P, S> | null => {
  const disk = safeReadJSON<OnDisk<P>>(channelConfigPath(channel), {});
  if (!disk.pub || !disk.secretsEnc) return null;
  try {
    return { pub: disk.pub, secrets: JSON.parse(decrypt(disk.secretsEnc)) as S };
  } catch (err) {
    log.warn(`${channel} config could not be decrypted; treating it as not configured`);
    return null;
  }
};

/** Throws if encryption fails: a secret is never written in plaintext. */
export const saveChannelConfig = <P, S>(channel: ChannelType, cfg: StoredChannelConfig<P, S>): void => {
  writeOwnerOnlyJSON(channelConfigPath(channel), { pub: cfg.pub, secretsEnc: encrypt(JSON.stringify(cfg.secrets)) });
};

export const updateChannelPub = <P>(channel: ChannelType, patch: Partial<P>): void => {
  const disk = safeReadJSON<OnDisk<P>>(channelConfigPath(channel), {});
  if (!disk.pub || !disk.secretsEnc) return;
  writeOwnerOnlyJSON(channelConfigPath(channel), { ...disk, pub: { ...disk.pub, ...patch } });
};

export const clearChannelConfig = (channel: ChannelType): void => {
  writeOwnerOnlyJSON(channelConfigPath(channel), {});
};
