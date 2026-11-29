// electron/preferences.js
// Tiny JSON store for main-process-side preferences. Lives at
// userData/preferences.json. The renderer can't reach this directly — it
// goes through IPC handlers in main.js — so it's safe to keep "operational"
// settings (tray + global shortcut + login item) here without exposing the
// raw file shape to web code.
//
// First-read default: if the file doesn't exist (fresh install OR any
// pre-background-mode 0.0.x build that never wrote it), we treat
// `backgroundMode` as TRUE. Matches the Raycast / ChatGPT desktop pattern:
// install + open once, then the shortcut works forever after.

import fs from 'fs';
import path from 'path';
import { app } from 'electron';

const FILE_NAME = 'preferences.json';

const filePath = () => path.join(app.getPath('userData'), FILE_NAME);

const DEFAULTS = Object.freeze({
  backgroundMode: true,
  autoUpdateChecks: true,
});

const readAll = () => {
  try {
    const raw = fs.readFileSync(filePath(), 'utf-8');
    const parsed = JSON.parse(raw);
    return { ...DEFAULTS, ...parsed };
  } catch {
    // File missing or unparseable — first run / corruption. Fall back to
    // defaults; the next write recreates a clean file.
    return { ...DEFAULTS };
  }
};

const writeAll = (data) => {
  try {
    fs.mkdirSync(path.dirname(filePath()), { recursive: true });
    fs.writeFileSync(filePath(), JSON.stringify(data, null, 2), 'utf-8');
    return true;
  } catch (err) {
    console.warn('[preferences] write failed:', err?.message || err);
    return false;
  }
};

export const getBackgroundMode = () => !!readAll().backgroundMode;

export const setBackgroundMode = (enabled) => {
  const next = { ...readAll(), backgroundMode: !!enabled };
  return writeAll(next);
};

// Background update checks against GitHub Releases (Settings → General).
// Default on; a manual "Check for updates" still works when off.
export const getAutoUpdateChecks = () => readAll().autoUpdateChecks !== false;

export const setAutoUpdateChecks = (enabled) => {
  const next = { ...readAll(), autoUpdateChecks: !!enabled };
  return writeAll(next);
};

// One-time intro video gate. Defaults to FALSE (not seen) on a fresh install,
// so the very first launch plays the intro. Once the renderer reports the
// video finished (or was skipped) we persist `true` here and it never plays
// again — surviving every cold start because it lives in preferences.json.
export const getIntroSeen = () => !!readAll().introSeen;

export const setIntroSeen = (seen) => {
  const next = { ...readAll(), introSeen: !!seen };
  return writeAll(next);
};

// Version stamp of the previous run, used to detect "this launch is the first
// one after an update" (main.js compares it to app.getVersion() at boot and
// surfaces a post-update toast + update-log entry on mismatch). Null on a
// fresh install or any build that predates the stamp.
export const getLastRunVersion = () => readAll().lastRunVersion || null;

export const setLastRunVersion = (version) => {
  const next = { ...readAll(), lastRunVersion: String(version) };
  return writeAll(next);
};
