import { app, BrowserWindow, Menu, ipcMain, dialog, shell, screen, desktopCapturer, session, systemPreferences } from 'electron';
import fs from 'fs';
import path from 'path';
import { execFile } from 'child_process';
import { fileURLToPath, pathToFileURL } from 'url';

// Swallow broken-pipe errors on our own stdio. When the process that owns our
// stdout/stderr pipe goes away (e.g. a dev launcher is killed while Electron
// keeps running), a write to that stream emits EPIPE. The write is dispatched
// async, so the error surfaces as a stream 'error' event AND, if unhandled, as
// a process 'uncaughtException' — which Electron turns into a fatal
// "A JavaScript error occurred in the main process" dialog.
//
// Two guards, because the throw can arrive on either path:
//   1) stream 'error' listeners stop the stream from re-emitting to process.
//   2) an uncaughtException backstop drops EPIPE/EIO that still slip through
//      (the async afterWriteDispatched path), while re-throwing everything else
//      so genuine main-process crashes are NOT masked.
for (const stream of [process.stdout, process.stderr]) {
  stream.on('error', (err) => {
    if (err && (err.code === 'EPIPE' || err.code === 'EIO')) return;
    throw err;
  });
}
process.on('uncaughtException', (err) => {
  if (err && (err.code === 'EPIPE' || err.code === 'EIO')) return; // broken stdio pipe — log-only, ignore
  throw err; // real fault — preserve Electron's default fatal behavior
});

// Override Electron's default app name (which reads package.json's "name"
// field = "frontend") so app.getPath('userData'), the keychain entry, and
// CRUX_DATA_DIR (which the backend-spawner derives from userData) all use
// "Crux" — matches the backend's dev-mode hardcoded fallback in
// utils/cruxDataDir.ts and unifies dev + packaged data paths under
// ~/Library/Application Support/Crux/. Must run before any app.getPath()
// or app.isPackaged-dependent code path.
app.setName('Crux');

// Relocate Electron/Chromium clutter into a hidden `.system/` subfolder in
// packaged builds so the Crux root only shows the per-user data folder.
// Capture the original userData (the Crux root) BEFORE we override it, then
// point Electron at `<root>/.system`. All Electron-managed paths (Cache,
// Cookies, Local Storage, Singleton*, Preferences, plus our own auth.enc /
// key.enc / opencode-pw.enc / autolaunch-asked / preferences.json)
// follow `userData` and move automatically. The backend's per-user dir
// (CRUX_DATA_DIR) is pinned back to the original root via env var so
// `<root>/<username>/` stays at the top. Gated on isPackaged so dev runs keep
// the legacy flat layout — devs are used to it and may have local test data.
// Must run before any app.getPath('userData') call.
if (app.isPackaged) {
  const cruxRoot = app.getPath('userData');
  const systemDir = path.join(cruxRoot, '.system');
  try { fs.mkdirSync(systemDir, { recursive: true }); } catch {}
  app.setPath('userData', systemDir);
  process.env.CRUX_DATA_DIR = process.env.CRUX_DATA_DIR || cruxRoot;
  if (process.platform === 'darwin') {
    // Belt-and-suspenders: dot-prefix already hides from Finder, but `chflags
    // hidden` makes it stick even with "Show Hidden Files" toggled.
    execFile('/usr/bin/chflags', ['hidden', systemDir], () => {});
  }
}

// Silence chatty logging in shipped builds. console.error stays so legitimate
// crash output still reaches whoever launched the app from a terminal — but
// console.log/info/debug become no-ops the moment this module loads, before
// any other module gets a chance to print at import time.
if (app.isPackaged) {
  console.log = () => {};
  console.info = () => {};
  console.debug = () => {};
}
import { startBackend, stopBackend, getBackendPort } from './backend-spawner.js';
import { readJwt, writeJwt, clearJwt } from './jwt-store.js';
import { getOrCreateEncryptionKey } from './encryption-key.js';
import { getOrCreateOpencodeServerPassword } from './opencode-password.js';
import { startAutoUpdater, stopAutoUpdater, quitAndInstallNow } from './auto-updater.js';
import { maybePromptAutoLaunch } from './autolaunch-consent.js';
import {
  configure as configureBackgroundMode,
  enable as enableBackgroundMode,
  disable as disableBackgroundMode,
  teardown as teardownBackgroundMode,
  wasLaunchedHidden,
} from './background-mode.js';
import { getBackgroundMode, setBackgroundMode } from './preferences.js';

// Live-assist: system-audio loopback. We don't use the electron-audio-loopback
// package — it was silently returning empty streams in testing. Instead we
// install a setDisplayMediaRequestHandler that responds with `audio: 'loopback'`
// (WASAPI on Windows, PulseAudio monitor on Linux, ScreenCaptureKit on macOS).
// The renderer calls navigator.mediaDevices.getDisplayMedia({audio:true, video:true})
// and immediately stops the video track — we only want the loopback audio.
let liveAssistLoopbackReady = false;
const initLiveAssistLoopback = () => {
  if (liveAssistLoopbackReady) return;
  try {
    session.defaultSession.setDisplayMediaRequestHandler((_request, callback) => {
      desktopCapturer.getSources({ types: ['screen'] })
        .then((sources) => {
          if (sources.length === 0) {
            console.warn('[LiveAssist] no screen sources available for loopback');
            callback({});
            return;
          }
          // `audio: 'loopback'` pipes system mixer output; video is required by
          // the getDisplayMedia API but we drop it in the renderer.
          callback({ video: sources[0], audio: 'loopback' });
        })
        .catch((err) => {
          console.warn('[LiveAssist] desktopCapturer.getSources failed:', err?.message || err);
          callback({});
        });
    }, { useSystemPicker: false });
    liveAssistLoopbackReady = true;
    console.log('[LiveAssist] display-media loopback handler installed');
  } catch (err) {
    console.warn('[LiveAssist] failed to install loopback handler:', err?.message || err);
  }
};

// Hosted base URL for hosted-only endpoints (auth, OAuth callbacks, channel
// webhooks, analytics ingest). Dev: same machine on 3000. Prod: domain.
const HOSTED_URL = process.env.CRUX_HOSTED_URL
  || (app.isPackaged ? 'https://api.crux.org.in' : 'http://localhost:3000');

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const isDev = !app.isPackaged;
const isMac = process.platform === 'darwin';

// Backend lifecycle state. Renderer reads `backendPort` via IPC (wired in C8).
let backendPort = null;
let backendStartError = null;

// ── Deep link (crux://) ──
// The browser extension opens `crux://open` when the user clicks "Open Crux"
// in its companion banner. The OS routes it here — our job is to bring the
// main window to the front. If the app isn't running, OS launches us with
// the URL as argv[1] (Windows/Linux) or via `open-url` (macOS) after whenReady.
const CRUX_PROTOCOL = 'crux';

// Windows/Linux dev: Electron needs execPath + the script path so reopening
// via the OS finds our app instead of failing. Packaged builds just register
// the app itself.
if (process.defaultApp) {
  if (process.argv.length >= 2) {
    app.setAsDefaultProtocolClient(CRUX_PROTOCOL, process.execPath, [path.resolve(process.argv[1])]);
  }
} else {
  app.setAsDefaultProtocolClient(CRUX_PROTOCOL);
}

// Single-instance lock — without this, launching the app a second time
// (which is what the OS does when it hits a crux:// URL) would spawn a new
// process competing for the backend port. The lock makes the second process
// exit immediately and forwards its argv to the running instance via the
// `second-instance` event.
const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
}

// Mirror of BillingContext.isPaid in the main process — needed so the global
// shortcut + tray-driven overlay open paths can refuse to launch overlay for
// unpaid users. The renderer pushes this whenever billing status changes.
let isUserPaid = false;

// Soft-close lifecycle: when the user clicks the title-bar X with background
// mode on, the renderer's chat state + the local backend should both shut
// down (so reopening feels like a fresh launch), while the tray icon and
// global shortcut stay alive. If the agent is mid-task we defer the shutdown
// until the renderer reports it has gone idle.
let agentWorking = false;
let pendingSoftShutdown = false;
let backendStopping = false;

const performSoftShutdown = async () => {
  if (backendStopping) return;
  backendStopping = true;
  pendingSoftShutdown = false;

  try {
    if (answerWindow && !answerWindow.isDestroyed()) {
      try { overlayPanelWindows.delete(answerWindow); answerWindow.destroy(); } catch { /* already gone */ }
      answerWindow = null;
    }
    if (overlayWindow && !overlayWindow.isDestroyed()) {
      try { overlayWindow.webContents.send('overlay-deactivate', { reason: 'soft-shutdown' }); } catch { /* ignore */ }
      try { overlayPanelWindows.delete(overlayWindow); overlayWindow.destroy(); } catch { /* already gone */ }
    }
    if (mainWindow && !mainWindow.isDestroyed()) {
      try { mainWindow.destroy(); } catch { /* already gone */ }
    }
    if (backendPort !== null) {
      try { await stopBackend(); } catch { /* swallow — already exiting */ }
      backendPort = null;
    }
  } finally {
    backendStopping = false;
  }
};

