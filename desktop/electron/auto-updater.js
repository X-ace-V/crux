// electron/auto-updater.js
// Background auto-update for packaged builds with a renderer-driven
// "Restart to update" pill (VSCode-style). Replaces the prior silent flow.
//
// Behavior:
//   1. Shortly after launch, check GitHub Releases for a newer version.
//   2. If newer found, download in background. The renderer shows a
//      "Downloading update… N%" pill from the moment the update is detected.
//   3. When `update-downloaded` fires, the pill becomes "Restart to update".
//      Click → quitAndInstallNow() → installer replaces the binary and
//      relaunches with the new version.
//   4. Re-check every 4 hours while the app stays open.
//   5. If the user never clicks the pill, electron-updater still installs
//      on a real `app.quit()` (autoInstallOnAppQuit = true).
//
// Every lifecycle step is journaled to userData/update-log.jsonl (see
// update-log.js) so a broken feed or a silent install is diagnosable after
// the fact. The first launch after an install writes an `updated` entry
// (handled in main.js via preferences.lastRunVersion).
//
// Disabled in dev (app.isPackaged is false).

import electronUpdater from 'electron-updater';
import { app } from 'electron';
import { appendUpdateLog } from './update-log.js';
import { getAutoUpdateChecks } from './preferences.js';

const { autoUpdater } = electronUpdater;

const INITIAL_CHECK_DELAY_MS = 10_000;
const FOUR_HOURS_MS = 4 * 60 * 60 * 1000;

let intervalHandle = null;
let getMainWindowFn = () => null;
let downloadStartedAt = null;
let consecutiveErrors = 0;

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

  // Forward lifecycle events to the renderer (pill + progress UI) and journal
  // them. Errors never surface to the user, but they DO get logged with a
  // consecutive-failure count — a permanently failing feed (bad repo
  // visibility, deleted release, offline proxy) shows up as a growing streak.
  autoUpdater.on('error', (err) => {
    consecutiveErrors += 1;
    const message = err?.message || String(err);
    console.warn(`[auto-updater] check/download failed (streak ${consecutiveErrors}):`, message);
    appendUpdateLog('error', { message, streak: consecutiveErrors });
    sendToRenderer('update-error', {});
  });
  autoUpdater.on('checking-for-update', () => {
    appendUpdateLog('check-started');
  });
  autoUpdater.on('update-available', (info) => {
    consecutiveErrors = 0;
    downloadStartedAt = Date.now();
    appendUpdateLog('update-available', { version: info?.version || null });
    sendToRenderer('update-available', { version: info?.version || null });
  });
  autoUpdater.on('update-not-available', () => {
    consecutiveErrors = 0;
    appendUpdateLog('update-not-available');
  });
  autoUpdater.on('download-progress', (progress) => {
    sendToRenderer('update-download-progress', {
      percent: typeof progress?.percent === 'number' ? progress.percent : 0,
    });
  });
  autoUpdater.on('update-downloaded', (info) => {
    const seconds = downloadStartedAt
      ? Math.round((Date.now() - downloadStartedAt) / 1000)
      : null;
    downloadStartedAt = null;
    appendUpdateLog('update-downloaded', { version: info?.version || null, seconds });
    sendToRenderer('update-downloaded', { version: info?.version || null });
  });

  // Read the preference on every tick so the Settings toggle applies without a restart.
  const scheduledCheck = () => {
    if (!getAutoUpdateChecks()) return;
    autoUpdater.checkForUpdates().catch(() => { /* logged via 'error' */ });
  };
  setTimeout(scheduledCheck, INITIAL_CHECK_DELAY_MS);
  intervalHandle = setInterval(scheduledCheck, FOUR_HOURS_MS);
};

/** Manual check from Settings. Always resolves with a status object; never throws. */
export const checkForUpdatesNow = async () => {
  if (!app.isPackaged) return { status: 'dev' };
  try {
    const result = await autoUpdater.checkForUpdates();
    // v6 sets isUpdateAvailable via semver compare — updateInfo alone is present even when current.
    if (result?.isUpdateAvailable) {
      return { status: 'update-available', version: result.updateInfo?.version || null };
    }
    return { status: 'up-to-date' };
  } catch (err) {
    return { status: 'error', message: err?.message || String(err) };
  }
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
    appendUpdateLog('install-requested', { trigger: 'pill' });
    app.isQuitting = true;
    autoUpdater.quitAndInstall(true, true);
  } catch (err) {
    console.warn('[auto-updater] quitAndInstall failed:', err?.message || err);
    appendUpdateLog('error', { message: `quitAndInstall failed: ${err?.message || err}` });
  }
};
