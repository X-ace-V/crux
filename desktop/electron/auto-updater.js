// electron/auto-updater.js
// Silent background auto-update for packaged builds.
//
// Behavior:
//   1. On launch, check GitHub Releases for a newer version.
//   2. If newer found, download in background — no UI, no prompt.
//   3. When the user quits the app naturally, NSIS installer runs and replaces
//      the old version. Next launch is the new version.
//   4. Re-check every 4 hours while the app stays open.
//
// Disabled in dev (app.isPackaged is false).
//
// Mac caveat: macOS Gatekeeper blocks installation of unsigned auto-updates.
// Mac users will keep whatever version they originally installed until the
// app is signed + notarized. Same code path runs on Mac — it just silently
// fails at the OS level. No user-visible error.

import electronUpdater from 'electron-updater';
import { app } from 'electron';

const { autoUpdater } = electronUpdater;

const FOUR_HOURS_MS = 4 * 60 * 60 * 1000;

let intervalHandle = null;

export const startAutoUpdater = () => {
  // Auto-update only makes sense for installed builds. In dev we run from
  // source via electron:dev — no installer to update.
  if (!app.isPackaged) return;

  // Download in background; install when the user quits the app.
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;

  // Disable any built-in update notifications electron-updater might show.
  // Users should never see a prompt — updates apply silently on quit.
  autoUpdater.autoRunAppAfterInstall = true;

  // Suppress all event errors — we don't want to log them (logs are stripped),
  // and we don't want to surface them to users (they don't need to know an
  // update attempt failed; the next check will retry).
  autoUpdater.on('error', () => { /* silent */ });
  autoUpdater.on('checking-for-update', () => { /* silent */ });
  autoUpdater.on('update-available', () => { /* silent */ });
  autoUpdater.on('update-not-available', () => { /* silent */ });
  autoUpdater.on('download-progress', () => { /* silent */ });
  autoUpdater.on('update-downloaded', () => { /* silent — installs on quit */ });

  // First check shortly after launch so the backend has time to settle.
  setTimeout(() => {
    autoUpdater.checkForUpdates().catch(() => { /* silent */ });
  }, 30_000);

  // Periodic check while the app is open.
  intervalHandle = setInterval(() => {
    autoUpdater.checkForUpdates().catch(() => { /* silent */ });
  }, FOUR_HOURS_MS);
};

export const stopAutoUpdater = () => {
  if (intervalHandle) {
    clearInterval(intervalHandle);
    intervalHandle = null;
  }
};
