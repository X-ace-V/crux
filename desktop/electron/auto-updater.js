// electron/auto-updater.js
// Background auto-update for packaged builds with a renderer-driven
// "Restart to update" pill (VSCode-style). Replaces the prior silent flow.
//
// Behavior:
//   1. On launch, check GitHub Releases for a newer version.
//   2. If newer found, download in background.
//   3. When `update-downloaded` fires, notify the renderer so it can show
//      a TitleBar pill. The user clicks it → quitAndInstallNow() → installer
//      replaces the binary and relaunches with the new version.
//   4. Re-check every 4 hours while the app stays open.
//   5. If the user never clicks the pill, electron-updater still installs
//      on a real `app.quit()` (autoInstallOnAppQuit = true).
//
// Disabled in dev (app.isPackaged is false).

import electronUpdater from 'electron-updater';
import { app } from 'electron';

const { autoUpdater } = electronUpdater;

const FOUR_HOURS_MS = 4 * 60 * 60 * 1000;

let intervalHandle = null;
let getMainWindowFn = () => null;

const sendToRenderer = (channel, payload) => {
  try {
    const win = getMainWindowFn();
    if (win && !win.isDestroyed()) {
      win.webContents.send(channel, payload);
    }
  } catch { /* renderer may not be alive yet — safe to skip */ }
};

export const startAutoUpdater = ({ getMainWindow } = {}) => {
  if (!app.isPackaged) return;

  if (typeof getMainWindow === 'function') {
    getMainWindowFn = getMainWindow;
  }

  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.autoRunAppAfterInstall = true;

  // Forward lifecycle events to the renderer so it can render a pill /
  // progress UI. Errors stay silent — failed checks shouldn't disturb the user.
  autoUpdater.on('error', () => { /* silent */ });
  autoUpdater.on('checking-for-update', () => { /* silent */ });
  autoUpdater.on('update-available', (info) => {
    sendToRenderer('update-available', { version: info?.version || null });
  });
  autoUpdater.on('update-not-available', () => { /* silent */ });
  autoUpdater.on('download-progress', (progress) => {
    sendToRenderer('update-download-progress', {
      percent: typeof progress?.percent === 'number' ? progress.percent : 0,
    });
  });
  autoUpdater.on('update-downloaded', (info) => {
    sendToRenderer('update-downloaded', { version: info?.version || null });
  });

  setTimeout(() => {
    autoUpdater.checkForUpdates().catch(() => { /* silent */ });
  }, 30_000);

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

/**
 * Force install + relaunch right now. Bypasses the tray-keep-alive close
 * handler by setting app.isQuitting first. Called when the user clicks the
 * "Restart to update" pill.
 */
export const quitAndInstallNow = () => {
  try {
    app.isQuitting = true;
    autoUpdater.quitAndInstall(true, true);
  } catch (err) {
    console.warn('[auto-updater] quitAndInstall failed:', err?.message || err);
  }
};
