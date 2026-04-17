// electron/autolaunch-consent.js
// One-time prompt offering to launch Crux at OS login. Mirrors the pattern
// used by other companion apps (1Password, Raycast) — ask once, respect the
// answer forever, never nag.
//
// Persistence: a flag file at userData/autolaunch-asked records that we've
// already prompted. Presence alone is the signal; contents are a timestamp
// for debugging. The actual login-item state lives in the OS, read via
// app.getLoginItemSettings().

import fs from 'fs';
import path from 'path';
import { app, dialog } from 'electron';

const MARKER_FILENAME = 'autolaunch-asked';

const markerPath = () => path.join(app.getPath('userData'), MARKER_FILENAME);

const hasBeenAsked = () => {
  try {
    return fs.existsSync(markerPath());
  } catch {
    return false;
  }
};

const recordAsked = () => {
  try {
    fs.mkdirSync(path.dirname(markerPath()), { recursive: true });
    fs.writeFileSync(markerPath(), new Date().toISOString());
  } catch { /* best effort — worst case we ask again next launch */ }
};

/**
 * Prompt the user exactly once to enable launch-at-login. Only runs in
 * packaged builds (`tsx`-spawned dev instances would auto-launch against
 * source paths that the OS user's shell can't resolve).
 *
 * Safe to await at any point after app.whenReady(). Non-blocking in the
 * sense that the dialog is modal but we return after the user dismisses it.
 */
export const maybePromptAutoLaunch = async ({ parentWindow } = {}) => {
  if (!app.isPackaged) return;
  if (hasBeenAsked()) return;

  const { openAtLogin } = app.getLoginItemSettings();
  if (openAtLogin) {
    // Already on — probably re-installed. No need to ask.
    recordAsked();
    return;
  }

  const result = await dialog.showMessageBox(parentWindow || undefined, {
    type: 'question',
    title: 'Launch Crux at startup?',
    message: 'Start Crux automatically when you log in',
    detail: 'Crux works best when its local backend is running in the background — that way the browser extension and channel bots respond instantly.\n\nYou can change this later from the app menu.',
    buttons: ['Yes, launch at startup', 'No thanks'],
    defaultId: 0,
    cancelId: 1,
  });

  if (result.response === 0) {
    try {
      app.setLoginItemSettings({
        openAtLogin: true,
        // macOS only — honored as "hidden" (icon goes to tray, no dock bounce).
        // Ignored on Windows/Linux.
        openAsHidden: true,
      });
    } catch (err) {
      console.warn('[autolaunch] failed to set login item:', err?.message || err);
    }
  }

  recordAsked();
};
