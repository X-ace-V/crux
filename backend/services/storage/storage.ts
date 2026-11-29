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
  removeLegacyFiles(CRUX_DATA_DIR);
};

// Leftovers of removed features: the old analytics forwarder's offline queue (never sent
// any more) and the HMAC .sig files of the old dev AX helper.
const removeLegacyFiles = (root: string): void => {
  const files = [path.join(root, 'analytics-queue.jsonl')];
  const bin = path.join(root, '.system', 'bin');
  try { for (const f of fs.readdirSync(bin)) if (f.endsWith('.sig')) files.push(path.join(bin, f)); } catch { /* no bin dir */ }
  for (const f of files) {
    try { fs.rmSync(f, { force: true }); } catch (err) { log.warn(`could not remove ${path.basename(f)}:`, err); }
  }
};

// Older builds left the data dir at the umask default (0755/0644): readable by other local
// accounts. Strip group/other bits from everything under it (owner bits, incl. exec, kept).
// shortcut: bounded walk (depth 8, 50k entries, skips node_modules/.git, never follows
// symlinks); anything past the bound stays as is but sits behind 0700 dirs.
const PERMS_SKIP_DIRS = new Set(['node_modules', '.git']);
export const restrictDataDirPermissions = (root: string): void => {
  let budget = 50_000;
  const restrict = (p: string) => {
    try {
      const mode = fs.lstatSync(p).mode & 0o777;
      if (mode & 0o077) fs.chmodSync(p, mode & 0o700);
    } catch (err) { log.warn(`chmod failed for ${path.basename(p)}:`, err); }
  };
  const walk = (dir: string, depth: number) => {
    let entries: fs.Dirent[];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      if (budget-- <= 0) return;
      const p = path.join(dir, entry.name);
      if (entry.isFile()) restrict(p);
      else if (entry.isDirectory()) {
        restrict(p);
        if (depth < 8 && !PERMS_SKIP_DIRS.has(entry.name)) walk(p, depth + 1);
      }
    }
  };
  restrict(root);
  walk(root, 1);
  if (budget <= 0) log.warn('Data dir permission fix stopped at its entry limit');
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