const hideOverlayWindow = (reason = 'hide') => {
  // Hide the answer surface alongside the control window — they show/hide as a
  // unit so the overlay never leaves an orphaned panel floating.
  answerShouldBeVisible = false;
  if (answerWindow && !answerWindow.isDestroyed()) {
    try { answerWindow.webContents.send('overlay-deactivate', { reason }); } catch { /* ignore */ }
    try { answerWindow.hide(); } catch { /* ignore */ }
    setOverlayThrottlingAllowed(answerWindow, true); // dormant while hidden
  }
  if (!overlayWindow || overlayWindow.isDestroyed()) return;
  try { overlayWindow.webContents.send('overlay-deactivate', { reason }); } catch { /* ignore */ }
  try { overlayWindow.setIgnoreMouseEvents(true, { forward: true }); } catch { /* ignore */ }
  try { overlayWindow.hide(); } catch { /* ignore */ }
  setOverlayThrottlingAllowed(overlayWindow, true); // dormant while hidden
};

const ensureBackendStarted = async () => {
  if (backendPort !== null) return backendPort;
  const initialJwt = readJwt();
  const encryptionKey = getOrCreateEncryptionKey();
  const opencodeServerPassword = getOrCreateOpencodeServerPassword();
  backendPort = await startBackend({
    initialJwt,
    encryptionKey,
    opencodeServerPassword,
    onCrashFatal: (err) => {
      const detail = err?.message || String(err);
      dialog.showErrorBox(
        'Crux backend stopped responding',
        `The local backend keeps crashing. Please contact support.\n\nDetails: ${detail}`,
      );
    },
  });
  return backendPort;
};

const focusMainWindow = async () => {
  // User changed their mind: a soft-close was pending (agent still working
  // when X was pressed), but they reopened before it fired. Cancel the
  // deferred destruction so the window doesn't collapse mid-use the moment
  // the agent goes idle.
  pendingSoftShutdown = false;

  // Always hide the overlay first — they're never both visible. Mirrors the
  // showOverlayFromBackground swap so tray "Open Crux" actually swaps to
  // the desktop UI instead of stacking it underneath the overlay.
  if (overlayWindow && !overlayWindow.isDestroyed() && overlayWindow.isVisible()) {
    hideOverlayWindow('focus-main');
  }
  if (!mainWindow || mainWindow.isDestroyed()) {
    // Reopen-from-tray path: backend may have been stopped on the prior
    // soft-close. Boot it back up before recreating the window so the
    // renderer's first API calls don't hit a dead port.
    try {
      await ensureBackendStarted();
    } catch (err) {
      dialog.showErrorBox(
        'Could not start Crux backend',
        `${err?.message || err}\n\nPlease contact support.`,
      );
      return;
    }
    createWindow();
    return;
  }
  if (mainWindow.isMinimized()) mainWindow.restore();
  if (!mainWindow.isVisible()) mainWindow.show();
  mainWindow.focus();
  mainWindow.webContents.send('overlay-mode-changed', false);
};

// Tray + global shortcut callback — toggles between main window and overlay.
// First press hides main + shows overlay; second press hides overlay +
// restores main. Mirrors the renderer's `set-overlay-mode` IPC flow so the
// desktop UI never ends up stacked behind/beside the overlay.
const showOverlayFromBackground = async () => {
  // User changed their mind: a soft-close was pending (agent still working
  // when X was pressed), but they reopened via the shortcut before it fired.
  // Cancel the deferred destruction so the windows don't collapse mid-use.
  pendingSoftShutdown = false;

  // Toggle path: overlay is up → close it and bring main back.
  if (overlayWindow && !overlayWindow.isDestroyed() && overlayWindow.isVisible()) {
    hideOverlayWindow('shortcut-toggle');
    if (mainWindow && !mainWindow.isDestroyed()) {
      if (!mainWindow.isVisible()) mainWindow.show();
      mainWindow.focus();
      mainWindow.webContents.send('overlay-mode-changed', false);
    }
    return;
  }

  // Reopen-from-tray path: backend may have been stopped on the prior
  // soft-close. Boot it back up before opening any window.
  if (backendPort === null) {
    try {
      await ensureBackendStarted();
    } catch (err) {
      dialog.showErrorBox(
        'Could not start Crux backend',
        `${err?.message || err}\n\nPlease contact support.`,
      );
      return;
    }
  }

  // Paywall: unpaid users can't open the overlay from the global shortcut /
  // tray. Surface the main window instead so they see the upgrade prompt.
  if (!isUserPaid) {
    await focusMainWindow();
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('overlay-blocked-unpaid');
    }
    return;
  }

  // Open path: hide main, show overlay.
  if (mainWindow && !mainWindow.isDestroyed() && mainWindow.isVisible()) {
    mainWindow.hide();
    mainWindow.webContents.send('overlay-mode-changed', true);
  }
  if (!overlayWindow || overlayWindow.isDestroyed()) {
    createOverlayWindow();
    pendingActivation = { sessionId: null };
    return;
  }
  activateOverlay(null);
};

// Holds a set-password token that arrived via deep link before the renderer
// was ready to receive it (cold-start case). Replayed on did-finish-load.
let pendingSetPasswordToken = null;
// Same pattern for telegram-auth tokens — when crux://telegram-auth/<token>
// fires before the React app has mounted, we stash the token and replay once
// did-finish-load lands so the renderer can navigate into TelegramAuthPage.
let pendingTelegramAuthToken = null;
// Same pattern for the signin handoff result — the bridge exchange completes
// inside main.js (we do the network call), then we tell the renderer to
// rehydrate. If main mounts the result before the React app is ready, we
// replay it on did-finish-load.
let pendingSigninResult = null;
// Browser fallback after Dodo redirects to /billing/return. The hosted page
// fires crux://billing-return so the desktop app can focus Billing even if the
// checkout ran in the user's system browser.
let pendingBillingReturn = null;

const sendSetPasswordToken = (token) => {
  if (!mainWindow || mainWindow.isDestroyed()) {
    pendingSetPasswordToken = token;
    return;
  }
  const deliver = () => mainWindow.webContents.send('deep-link-set-password', token);
  if (mainWindow.webContents.isLoading()) {
    mainWindow.webContents.once('did-finish-load', deliver);
  } else {
    deliver();
  }
};

const sendBillingReturn = (payload) => {
  if (!mainWindow || mainWindow.isDestroyed()) {
    pendingBillingReturn = payload;
    return;
  }
  if (mainWindow.webContents.isLoading()) {
    pendingBillingReturn = payload;
    return;
  }
  mainWindow.webContents.send('deep-link-billing-return', payload);
};

const sendTelegramAuthToken = (token) => {
  if (!mainWindow || mainWindow.isDestroyed()) {
    pendingTelegramAuthToken = token;
    return;
  }
  const deliver = () => mainWindow.webContents.send('deep-link-telegram-auth', token);
  if (mainWindow.webContents.isLoading()) {
    mainWindow.webContents.once('did-finish-load', deliver);
  } else {
    deliver();
  }
};

const sendSigninResult = (result) => {
  if (!mainWindow || mainWindow.isDestroyed()) {
    pendingSigninResult = result;
    return;
  }
  const deliver = () => mainWindow.webContents.send('deep-link-signin', result);
  if (mainWindow.webContents.isLoading()) {
    mainWindow.webContents.once('did-finish-load', deliver);
  } else {
    deliver();
  }
};

// Hostnames where the desktop webview must hold a better-auth cookie. The
// post-Google bridge ships us the cookie value the system browser received;
// we replay it onto Electron's defaultSession so the renderer's existing
// hostedApi (withCredentials: true) authenticates without code changes.
//
// Cookies arrive as a single header value ("name1=v1; name2=v2"). We parse
// each pair and call session.cookies.set with attributes that match how
// better-auth issued them: HttpOnly, Secure + SameSite=None on https. The
// renderer loads via file:// in packaged builds — every fetch to api.crux
// .org.in is therefore a cross-site request, and SameSite=Lax cookies
// would never be sent. Electron names SameSite=None as 'no_restriction'.
// Dev (http://localhost) stays SameSite=Lax because the renderer + backend
// are same-site under localhost, and Chromium rejects SameSite=None on
// non-secure cookies. Domain is left unset so the cookie installs as
// host-only — matching how better-auth issues without a Domain attribute.
const installSessionCookies = async (cookieHeader) => {
  if (!cookieHeader || typeof cookieHeader !== 'string') return;
  let parsed;
  try {
    parsed = new URL(HOSTED_URL);
  } catch {
    return;
  }
  const isHttps = parsed.protocol === 'https:';
  const pairs = cookieHeader.split(';').map((s) => s.trim()).filter(Boolean);
  let installed = 0;
  for (const pair of pairs) {
    const eq = pair.indexOf('=');
    if (eq <= 0) continue;
    const name = pair.slice(0, eq).trim();
    const value = pair.slice(eq + 1).trim();
    if (!name) continue;
    try {
      await session.defaultSession.cookies.set({
        url: HOSTED_URL,
        name,
        value,
        path: '/',
        httpOnly: true,
        secure: isHttps,
        sameSite: isHttps ? 'no_restriction' : 'lax',
      });
      installed += 1;
    } catch (err) {
      console.warn(`[signin] failed to set cookie ${name}:`, err?.message || err);
    }
  }
  console.log(`[signin] installed ${installed} session cookie(s) on ${HOSTED_URL}`);
};

