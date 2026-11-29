// services/storage.ts
// Self-healing storage utilities for Crux data directory

import fs from 'fs';
import path from 'path';
import {
  CRUX_DATA_DIR,
  getUserPaths,
} from '../../config.js';
import { createLogger } from '../../utils/logger.js';

const log = createLogger('STORAGE');

/**
 * Ensure the parent directory of a file path exists.
 * Creates it recursively if missing.
 */
export const ensureParentDir = (filePath: string): void => {
  const dir = path.dirname(filePath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  }
};

/**
 * Ensure the root Crux data directory exists (just the root, no subdirs).
 * Called once at startup so that per-user dirs can be created inside it.
 */
export const ensureCruxRootDir = (): void => {
  if (!fs.existsSync(CRUX_DATA_DIR)) {
    fs.mkdirSync(CRUX_DATA_DIR, { recursive: true, mode: 0o700 });
    log.info(`Created Crux root: ${CRUX_DATA_DIR}`);
  }
  restrictDataDirPermissions(CRUX_DATA_DIR);
};

// Older builds left the data root, user folders and their files (crux.db,
// custom-mcps.json, ...) at the umask default (0755/0644): readable by other
// local accounts. Owner-only from now on: dirs 0700, top-level files 0600.
export const restrictDataDirPermissions = (root: string): void => {
  const chmod = (p: string, mode: number) => {
    try { fs.chmodSync(p, mode); } catch (err) { log.warn(`chmod ${mode.toString(8)} failed for ${path.basename(p)}:`, err); }
  };
  chmod(root, 0o700);
  for (const top of fs.readdirSync(root, { withFileTypes: true })) {
    const topPath = path.join(root, top.name);
    if (top.isFile()) { chmod(topPath, 0o600); continue; }
    if (!top.isDirectory()) continue;
    chmod(topPath, 0o700);
    for (const entry of fs.readdirSync(topPath, { withFileTypes: true })) {
      if (entry.isFile()) chmod(path.join(topPath, entry.name), 0o600);
    }
  }
};

/**
 * Ensure per-user data directory and all standard subdirectories exist.
 * Called on user sign-in / start-session. Idempotent.
 */
export const ensureUserDataDir = (username: string): void => {
  const paths = getUserPaths(username);
  const dirs = [
    paths.userDir,
    paths.sandboxesDir,
    paths.uploadsPath,
    paths.skillsStorePath,
    paths.channelsDir,
    paths.whatsappAuthDir,
  ];

  for (const dir of dirs) {
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    }
  }
  log.debug(`Ensured user directory: ${paths.userDir}`);
};

/**
 * Safely read a JSON file with a fallback default value.
 * If the file is missing, corrupt, or the directory is gone, returns defaultValue.
 * Never throws.
 */
export const safeReadJSON = <T>(filePath: string, defaultValue: T): T => {
  try {
    ensureParentDir(filePath);
    if (!fs.existsSync(filePath)) return defaultValue;
    const raw = fs.readFileSync(filePath, 'utf-8');
    return JSON.parse(raw) as T;
  } catch (err) {
    log.warn(`Failed to read ${filePath}, using default:`, err);
    return defaultValue;
  }
};

/**
 * Safely write a JSON file.
 * Recreates the parent directory if it was deleted.
 * Never throws.
 */
/** Atomic JSON write that throws on failure (safeWriteJSON logs and swallows). */
export const writeJSONAtomic = (filePath: string, data: any, mode = 0o600): void => {
  ensureParentDir(filePath);
  // Write to a temp file in the same directory, then atomically rename over
  // the target so a crash mid-write can never leave a partial file.
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), { mode });
  try {
    fs.renameSync(tmpPath, filePath);
  } catch (renameErr) {
    // Rename failed after the temp file was written — best-effort clean up
    // the orphan so failures don't litter .tmp files next to the target.
    try { fs.unlinkSync(tmpPath); } catch { /* already gone */ }
    throw renameErr;
  }
};

export const safeWriteJSON = (filePath: string, data: any): void => {
  try {
    writeJSONAtomic(filePath, data);
  } catch (err) {
    log.error(`Failed to write ${filePath}:`, err);
  }
};
