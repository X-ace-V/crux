// services/storage.ts
// Self-healing storage utilities for Crux data directory

import fs from 'fs';
import path from 'path';
import {
  CRUX_DATA_DIR,
  SANDBOXES_DIR,
  UPLOADS_PATH,
  SKILLS_STORE_PATH,
  DAILY_SUMMARIES_DIR,
  PROFILES_DIR,
  CHANNELS_DIR,
  WHATSAPP_AUTH_DIR,
} from '../../config.js';

/**
 * Ensure the parent directory of a file path exists.
 * Creates it recursively if missing.
 */
export const ensureParentDir = (filePath: string): void => {
  const dir = path.dirname(filePath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
};

/**
 * Ensure the Crux data directory and all standard subdirectories exist.
 * Idempotent — safe to call multiple times.
 */
export const ensureCruxDataDir = (): void => {
  const dirs = [
    CRUX_DATA_DIR,
    SANDBOXES_DIR,
    UPLOADS_PATH,
    SKILLS_STORE_PATH,
    DAILY_SUMMARIES_DIR,
    PROFILES_DIR,
    CHANNELS_DIR,
    WHATSAPP_AUTH_DIR,
  ];

  for (const dir of dirs) {
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
      console.log(`[STORAGE] Created directory: ${dir}`);
    }
  }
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
    console.warn(`[STORAGE] Failed to read ${filePath}, using default:`, err);
    return defaultValue;
  }
};

/**
 * Safely write a JSON file.
 * Recreates the parent directory if it was deleted.
 * Never throws.
 */
export const safeWriteJSON = (filePath: string, data: any): void => {
  try {
    ensureParentDir(filePath);
    fs.writeFileSync(filePath, JSON.stringify(data, null, 2));
  } catch (err) {
    console.error(`[STORAGE] Failed to write ${filePath}:`, err);
  }
};