const handleSigninBridge = async (bridgeId) => {
  if (!bridgeId) return;
  try {
    const res = await fetch(`${HOSTED_URL}/api/auth/bridge/exchange`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ bridgeId }),
    });
    if (!res.ok) {
      const body = await res.json().catch(() => ({ error: `HTTP ${res.status}` }));
      throw new Error(body?.error || `HTTP ${res.status}`);
    }
    const { jwt, cookies } = await res.json();
    if (!jwt) throw new Error('Bridge response missing jwt');

    await installSessionCookies(cookies);
    writeJwt(jwt);
    if (getBackgroundMode()) {
      try { enableBackgroundMode(); } catch (err) {
        console.warn('[signin] enableBackgroundMode failed:', err?.message || err);
      }
    }
    // Renderer drives the post-signin UI (navigate to '/', AuthGuard picks
    // up the freshly-installed session cookie). We don't reload here — that
    // would race the IPC delivery and the renderer would lose the event.
    sendSigninResult({ ok: true });
  } catch (err) {
    const message = err?.message || String(err);
    console.warn('[signin] bridge exchange failed:', message);
    sendSigninResult({ ok: false, error: message });
    dialog.showErrorBox('Sign-in failed', `Could not finish signing in.\n\n${message}`);
  }
};

const handleDeepLink = (url) => {
  // For crux://open the action is just "foreground the app". crux://pair?id=…
  // forwards the extension's pairing request into the consent + token-mint
  // flow. crux://set-password?token=… completes email signup by routing the
  // renderer to the set-password screen.
  if (!url || !url.startsWith(`${CRUX_PROTOCOL}://`)) return;
  focusMainWindow();

  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    return;
  }

  // Electron's URL parser puts `pair` / `open` in hostname for crux://pair
  // and in pathname for crux:///pair depending on the format. Accept both.
  const action = parsed.hostname || parsed.pathname.replace(/^\/+/, '');
  if (action === 'pair') {
    const pairingId = parsed.searchParams.get('id');
    if (pairingId) {
      // Fire-and-forget — the handler owns all its UX (dialogs, fetch, result
      // messaging). We don't want to block the event loop.
      handleExtensionPairRequest(pairingId).catch((err) => {
        console.warn('[pair] unhandled pairing error:', err?.message || err);
      });
    }
    return;
  }

  if (action === 'set-password') {
    const token = parsed.searchParams.get('token');
    if (token) sendSetPasswordToken(token);
    return;
  }

  // crux://telegram-auth/<token> — fired by api.crux.org.in/auth/callback when
  // a Telegram bot link is clicked in the browser. The token is in the path,
  // not the query string, so it parses out as parsed.pathname.
  if (action === 'telegram-auth') {
    const token = parsed.pathname.replace(/^\/+/, '').split(/[/?#]/)[0];
    if (token) sendTelegramAuthToken(token);
    return;
  }

  // crux://signin?bridge=<id> — fired by api.crux.org.in/auth/callback after
  // Google OAuth completes in the user's default browser. Trade the bridge
  // id for {jwt, cookies} on the hosted backend and rehydrate this Electron
  // session in place.
  if (action === 'signin') {
    const bridgeId = parsed.searchParams.get('bridge');
    handleSigninBridge(bridgeId).catch((err) => {
      console.warn('[signin] handler crashed:', err?.message || err);
    });
    return;
  }

  if (action === 'billing-return') {
    sendBillingReturn({
      status: parsed.searchParams.get('status') || '',
      paymentId: parsed.searchParams.get('payment_id') || '',
    });
    return;
  }
};

async function handleExtensionPairRequest(pairingId) {
  // Consent dialog runs BEFORE we check anything else — a malicious website
  // can fire crux://pair, so the user must explicitly approve every time.
  const consent = await dialog.showMessageBox(mainWindow || undefined, {
    type: 'question',
    title: 'Authorize Crux Chrome extension?',
    message: 'Allow the Crux Chrome extension to sign in to this account',
    detail: 'Only click Authorize if you just started pairing from the extension. Cancel if you did not expect this prompt.',
    buttons: ['Authorize', 'Cancel'],
    defaultId: 0,
    cancelId: 1,
  });
  if (consent.response !== 0) return;

  // We send the fetch from the main process rather than bouncing through the
  // renderer — but we pull cookies from the default session (which is also
  // the renderer's session) so better-auth sees the user's live login.
  let cookieHeader = '';
  try {
    const cookies = await session.defaultSession.cookies.get({ url: HOSTED_URL });
    cookieHeader = cookies.map((c) => `${c.name}=${c.value}`).join('; ');
  } catch (err) {
    console.warn('[pair] failed to read session cookies:', err?.message || err);
  }

  if (!cookieHeader) {
    await dialog.showMessageBox(mainWindow || undefined, {
      type: 'info',
      title: 'Sign in required',
      message: 'Sign in to Crux first',
      detail: 'You need to be signed in on this desktop app before you can authorize the extension. Sign in, then try again from the extension.',
      buttons: ['OK'],
    });
    return;
  }

  try {
    const res = await fetch(`${HOSTED_URL}/api/pair/complete`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Cookie': cookieHeader,
      },
      body: JSON.stringify({ pairingId }),
    });
    if (!res.ok) {
      const body = await res.json().catch(() => ({ error: `HTTP ${res.status}` }));
      throw new Error(body?.error || `HTTP ${res.status}`);
    }
    await dialog.showMessageBox(mainWindow || undefined, {
      type: 'info',
      title: 'Extension authorized',
      message: 'Extension authorized',
      detail: 'The Crux Chrome extension is now signed in to this account.',
      buttons: ['OK'],
    });
  } catch (err) {
    const message = err?.message || String(err);
    dialog.showErrorBox('Pairing failed', message);
  }
}

app.on('second-instance', (_event, commandLine) => {
  const url = commandLine.find((arg) => typeof arg === 'string' && arg.startsWith(`${CRUX_PROTOCOL}://`));
  if (url) handleDeepLink(url);
  else focusMainWindow();
});

// macOS delivers custom-protocol launches through open-url instead of argv.
app.on('open-url', (event, url) => {
  event.preventDefault();
  handleDeepLink(url);
});

function setupApplicationMenu() {
  if (isMac) {
    const template = [
      { role: 'appMenu' },
      { role: 'editMenu' },
    ];

    if (isDev) {
      template.push({
        label: 'View',
        submenu: [
          { role: 'reload' },
          { role: 'forceReload' },
        ],
      });
    }

    Menu.setApplicationMenu(Menu.buildFromTemplate(template));
    return;
  }

  // Preserve previous behavior on Windows/Linux.
  Menu.setApplicationMenu(null);
}

let mainWindow = null;
let overlayWindow = null;
let overlayReady = false;
let pendingActivation = null; // { sessionId: string | null } | null
let activeOverlaySessionId = null; // last session the overlay was activated for
let overlayDisplayListenersAttached = false; // attach screen.on(...) only once
let lastOverlayRecreateAt = 0; // throttle crash-recovery recreates (anti-loop)
// All overlay panel windows (control, answer, …). Each is a small content-sized
// transparent click-through window; tracked so the per-window resize/move/
// click-through IPC can target the exact window that sent the message and so we
// never act on the main window. Phase 2 multi-window overlay.
const overlayPanelWindows = new Set();
// The chat answer surface lives in its own content-sized window (panel=answer).
// The control window (overlayWindow) owns the show/hide decision and drives this
// window's visibility via the 'overlay:set-answer-visible' IPC.
let answerWindow = null;
let answerReady = false;
let answerShouldBeVisible = false; // latest show/hide intent from the control window
let screenStreamInterval = null; // interval ID for continuous screen capture

