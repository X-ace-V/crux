// electron/background-mode.js
// Bundles the three things that make "press shortcut anywhere → overlay"
// work:
//   1. global shortcut registration (CommandOrControl+Shift+Space)
//   2. tray icon (single source of "the app is alive" feedback)
//   3. OS login-item with openAsHidden so the app is already running when
//      the user reaches for the shortcut
//
// Toggling background mode flips all three on/off as a unit. The user
// controls it from Settings → General. Quitting the app via the X button
// or tray Quit DOES NOT disable the feature — the preference persists, so
// the next launch (cold-start or autolaunch) re-arms everything.

import path from 'path';
import { fileURLToPath } from 'url';
import { app, Tray, Menu, globalShortcut, nativeImage } from 'electron';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Same accelerator as Raycast/ChatGPT-desktop. Cmd+Space alone is Spotlight
// on macOS so it's off limits; Cmd/Ctrl+Shift+Space is widely free and
// muscle-memory-friendly.
const SHORTCUT_ACCELERATOR = 'CommandOrControl+Shift+Space';

// Hidden-launch sentinel. Windows passes this through process.argv when the
// OS auto-launches us as a login item; macOS reports it via
// app.getLoginItemSettings().wasOpenedAsHidden, which we read in main.js.
const HIDDEN_FLAG = '--hidden';

let tray = null;
let shortcutRegistered = false;
let callbacks = {
  onShowOverlay: () => {},
  onShowMain: () => {},
};

const trayIconPath = () => {
  // Reuse the app icon — Tray downscales as needed. Cross-platform paths
  // mirror what main.js uses for the BrowserWindow icon, so a packaged
  // build always finds something on disk.
  const buildDir = path.join(__dirname, '..', 'build');
  if (process.platform === 'win32') return path.join(buildDir, 'icon.ico');
  if (process.platform === 'darwin') return path.join(buildDir, 'icon.icns');
  return path.join(buildDir, 'icon.png');
};

const createTray = () => {
  if (tray) return tray;
  try {
    const image = nativeImage.createFromPath(trayIconPath());
    // macOS template image — single-color icon, OS handles light/dark.
    if (process.platform === 'darwin') image.setTemplateImage(true);

    tray = new Tray(image);
    tray.setToolTip('Crux — press Cmd/Ctrl+Shift+Space to open');

    const menu = Menu.buildFromTemplate([
      {
        label: 'Show overlay',
        accelerator: SHORTCUT_ACCELERATOR,
        click: () => callbacks.onShowOverlay?.(),
      },
      { label: 'Open Crux', click: () => callbacks.onShowMain?.() },
      { type: 'separator' },
      {
        label: 'Quit Crux',
        click: () => {
          app.isQuitting = true;
          app.quit();
        },
      },
    ]);
    tray.setContextMenu(menu);

    // Single-click on Windows/Linux summons the overlay (Spotlight-like).
    // macOS leaves single-click to open the menu (platform convention).
    if (process.platform !== 'darwin') {
      tray.on('click', () => callbacks.onShowOverlay?.());
    }
  } catch (err) {
    console.warn('[background-mode] failed to create tray:', err?.message || err);
    tray = null;
  }
  return tray;
};

const destroyTray = () => {
  if (tray) {
    try { tray.destroy(); } catch { /* already gone */ }
    tray = null;
  }
};

const registerShortcut = () => {
  if (shortcutRegistered) return true;
  try {
    const ok = globalShortcut.register(SHORTCUT_ACCELERATOR, () => {
      callbacks.onShowOverlay?.();
    });
    shortcutRegistered = !!ok;
    if (!ok) {
      // Another app already owns the combo — common with utility launchers.
      // Surface in logs; the Settings UI can read isShortcutRegistered() to
      // show a "shortcut taken" warning later if we ever build that out.
      console.warn(`[background-mode] shortcut "${SHORTCUT_ACCELERATOR}" was rejected — likely taken by another app`);
    }
    return shortcutRegistered;
  } catch (err) {
    console.warn('[background-mode] shortcut registration failed:', err?.message || err);
    return false;
  }
};

const unregisterShortcut = () => {
  if (!shortcutRegistered) return;
  try { globalShortcut.unregister(SHORTCUT_ACCELERATOR); } catch { /* ignore */ }
  shortcutRegistered = false;
};

const setLoginItem = (enabled) => {
  try {
    app.setLoginItemSettings({
      openAtLogin: !!enabled,
      // macOS: hide dock + windows when the OS launches us at login.
      openAsHidden: !!enabled,
      // Windows: a CLI flag we read on startup to suppress the main window.
      args: enabled ? [HIDDEN_FLAG] : [],
    });
  } catch (err) {
    console.warn('[background-mode] login item update failed:', err?.message || err);
  }
};

/**
 * Wire up the callbacks the controller fires when the shortcut/tray are hit.
 * Must be called once, very early — typically inside app.whenReady before any
 * enable()/disable() call.
 */
export const configure = ({ onShowOverlay, onShowMain }) => {
  callbacks = {
    onShowOverlay: onShowOverlay || (() => {}),
    onShowMain: onShowMain || (() => {}),
  };
};

export const isShortcutRegistered = () => shortcutRegistered;

export const enable = () => {
  createTray();
  registerShortcut();
  setLoginItem(true);
};

export const disable = () => {
  unregisterShortcut();
  destroyTray();
  setLoginItem(false);
};

export const teardown = () => {
  // App is quitting — release the global shortcut so other apps can claim
  // the combo. The tray dies with the process; explicit destroy avoids a
  // stale icon on some Linux DEs that don't clean up after process exit.
  unregisterShortcut();
  destroyTray();
};

/**
 * True when this process was launched in the silent / login-item path
 * (macOS: openAsHidden honored; Windows: --hidden flag in argv).
 * main.js uses this to skip createWindow() so a fresh login lands quietly
 * with nothing but a tray icon visible.
 */
export const wasLaunchedHidden = () => {
  if (process.platform === 'darwin') {
    try {
      const settings = app.getLoginItemSettings();
      return !!(settings.wasOpenedAtLogin && settings.wasOpenedAsHidden);
    } catch { return false; }
  }
  return process.argv.includes(HIDDEN_FLAG);
};

export { SHORTCUT_ACCELERATOR };