function createWindow() {
  // Window is created with a translucent backgroundColor so the renderer can
  // toggle Glass mode at runtime via setBackgroundMaterial (Win11) /
  // setVibrancy (macOS). In Solid mode the renderer's MainLayout root paints
  // bg-light-bg/bg-dark-bg over this, so the user never sees the void.
  mainWindow = new BrowserWindow({
    width: 1300,
    height: 800,
    ...(isMac
      ? { titleBarStyle: 'hiddenInset', visualEffectState: 'active' }
      : { frame: false }),
    transparent: false,
    backgroundColor: '#00000000',
    show: false,
    // Windows: dot-only mark (no background plate) for taskbar + title bar.
    // The installer/.exe still uses build/icon.ico (backgrounded), unaffected.
    icon: path.join(
      __dirname,
      '../build/',
      process.platform === 'win32'
        ? 'icon-mark.ico'
        : process.platform === 'darwin'
          ? 'icon.icns'
          : 'icon.png'
    ),
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      // DevTools are useful during development and a security risk in shipped
      // builds (JWT visibility, source inspection, network sniffing). Enabled
      // only when running unpackaged — F12 / Ctrl+Shift+I do nothing in the
      // installed app because the WebContents has no DevTools subsystem.
      devTools: !app.isPackaged,
    },
  });

  mainWindow.once('ready-to-show', () => {
    mainWindow.show();
    // Pre-create overlay in background after main window is visible
    createOverlayWindow();
  });

  // Soft-close on X: with background mode on (tray + global shortcut alive),
  // clicking X should feel like a real close — backend stops, renderer state
  // resets, memory frees — but the lightweight Electron process stays alive
  // so the shortcut still works. Reopening from tray boots a fresh backend
  // and a fresh renderer (new chat). If the agent is mid-task we hide the
  // window and defer the shutdown until the renderer reports idle.
  // Tray menu's Quit sets app.isQuitting = true before app.quit() — that path
  // falls through to a real close. Background mode OFF also falls through.
  mainWindow.on('close', (e) => {
    if (app.isQuitting) return;
    if (!getBackgroundMode()) return;
    e.preventDefault();
    mainWindow.hide();
    if (overlayWindow && !overlayWindow.isDestroyed()) {
      hideOverlayWindow('main-close');
    }
    if (agentWorking) {
      // Defer destruction + backend stop until the active task finishes.
      pendingSoftShutdown = true;
      return;
    }
    void performSoftShutdown();
  });

  // Cold-start deep-link replay — OS-launched `crux://set-password?token=…`,
  // `crux://telegram-auth/<token>`, and `crux://signin?bridge=…` can all
  // arrive before the renderer has mounted, so we queue them and flush once
  // the first load finishes.
  mainWindow.webContents.once('did-finish-load', () => {
    if (pendingSetPasswordToken) {
      mainWindow.webContents.send('deep-link-set-password', pendingSetPasswordToken);
      pendingSetPasswordToken = null;
    }
    if (pendingTelegramAuthToken) {
      mainWindow.webContents.send('deep-link-telegram-auth', pendingTelegramAuthToken);
      pendingTelegramAuthToken = null;
    }
    if (pendingSigninResult) {
      mainWindow.webContents.send('deep-link-signin', pendingSigninResult);
      pendingSigninResult = null;
    }
    if (pendingBillingReturn) {
      mainWindow.webContents.send('deep-link-billing-return', pendingBillingReturn);
      pendingBillingReturn = null;
    }
  });

  // When main window closes, destroy overlay panels and quit
  mainWindow.on('closed', () => {
    mainWindow = null;
    if (answerWindow && !answerWindow.isDestroyed()) {
      overlayPanelWindows.delete(answerWindow);
      answerWindow.destroy();
      answerWindow = null;
    }
    if (overlayWindow && !overlayWindow.isDestroyed()) {
      overlayPanelWindows.delete(overlayWindow);
      overlayWindow.destroy();
      overlayWindow = null;
    }
  });

  if (isDev) {
    mainWindow.loadURL('http://localhost:5173');
  } else {
    mainWindow.loadFile(path.join(__dirname, '../dist/index.html'));
  }
}

// Re-assert the overlay's "float above everything, on every Space" state.
// macOS silently drops the all-Spaces collection behavior and can demote a
// merely-`floating` window when the user switches apps, enters a fullscreen
// Space, or the display config changes — so we must re-apply it every time we
// show the overlay and on display changes, not just once at creation. The
// `screen-saver` level is what reliably sits above fullscreen apps.
function assertOverlayTopmost() {
  if (!overlayWindow || overlayWindow.isDestroyed()) return;
  try {
    overlayWindow.setAlwaysOnTop(true, 'screen-saver');
    overlayWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  } catch { /* ignore — window may be tearing down */ }
}

// Allow/disallow Chromium throttling for an overlay window. We DISALLOW it
// (keep active) only while the overlay is shown — so it doesn't freeze when an
// app fullscreens over it — and ALLOW it (dormant) while hidden, so a hidden
// overlay never competes with the desktop window's backend requests.
function setOverlayThrottlingAllowed(win, allowed) {
  if (!win || win.isDestroyed()) return;
  try { win.webContents.setBackgroundThrottling(allowed); } catch { /* older electron */ }
}

// Attach display listeners once. When monitors change or the user moves Spaces,
// re-assert the topmost state (and let an active overlay re-home onto the right
// display via activateOverlay's repositioning) so it doesn't get orphaned.
function attachOverlayDisplayListeners() {
  if (overlayDisplayListenersAttached) return;
  overlayDisplayListenersAttached = true;
  const onDisplayChange = () => {
    if (!overlayWindow || overlayWindow.isDestroyed()) return;
    assertOverlayTopmost();
    if (overlayWindow.isVisible()) activateOverlay(activeOverlaySessionId);
  };
  screen.on('display-metrics-changed', onDisplayChange);
  screen.on('display-added', onDisplayChange);
  screen.on('display-removed', onDisplayChange);
}

// The overlay is a heavy full-screen transparent + content-protected surface
// driving live capture; under memory/GPU pressure macOS can kill its renderer
// or GPU process, leaving a dead window that paints the whole desktop black
// with no way to recover. Rebuild it on crash so it self-heals. Throttled so a
// crash-on-load can't spin into a tight recreate loop.
function recreateOverlayAfterCrash(why) {
  if (app.isQuitting) return;
  const now = Date.now();
  if (now - lastOverlayRecreateAt < 3000) return; // anti-loop backstop
  lastOverlayRecreateAt = now;

  const wasVisible = !!(overlayWindow && !overlayWindow.isDestroyed() && overlayWindow.isVisible());
  const sessionId = activeOverlaySessionId;
  console.warn(`[Overlay] recreating after ${why} (wasVisible=${wasVisible})`);

  try {
    if (overlayWindow && !overlayWindow.isDestroyed()) {
      overlayPanelWindows.delete(overlayWindow);
      overlayWindow.destroy();
    }
  } catch { /* ignore */ }
  overlayWindow = null;
  overlayReady = false;

  createOverlayWindow();
  // did-finish-load drains pendingActivation once the fresh renderer is ready.
  if (wasVisible) pendingActivation = { sessionId };
}

// Pre-create overlay window (hidden) so activation is instant
function createOverlayWindow() {
  if (overlayWindow && !overlayWindow.isDestroyed()) return;

  const primaryDisplay = screen.getPrimaryDisplay();
  const { x, y, width, height } = primaryDisplay.workArea;

  overlayWindow = new BrowserWindow({
    x,
    y,
    width,
    height,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    alwaysOnTop: true,
    skipTaskbar: true,
    // macOS draws a native drop shadow around the computed content bounds of
    // transparent frameless windows. With multiple floating panels (input pill,
    // bubble, portaled model menu), that bounding region grows as panels open
    // and the OS shadow renders as a faint rectangular halo tracing around
    // them. Disable it — each panel has its own CSS `shadow-2xl` for depth.
    hasShadow: false,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      devTools: !app.isPackaged,
      // Throttling stays at the default (enabled) so this window is DORMANT
      // while hidden — critical because it's created hidden at boot and would
      // otherwise run full-speed and contend with the desktop window's backend
      // requests. It's un-throttled only while actually shown (see
      // setOverlayThrottling in activate/hide), which is the only time the
      // anti-freeze-when-occluded benefit matters.
    },
  });

  overlayPanelWindows.add(overlayWindow);
  overlayWindow.setIgnoreMouseEvents(true, { forward: true });
  // Float above everything incl. fullscreen Spaces; re-asserted on show + on
  // display changes (see assertOverlayTopmost / attachOverlayDisplayListeners).
  assertOverlayTopmost();
  attachOverlayDisplayListeners();
  // Keep the overlay out of Mission Control (matches robust reference overlays)
  // so app/Space switches don't surface or re-bind it.
  if (process.platform === 'darwin') {
    try { overlayWindow.setHiddenInMissionControl(true); } catch { /* older macOS */ }
  }
  // Keep the overlay hidden from screenshots/screen recording. Deactivation
  // cleanup stops capture-heavy modes before hide/show transitions so the
  // protected full-screen transparent window is less likely to get stuck.
  overlayWindow.setContentProtection(true);

  // Self-heal: if the overlay's renderer dies (OOM/GPU kill under load) the
  // BrowserWindow stays "alive" (isDestroyed()===false) but blank/black and
  // unrecoverable. Rebuild it. 'clean-exit' is intentional teardown — skip it.
  overlayWindow.webContents.on('render-process-gone', (_e, details) => {
    if (details?.reason === 'clean-exit') return;
    recreateOverlayAfterCrash(`render-process-gone:${details?.reason || 'unknown'}`);
  });
  overlayWindow.webContents.on('unresponsive', () => {
    console.warn('[Overlay] renderer unresponsive');
  });

  if (isDev) {
    overlayWindow.loadURL('http://localhost:5173?overlay=true');
  } else {
    const indexPath = path.join(__dirname, '../dist/index.html');
    const fileUrl = pathToFileURL(indexPath).href;
    overlayWindow.loadURL(`${fileUrl}?overlay=true`);
  }

  overlayWindow.webContents.on('did-finish-load', () => {
    overlayReady = true;
    // If activation was requested before overlay was ready, do it now
    if (pendingActivation) {
      activateOverlay(pendingActivation.sessionId);
      pendingActivation = null;
    }
  });

  // Hide instead of close — keeps it warm for instant reuse
  overlayWindow.on('close', (e) => {
    if (!app.isQuitting) {
      e.preventDefault();
      hideOverlayWindow('overlay-close');
    }
  });

  // NOTE: the answer-surface window is created lazily on first activateOverlay,
  // NOT here — creating it at boot spins up a second full app instance (its own
  // providers + API calls + SSE) for every launch, which contends with the
  // desktop window's backend requests even when the overlay is never opened.
}

// The chat answer surface (response box) in its own content-sized window. Starts
// small + hidden; the renderer reports its real size via overlay:resize-to-content
// and the control window toggles visibility via overlay:set-answer-visible.
function createAnswerWindow() {
  if (answerWindow && !answerWindow.isDestroyed()) return;

  answerWindow = new BrowserWindow({
    width: 520,
    height: 200,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    alwaysOnTop: true,
    skipTaskbar: true,
    hasShadow: false,
    resizable: false,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      devTools: !app.isPackaged,
      // Dormant while hidden (default throttling); un-throttled only when shown.
    },
  });

  overlayPanelWindows.add(answerWindow);
  answerWindow.setIgnoreMouseEvents(true, { forward: true });
  try { answerWindow.setAlwaysOnTop(true, 'screen-saver'); } catch { /* ignore */ }
  try { answerWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true }); } catch { /* ignore */ }
  if (process.platform === 'darwin') {
    try { answerWindow.setHiddenInMissionControl(true); } catch { /* older macOS */ }
  }
  answerWindow.setContentProtection(true);

  answerWindow.webContents.on('render-process-gone', (_e, details) => {
    if (app.isQuitting || details?.reason === 'clean-exit') return;
    const now = Date.now();
    if (now - lastOverlayRecreateAt < 3000) return; // anti-loop backstop (shared)
    lastOverlayRecreateAt = now;
    console.warn(`[Overlay] answer window gone: ${details?.reason || 'unknown'} — rebuilding`);
    try { overlayPanelWindows.delete(answerWindow); answerWindow.destroy(); } catch { /* ignore */ }
    answerWindow = null;
    answerReady = false;
    // Only rebuild if it should currently be on-screen; otherwise let it be
    // recreated on demand next time the control asks for it.
    if (answerShouldBeVisible) createAnswerWindow();
  });

  answerWindow.webContents.on('did-finish-load', () => {
    answerReady = true;
    // Load whatever session the overlay is currently on so it streams in sync
    // with the control window.
    try { answerWindow.webContents.send('overlay-activate', activeOverlaySessionId || null); } catch { /* ignore */ }
    // If it was created on demand because the control wanted it shown, show it
    // now that the renderer is ready (unless the intent flipped while loading).
    if (answerShouldBeVisible) showAnswerWindow();
  });

  // Hide instead of close — keep warm.
  answerWindow.on('close', (e) => {
    if (!app.isQuitting) {
      e.preventDefault();
      try { answerWindow.hide(); } catch { /* ignore */ }
    }
  });

  const answerQuery = '?overlay=true&panel=answer';
  if (isDev) {
    answerWindow.loadURL(`http://localhost:5173${answerQuery}`);
  } else {
    const fileUrl = pathToFileURL(path.join(__dirname, '../dist/index.html')).href;
    answerWindow.loadURL(`${fileUrl}${answerQuery}`);
  }
}

// Position the answer window below the control window's top-center on the active
// display. Called on activation; the user can then drag it freely.
function positionAnswerWindow() {
  if (!answerWindow || answerWindow.isDestroyed()) return;
  const mainBounds = (mainWindow && !mainWindow.isDestroyed()) ? mainWindow.getBounds() : null;
  const display = mainBounds ? screen.getDisplayMatching(mainBounds) : screen.getPrimaryDisplay();
  const wa = display.workArea;
  const [w] = answerWindow.getSize();
  const x = Math.round(wa.x + (wa.width - w) / 2);
  const y = Math.round(wa.y + 190); // below the input pill (pill sits ~30px from top)
  answerWindow.setPosition(x, y, false);
}

function activateOverlay(sessionId) {
  if (!overlayWindow || overlayWindow.isDestroyed()) {
    // Overlay was destroyed unexpectedly, recreate
    createOverlayWindow();
    pendingActivation = { sessionId };
    return;
  }

  if (!overlayReady) {
    // Still loading, queue activation
    pendingActivation = { sessionId };
    return;
  }

  // Remember which session is on the overlay so crash-recovery can restore it.
  activeOverlaySessionId = sessionId;

  // Reposition to the display the desktop window is on. mainWindow can be
  // null here if the user closed the desktop window (the 'closed' handler
  // nulls it) but the overlay survived — global shortcut still fires in
  // that case, and we'd otherwise crash on getBounds(). Fall back to the
  // primary display when main is gone.
  const mainBounds = (mainWindow && !mainWindow.isDestroyed())
    ? mainWindow.getBounds()
    : null;
  const display = mainBounds
    ? screen.getDisplayMatching(mainBounds)
    : screen.getPrimaryDisplay();
  const { x, y, width, height } = display.workArea;
  overlayWindow.setBounds({ x, y, width, height });

  // Re-assert float-above-everything right before showing — macOS may have
  // dropped it since the last show (app/Space switch, fullscreen entry).
  assertOverlayTopmost();

  // Send session data to overlay React app
  overlayWindow.webContents.send('overlay-activate', sessionId || null);

  overlayWindow.show();
  setOverlayThrottlingAllowed(overlayWindow, false); // active while shown

  // Create the answer window NOW (hidden) when the overlay opens — NOT at boot,
  // and NOT lazily on first response. Its chat stream (SSE) must be connected
  // BEFORE the user prompts, or it misses the in-flight response and only shows
  // the answer on the next turn. Stays hidden until overlay:set-answer-visible.
  // (Boot-time creation is what caused the Settings load regression; overlay-
  // open creation has no effect on plain desktop usage.)
  createAnswerWindow();
  if (answerWindow && !answerWindow.isDestroyed()) {
    try { answerWindow.webContents.send('overlay-activate', sessionId || null); } catch { /* ignore */ }
    positionAnswerWindow();
  }
}

// Handle app quitting — let overlay close naturally
app.on('before-quit', async (event) => {
  app.isQuitting = true;
  if (backendPort !== null) {
    event.preventDefault();
    await stopBackend();
    backendPort = null;
    app.quit();
  }
});

app.whenReady().then(() => {
  setupApplicationMenu();

  // Wire background-mode callbacks once. Actual enable() happens at the end
  // of bootApp() — after the backend is healthy — so the shortcut can never
  // fire against a half-booted system.
  configureBackgroundMode({
    onShowOverlay: showOverlayFromBackground,
    onShowMain: focusMainWindow,
  });

  // Grant microphone permission for STT
  session.defaultSession.setPermissionRequestHandler((webContents, permission, callback) => {
    if (permission === 'media') {
      callback(true);
      return;
    }
    callback(true);
  });

  // Request macOS system-level microphone access
  if (process.platform === 'darwin') {
    systemPreferences.askForMediaAccess('microphone').then((granted) => {
      console.log(`[Mic] macOS microphone access: ${granted ? 'granted' : 'denied'}`);
    });
  }

  // Initialize live-assist loopback early so the first renderer start() call
  // doesn't have to wait. Safe to fail silently — mic-only live-assist still works.
  initLiveAssistLoopback();

  // Packaged-only: forge a real Origin header on outgoing hosted-API requests.
  // The renderer loads via file:// in packaged builds, so browser-set Origin
  // is null — better-auth (on api.crux.org.in) rejects null/missing origin
  // with "Missing or null Origin". We rewrite Origin to match the request's
  // own host (https://api.crux.org.in) — already a trusted origin in the
  // hosted backend — only for requests targeting our hosted API. Dev paths
  // (localhost) are untouched.
  if (app.isPackaged) {
    const HOSTED_API_PREFIX = 'https://api.crux.org.in/';
    const PACKAGED_ORIGIN = 'https://api.crux.org.in';
    session.defaultSession.webRequest.onBeforeSendHeaders((details, callback) => {
      if (details.url.startsWith(HOSTED_API_PREFIX)) {
        details.requestHeaders['Origin'] = PACKAGED_ORIGIN;
      }
      callback({ requestHeaders: details.requestHeaders });
    });
  }
});

// Backend discovery — renderer needs the dynamically-chosen local port +
// the hosted base URL (which differs between dev and packaged builds).
ipcMain.handle('get-backend-port', () => getBackendPort());
ipcMain.handle('get-hosted-url', () => HOSTED_URL);

// JWT bridge — wraps the safeStorage-encrypted file at userData/auth.enc.
// Renderer never sees the file path or the raw blob.
//
// Background mode is gated on having a stored JWT: writing one (sign-in) arms
// the tray + global shortcut if the user opted into background mode; clearing
// one (sign-out) tears them down regardless of preference. The preference
// itself stays in preferences.json, so the next sign-in re-arms automatically.
// This keeps the global shortcut from working for a logged-out user — pressing
// Cmd/Ctrl+Shift+Space when there's no session would just dump them at the
// auth wall, which is a misleading affordance.
ipcMain.handle('jwt-get', () => readJwt());
ipcMain.handle('jwt-set', (_, token) => {
  const ok = writeJwt(token);
  if (ok && getBackgroundMode()) {
    try { enableBackgroundMode(); } catch (err) {
      console.warn('[main] enableBackgroundMode after sign-in failed:', err?.message || err);
    }
  }
  return ok;
});
ipcMain.handle('jwt-clear', () => {
  const ok = clearJwt();
  // Tear down on every sign-out, even if pref is on — the user's not
  // authenticated anymore, the shortcut/tray must follow.
  try { disableBackgroundMode(); } catch (err) {
    console.warn('[main] disableBackgroundMode after sign-out failed:', err?.message || err);
  }
  return ok;
});

// Launch-at-login — Settings UI reads/writes this. openAsHidden only matters
// on macOS (tray-only launch); ignored elsewhere.
ipcMain.handle('login-item-get', () => {
  try {
    return !!app.getLoginItemSettings().openAtLogin;
  } catch {
    return false;
  }
});
ipcMain.handle('login-item-set', (_, enabled) => {
  try {
    app.setLoginItemSettings({ openAtLogin: !!enabled, openAsHidden: !!enabled });
    return true;
  } catch (err) {
    console.warn('[main] failed to set login item:', err?.message || err);
    return false;
  }
});

// Background mode — single switch that bundles login-item, tray icon, and the
// global shortcut. Settings UI flips this; persists to userData/preferences.json
// so the next launch (cold-start or autolaunched) re-applies the same state.
//
// Auth-gated: turning it ON while logged out persists the preference but
// doesn't actually arm the shortcut/tray — those wait for a JWT to land via
// jwt-set. This guarantees the shortcut never works pre-login.
ipcMain.handle('background-mode-get', () => getBackgroundMode());
ipcMain.handle('background-mode-set', (_, enabled) => {
  try {
    const persisted = setBackgroundMode(!!enabled);
    if (enabled) {
      if (readJwt()) enableBackgroundMode();
      // No JWT? Persist the pref and stop. The next jwt-set will arm.
    } else {
      disableBackgroundMode();
    }
    return !!persisted;
  } catch (err) {
    console.warn('[main] failed to toggle background mode:', err?.message || err);
    return false;
  }
});

// Handle folder selection
ipcMain.handle('select-folder', async () => {
  const result = await dialog.showOpenDialog({
    properties: ['openDirectory']
  });

  if (result.canceled || result.filePaths.length === 0) {
    return null;
  }

  const folderPath = result.filePaths[0];
  const folderName = path.basename(folderPath);

  return {
    path: folderPath,
    name: folderName
  };
});

// Title bar window controls — use mainWindow directly (getFocusedWindow returns null after overlay mode)
ipcMain.on('window-minimize', () => {
  mainWindow?.minimize();
});

ipcMain.on('window-maximize', () => {
  if (mainWindow?.isMaximized()) {
    mainWindow.unmaximize();
  } else {
    mainWindow?.maximize();
  }
});

ipcMain.on('window-close', () => {
  mainWindow?.close();
});

// Glass mode — flips the OS-level window material so the user's desktop
// wallpaper bleeds through with a real native blur. Win11 22H2+ uses
// setBackgroundMaterial('acrylic'); macOS uses setVibrancy('sidebar').
// Solid mode resets both to 'none' / null, restoring the opaque shell.
// Wrapped in try/catch because older Windows builds (pre-22H2) and the
// few platforms where these calls aren't available will throw, and that
// must not break the rest of the app — Glass just silently falls back to
// the in-renderer translucent surfaces (still looks like soft glass, just
// without the OS blur of the desktop behind it).
ipcMain.on('set-glass-mode', (_, enabled) => {
  if (!mainWindow) return;
  try {
    if (process.platform === 'win32') {
      mainWindow.setBackgroundMaterial(enabled ? 'acrylic' : 'none');
    } else if (process.platform === 'darwin') {
      mainWindow.setVibrancy(enabled ? 'sidebar' : null);
    }
  } catch (err) {
    console.warn('[glass] setGlassMode failed:', err?.message || err);
  }
});

// Open OAuth in a popup window (returns when auth completes or window closes)
ipcMain.handle('open-oauth-window', async (_, url) => {
  return new Promise((resolve) => {
    const authWindow = new BrowserWindow({
      width: 600,
      height: 700,
      parent: BrowserWindow.getFocusedWindow(),
      modal: false,
      show: true,
      webPreferences: {
        nodeIntegration: false,
        contextIsolation: true,
        devTools: !app.isPackaged,
      },
    });

    authWindow.loadURL(url);

    // Listen for redirect to callback URL
    authWindow.webContents.on('will-redirect', (event, redirectUrl) => {
      if (redirectUrl.includes('/api/oauth/callback')) {
        setTimeout(() => {
          if (!authWindow.isDestroyed()) {
            authWindow.close();
          }
          resolve({ success: true, url: redirectUrl });
        }, 2000);
      }
    });

    authWindow.webContents.on('did-navigate', (event, navigatedUrl) => {
      if (navigatedUrl.includes('/api/oauth/callback')) {
        setTimeout(() => {
          if (!authWindow.isDestroyed()) {
            authWindow.close();
          }
          resolve({ success: true, url: navigatedUrl });
        }, 2000);
      }
    });

    authWindow.on('closed', () => {
      resolve({ success: false, reason: 'closed' });
    });
  });
});

// --- Open external URLs in default browser ---
ipcMain.on('open-external-url', (_, url) => {
  if (url && (url.startsWith('https://') || url.startsWith('http://'))) {
    shell.openExternal(url);
  }
});

// --- Open local Office file in native app (Word/Excel/PowerPoint) ---
// shell.openPath picks up the OS default association, so users without Microsoft
// Office (Mac users on Pages/Numbers/Keynote, Linux users on LibreOffice) still
// get a working open. Returns the error string verbatim when no app is associated
// so the renderer can surface it to the user.
const OFFICE_EXTENSIONS = new Set(['docx', 'xlsx', 'pptx', 'doc', 'xls', 'ppt', 'csv']);

ipcMain.handle('files:open-native', async (_, absolutePath) => {
  if (typeof absolutePath !== 'string' || !absolutePath) {
    return { ok: false, error: 'Invalid path' };
  }
  if (!path.isAbsolute(absolutePath)) {
    return { ok: false, error: 'Path must be absolute' };
  }
  const ext = path.extname(absolutePath).slice(1).toLowerCase();
  if (!OFFICE_EXTENSIONS.has(ext)) {
    return { ok: false, error: `Unsupported extension: .${ext}` };
  }
  try {
    const err = await shell.openPath(absolutePath);
    if (err) {
      console.warn('[files:open-native] shell.openPath error:', err, 'path=', absolutePath);
      return { ok: false, error: err };
    }
    return { ok: true };
  } catch (e) {
    console.warn('[files:open-native] exception:', e, 'path=', absolutePath);
    return { ok: false, error: e?.message || String(e) };
  }
});

// Promoted to ipcMain.handle so callers get a pass/fail signal. shell.showItemInFolder
// has no return; we treat a thrown exception or non-existent path as failure.
ipcMain.handle('files:reveal-native', async (_, absolutePath) => {
  if (typeof absolutePath !== 'string' || !absolutePath || !path.isAbsolute(absolutePath)) {
    return { ok: false, error: 'Invalid path' };
  }
  try {
    if (!fs.existsSync(absolutePath)) {
      return { ok: false, error: 'File not found on disk' };
    }
    shell.showItemInFolder(absolutePath);
    return { ok: true };
  } catch (e) {
    console.warn('[files:reveal-native] exception:', e, 'path=', absolutePath);
    return { ok: false, error: e?.message || String(e) };
  }
});

// --- Screen capture for screen-viewing mode ---
ipcMain.handle('capture-screen', async () => {
  try {
    const sources = await desktopCapturer.getSources({
      types: ['screen'],
      thumbnailSize: { width: 1280, height: 720 },
    });

    if (sources.length === 0) return null;

    // Use the primary display source
    const source = sources[0];
    const thumbnail = source.thumbnail;

    if (thumbnail.isEmpty()) return null;

    // toJPEG returns a proper Node Buffer; convert to base64 data URL
    const jpegBuffer = thumbnail.toJPEG(70);
    const base64 = jpegBuffer.toString('base64');
    return `data:image/jpeg;base64,${base64}`;
  } catch (err) {
    console.error('Screen capture failed:', err);
    return null;
  }
});

// --- Continuous screen capture stream ---
ipcMain.on('start-screen-stream', (event) => {
  // Prevent duplicate intervals
  if (screenStreamInterval) return;

  const sender = event.sender;

  screenStreamInterval = setInterval(async () => {
    try {
      if (sender.isDestroyed()) {
        clearInterval(screenStreamInterval);
        screenStreamInterval = null;
        return;
      }

      const sources = await desktopCapturer.getSources({
        types: ['screen'],
        thumbnailSize: { width: 1280, height: 720 },
      });

      if (sources.length === 0) return;

      const thumbnail = sources[0].thumbnail;
      if (thumbnail.isEmpty()) return;

      const jpegBuffer = thumbnail.toJPEG(70);
      const base64 = jpegBuffer.toString('base64');
      sender.send('screen-frame', `data:image/jpeg;base64,${base64}`);
    } catch (err) {
      console.error('Screen stream capture failed:', err);
    }
  }, 2000);
});

ipcMain.on('stop-screen-stream', () => {
  if (screenStreamInterval) {
    clearInterval(screenStreamInterval);
    screenStreamInterval = null;
  }
});

// --- Live Assist IPC ---
// start/stop returns WS URL + readiness; capture-frame is used by Milestone B
// to supply on-demand JPEG frames when a trigger fires.
ipcMain.handle('live-assist:start', async () => {
  initLiveAssistLoopback();
  const port = getBackendPort();
  if (!port) {
    return { ok: false, error: 'Backend is not ready yet.' };
  }
  return {
    ok: true,
    wsUrl: `ws://127.0.0.1:${port}/api/live-assist`,
    hasLoopback: liveAssistLoopbackReady,
    platform: process.platform,
  };
});

ipcMain.handle('live-assist:stop', async () => {
  // No main-process state to tear down yet — renderer owns the socket + streams.
  // Reserved so the renderer has a single place to call if we ever add
  // main-process resources (e.g., a native audio tap helper).
  return { ok: true };
});

ipcMain.handle('live-assist:capture-frame', async () => {
  try {
    // macOS gate: Screen Recording permission must be granted before
    // desktopCapturer returns a non-empty thumbnail. Surface a clear error
    // back to the renderer so it can show the "open System Settings" toast
    // instead of silently capturing nothing.
    if (process.platform === 'darwin') {
      const status = systemPreferences.getMediaAccessStatus('screen');
      if (status !== 'granted') {
        return { error: 'screen-permission-denied', status };
      }
    }

    // Multi-monitor: capture the display the cursor is currently on rather
    // than always sources[0]. desktopCapturer's display_id field matches the
    // string form of Electron screen API's display.id.
    const cursor = screen.getCursorScreenPoint();
    const activeDisplay = screen.getDisplayNearestPoint(cursor);

    const sources = await desktopCapturer.getSources({
      types: ['screen'],
      thumbnailSize: { width: 1280, height: 720 },
    });
    if (sources.length === 0) return { error: 'no-sources' };
    const matched = sources.find((s) => String(s.display_id) === String(activeDisplay.id));
    const chosen = matched ?? sources[0];
    const thumbnail = chosen.thumbnail;
    if (thumbnail.isEmpty()) return { error: 'empty-thumbnail' };
    const jpegBuffer = thumbnail.toJPEG(60);
    return `data:image/jpeg;base64,${jpegBuffer.toString('base64')}`;
  } catch (err) {
    console.error('[LiveAssist] frame capture failed:', err);
    return { error: 'capture-exception', message: err?.message || String(err) };
  }
});

// --- Computer Use (nut.js MCP) macOS permission onboarding ---
// The computer-use MCP child runs as Electron-as-Node off this app bundle, so
// it inherits Crux's TCC grants. The OS only lets the *user* grant these, so we
// detect status here and the renderer walks them to System Settings.
//   • Accessibility  — mouse/keyboard control; takes effect live.
//   • Screen Recording — screenshots; macOS caches the decision at launch, so a
//     fresh grant only registers after the app restarts.
const SCREEN_CAPTURE_PANE =
  'x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture';
const ACCESSIBILITY_PANE =
  'x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility';

// Snapshot the Screen Recording grant at process launch. macOS only re-reads
// the TCC decision on a new launch, so if the app started without it, a grant
// made mid-session won't actually let us capture until restart — the renderer
// compares this against the live status to decide when to show "Restart Crux".
const screenRecordingAtLaunch =
  process.platform === 'darwin' ? systemPreferences.getMediaAccessStatus('screen') : 'granted';

ipcMain.handle('computer-use:check-permissions', () => {
  if (process.platform !== 'darwin') {
    // Windows nut.js needs no TCC; treat as ready so the gate is a no-op.
    return { accessibility: 'granted', screenRecording: 'granted', screenRecordingAtLaunch: 'granted' };
  }
  return {
    accessibility: systemPreferences.isTrustedAccessibilityClient(false)
      ? 'granted'
      : 'denied',
    // 'granted' | 'denied' | 'restricted' | 'not-determined'
    screenRecording: systemPreferences.getMediaAccessStatus('screen'),
    screenRecordingAtLaunch,
  };
});

// Fires the native "Crux would like to control this computer" prompt that
// deep-links to the Accessibility pane. No-op off macOS.
ipcMain.handle('computer-use:request-accessibility', () => {
  if (process.platform !== 'darwin') return { accessibility: 'granted' };
  const granted = systemPreferences.isTrustedAccessibilityClient(true);
  return { accessibility: granted ? 'granted' : 'denied' };
});

ipcMain.on('computer-use:open-permission-settings', (_, which) => {
  if (process.platform !== 'darwin') return;
  shell.openExternal(which === 'screen-recording' ? SCREEN_CAPTURE_PANE : ACCESSIBILITY_PANE);
});

// Clean relaunch so a freshly-granted Screen Recording permission is picked up
// (macOS only re-reads the TCC decision on a new process launch).
ipcMain.on('computer-use:relaunch', () => {
  app.relaunch();
  app.quit();
});

// --- Overlay mouse forwarding + content-sizing (per sending overlay window) ---
// Resolve which overlay panel window sent an IPC message, so resize/move/
// click-through act on that exact window (control vs answer) and never the main
// window. Returns null for any non-overlay sender.
const senderOverlayPanel = (event) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  return win && !win.isDestroyed() && overlayPanelWindows.has(win) ? win : null;
};

ipcMain.on('set-ignore-mouse', (event, ignore, opts) => {
  const win = senderOverlayPanel(event);
  if (win) win.setIgnoreMouseEvents(ignore, opts || {});
});

// Renderer reports the bounding size of its visible content; size the window to
// fit. This is what keeps overlay panels small (content-sized) instead of
// full-screen — so a GPU/compositor failure can only black out the tiny panel
// region, never the whole desktop.
ipcMain.on('overlay:resize-to-content', (event, size) => {
  const win = senderOverlayPanel(event);
  if (!win) return;
  const w = Math.max(1, Math.round(size?.width || 0));
  const h = Math.max(1, Math.round(size?.height || 0));
  if (w <= 1 || h <= 1) return;
  const [cw, ch] = win.getSize();
  if (cw === w && ch === h) return;
  win.setSize(w, h, false);
});

// Drag: renderer reports a cursor delta from a drag handle; move the panel
// window by it (small windows are dragged by moving the OS window, not by
// repositioning a CSS element inside a full-screen sheet).
ipcMain.on('overlay:move-by', (event, delta) => {
  const win = senderOverlayPanel(event);
  if (!win) return;
  const [x, y] = win.getPosition();
  win.setPosition(Math.round(x + (delta?.dx || 0)), Math.round(y + (delta?.dy || 0)), false);
});

function showAnswerWindow() {
  if (!answerWindow || answerWindow.isDestroyed()) return;
  // Never show the answer surface unless the control overlay is actually up —
  // guards against a late show landing after the overlay was hidden.
  if (!overlayWindow || overlayWindow.isDestroyed() || !overlayWindow.isVisible()) return;
  try {
    answerWindow.setAlwaysOnTop(true, 'screen-saver');
    answerWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  } catch { /* ignore */ }
  if (!answerWindow.isVisible()) answerWindow.showInactive(); // never steal focus from the pill
  setOverlayThrottlingAllowed(answerWindow, false); // active while shown
}

// The control window owns the show/hide decision for the answer surface (based
// on showResponseBox + message presence + live mode) and drives it here. The
// answer window is created ON DEMAND the first time it's actually needed — so
// an overlay session that never produces a response never spins one up. Once
// created it stays warm (hidden) and is reused.
ipcMain.on('overlay:set-answer-visible', (_event, visible) => {
  answerShouldBeVisible = !!visible;
  if (visible) {
    if (!answerWindow || answerWindow.isDestroyed()) {
      createAnswerWindow();   // shows itself on did-finish-load if still wanted
      positionAnswerWindow();
      return;
    }
    showAnswerWindow();
  } else if (answerWindow && !answerWindow.isDestroyed()) {
    try { answerWindow.hide(); } catch { /* ignore */ }
  }
});

// Renderer pushes its current billing.isPaid here so main-process code paths
// (global shortcut, tray) can refuse to open overlay for unpaid users.
ipcMain.on('set-paid-status', (_, paid) => {
  isUserPaid = !!paid;
});

// Renderer mirrors `isAgentWorking` here so a soft-close that lands while
// the agent is producing a response can defer the backend shutdown until
// the response finishes. When the renderer flips back to idle and a
// shutdown is pending, the deferred path runs.
ipcMain.on('set-agent-working', (_, working) => {
  agentWorking = !!working;
  if (!agentWorking && pendingSoftShutdown) {
    void performSoftShutdown();
  }
});

// User clicked the "Restart to update" pill in the TitleBar.
ipcMain.on('restart-to-update', () => {
  quitAndInstallNow();
});

// --- Overlay Mode ---
ipcMain.on('set-overlay-mode', (_, enabled, payload) => {
  if (!mainWindow || mainWindow.isDestroyed()) return;

  if (enabled) {
    if (!isUserPaid) {
      mainWindow.webContents.send('overlay-blocked-unpaid');
      return;
    }
    const sessionId = payload?.sessionId || null;
    activateOverlay(sessionId);
    mainWindow.hide();
    mainWindow.webContents.send('overlay-mode-changed', true);
  } else {
    const sessionId = payload?.sessionId || null;
    if (overlayWindow && !overlayWindow.isDestroyed()) {
      hideOverlayWindow('set-overlay-mode-false');
    }
    mainWindow.show();
    mainWindow.focus();
    mainWindow.webContents.send('overlay-mode-changed', false);
    if (sessionId) {
      mainWindow.webContents.send('overlay-session-update', sessionId);
    }
  }
});

// --- Overlay session update forwarding ---
ipcMain.on('overlay-session-update', (_, sessionId) => {
  mainWindow?.webContents.send('overlay-session-update', sessionId);
});

// Control overlay window → answer window session sync. The control window owns
// session selection/creation; mirror its sessionId into the answer window (and
// remember it for crash-recovery) so the response box streams the same chat.
ipcMain.on('overlay:control-session', (_event, sessionId) => {
  activeOverlaySessionId = sessionId || null;
  if (answerWindow && !answerWindow.isDestroyed()) {
    try { answerWindow.webContents.send('overlay-activate', sessionId || null); } catch { /* ignore */ }
  }
});

// Boot sequence: start the local backend child, wait for /api/health, then
// create the main window so the renderer never sees a missing backend on
// first paint. If the backend fails to start the user gets an error dialog
// instead of an opaque blank window.
const bootApp = async () => {
  // Load any persisted JWT so the backend boots already-authenticated and
  // SSE / session-init calls don't 401 before the renderer gets a chance
  // to call /api/internal/set-token. Safe to read at this point — safeStorage
  // requires whenReady which has already fired.
  const initialJwt = readJwt();

  // Per-install encryption key — used by the bundled backend to encrypt
  // per-user secrets at rest (MCP tokens, future fields). Generated on
  // first launch, persisted via safeStorage. Same OS-keychain protection
  // as the JWT, but never leaves the main process.
  const encryptionKey = getOrCreateEncryptionKey();

  // Per-install opencode server password — protects the spawned opencode
  // HTTP server (localhost:4000+) from other processes on the same machine.
  // Generated on first launch, same safeStorage pattern as the encryption key.
  const opencodeServerPassword = getOrCreateOpencodeServerPassword();

  try {
    backendPort = await startBackend({
      initialJwt,
      encryptionKey,
      opencodeServerPassword,
      onCrashFatal: (err) => {
        // Errors are forwarded to the analytics dashboard via errorTracker.
        const detail = err?.message || String(err);
        dialog.showErrorBox(
          'Crux backend stopped responding',
          `The local backend keeps crashing. Please contact support.\n\nDetails: ${detail}`,
        );
      },
    });
  } catch (err) {
    backendStartError = err;
    dialog.showErrorBox(
      'Could not start Crux backend',
      `${err?.message || err}\n\nPlease contact support.`,
    );
    app.exit(1);
    return;
  }
  // Background-mode autolaunch path: when the OS started us at login with
  // openAsHidden (macOS) or --hidden (Windows), don't spawn the main window.
  // The tray icon already provides discoverability and the global shortcut
  // is the primary entry point. Backend is up; everything's ready for the
  // first Cmd+Shift+Space.
  const launchedHidden = wasLaunchedHidden();
  if (!launchedHidden) {
    createWindow();
  } else if (!readJwt()) {
    // Edge case: OS auto-launched us hidden but the user is no longer
    // authenticated (auth.enc deleted, session revoked from another device,
    // etc.). A tray-only boot would be invisible AND useless since the
    // shortcut is JWT-gated below. Force the main window so the user can
    // re-auth instead of leaving a zombie process.
    console.log('[main] launched hidden but no JWT. Forcing main window for re-auth');
    createWindow();
  } else {
    console.log('[main] launched hidden. Tray-only boot');
  }

  // Ask once whether the user wants Crux to launch at OS login. Packaged-only
  // (see autolaunch-consent.js). Fire-and-forget: any failure here shouldn't
  // block the app from rendering. Skip when background mode is already on,
  // since enabling background mode also flipped the login item — asking again
  // would be redundant.
  if (!getBackgroundMode()) {
    maybePromptAutoLaunch({ parentWindow: mainWindow }).catch((err) => {
      console.warn('[main] auto-launch consent failed:', err?.message || err);
    });
  }

  // Auto-update — checks GitHub Releases in the background. When a new
  // version is downloaded, the renderer shows a "Restart to update" pill
  // (TitleBar). Click → quitAndInstallNow(). Falls back to install-on-quit.
  // No-op in dev mode.
  startAutoUpdater({ getMainWindow: () => mainWindow });

  // Arm the global shortcut + tray now that the backend is healthy. Two gates:
  // user opted into background mode (preferences.json), AND a JWT exists
  // (so a fresh install / signed-out user never gets a working shortcut).
  // First-launch default for the pref is ON; the JWT gate keeps things off
  // until the user actually signs in.
  if (getBackgroundMode() && readJwt()) {
    enableBackgroundMode();
  }
};

app.on('before-quit', () => {
  stopAutoUpdater();
  teardownBackgroundMode();
});

app.whenReady().then(bootApp);

app.on('window-all-closed', () => {
  if (app.isQuitting) {
    app.quit();
    return;
  }
  // Background mode owns the tray + global shortcut — keep the Electron
  // process alive after the main window destroys so the user can reopen
  // from tray. Without this gate, soft-close on Windows/Linux would fully
  // exit because `window-all-closed` defaults to `app.quit()` there.
  if (getBackgroundMode()) return;
  if (process.platform !== 'darwin') app.quit();
});

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) createWindow();
});

// A GPU-process crash can leave the overlay's transparent full-screen surface
// unpainted — i.e. solid black across the desktop — even though its renderer is
// fine. If the overlay is currently shown when that happens, rebuild it to get
// a fresh GPU surface. (Other windows recover on their own.)
app.on('child-process-gone', (_event, details) => {
  if (details?.type === 'GPU' && overlayWindow && !overlayWindow.isDestroyed() && overlayWindow.isVisible()) {
    recreateOverlayAfterCrash(`gpu-process-gone:${details?.reason || 'unknown'}`);
  }
});
