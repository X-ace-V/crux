import { app, BrowserWindow, Menu, ipcMain, dialog, shell, screen, desktopCapturer, session, systemPreferences, clipboard, nativeTheme } from 'electron';
import fs from 'fs';
import os from 'os';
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

// Keep the app name "Crux" (package.json's "name" is "frontend"). This drives
// the safeStorage keychain account and the Windows AppUserModelID — kept stable
// across dev and packaged so both share the same encryption-key account. The
// on-disk DATA location is NOT derived from this anymore; it's resolved
// explicitly by resolveCruxRoot() below so dev and packaged land in the exact
// same place. Must run before any app.getPath()/app.isPackaged-dependent path.
app.setName('Crux');

// The single Crux data root, shared by dev AND packaged builds. Mirrors
// backend/utils/cruxDataDir.ts EXACTLY — keep the two in sync. We use the OS
// "local" (non-roaming) app-data dir so databases/caches don't roam:
//   Windows: %LOCALAPPDATA%\Crux               (AppData\Local\Crux)
//   macOS:   ~/Library/Application Support/Crux
//   Linux:   ~/.local/share/crux
const resolveCruxRoot = () => {
  switch (process.platform) {
    case 'win32': {
      const localAppData = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
      return path.join(localAppData, 'Crux');
    }
    case 'darwin':
      return path.join(os.homedir(), 'Library', 'Application Support', 'Crux');
    default:
      return path.join(os.homedir(), '.local', 'share', 'crux');
  }
};

// Anchor BOTH Electron (userData) and the spawned backend (CRUX_DATA_DIR) at the
// same root so the desktop UI and the remote channels always read/write ONE
// store — no dev/prod split. Electron/Chromium clutter (Cache, Cookies, Local
// Storage, Network, GPUCache, Preferences, plus our auth.enc / key.enc /
// opencode-pw.enc / preferences.json) is tucked into a hidden `.system/`
// subfolder in BOTH dev and packaged so the Crux root only shows the per-user
// data folder — identical on-disk layout everywhere. CRUX_DATA_DIR points at the
// root (inherited by the backend via process.env) so `<root>/<username>/` sits
// at the top. Must run before any app.getPath('userData') call.
{
  const cruxRoot = resolveCruxRoot();
  const systemDir = path.join(cruxRoot, '.system');
  try { fs.mkdirSync(systemDir, { recursive: true }); } catch {}
  app.setPath('userData', systemDir);
  process.env.CRUX_DATA_DIR = process.env.CRUX_DATA_DIR || cruxRoot;
  if (process.platform === 'darwin') {
    // dot-prefix already hides from Finder; `chflags hidden` makes it stick
    // even with "Show Hidden Files" toggled.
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
import { getOrCreateBetterAuthSecret } from './auth-secret.js';
import { startAutoUpdater, stopAutoUpdater, quitAndInstallNow, checkForUpdatesNow } from './auto-updater.js';
import { maybePromptAutoLaunch } from './autolaunch-consent.js';
import {
  configure as configureBackgroundMode,
  enable as enableBackgroundMode,
  disable as disableBackgroundMode,
  teardown as teardownBackgroundMode,
  wasLaunchedHidden,
} from './background-mode.js';
import { getBackgroundMode, setBackgroundMode, getIntroSeen, setIntroSeen, getLastRunVersion, setLastRunVersion } from './preferences.js';
import { appendUpdateLog } from './update-log.js';
import { registerTerminalIpc } from './terminal-manager.js';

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

// Dev-only DevTools toggle. devTools is already gated to !app.isPackaged at the
// webPreferences level (see createWindow), so packaged builds have no DevTools
// subsystem and this never registers there. Wiring it at the app level covers
// EVERY window uniformly — main, overlay, annotation — so F12 / Ctrl+Shift+I
// (Cmd+Opt+I on macOS) toggles DevTools on whichever window has focus.
if (isDev) {
  app.on('web-contents-created', (_e, contents) => {
    contents.on('before-input-event', (event, input) => {
      if (input.type !== 'keyDown') return;
      const key = (input.key || '').toLowerCase();
      const isToggle =
        key === 'f12' ||
        ((input.control || input.meta) && input.shift && key === 'i');
      if (isToggle) {
        contents.toggleDevTools();
        event.preventDefault();
      }
    });

    // Forward renderer console to the terminal. The overlay window is
    // focusable:false so F12 can't reach it — without this its console.log
    // output would be unreachable in dev. Electron 40 delivers a single event
    // object; older versions pass (event, level, message, …) — handle both.
    contents.on('console-message', (...a) => {
      const msg = a[0] && typeof a[0] === 'object' && 'message' in a[0] ? a[0].message : a[2];
      if (typeof msg !== 'string') return;
      const win = BrowserWindow.fromWebContents(contents);
      const label = win === overlayWindow ? 'overlay' : win === mainWindow ? 'main' : 'renderer';
      console.log(`[${label}] ${msg}`);
    });
  });
}

// Overlay + annotation windows are hidden from screen capture via
// setContentProtection so Live Assist's grounding screenshots AND the 1fps
// stream never include the Crux panel. Otherwise the panel occludes the very UI
// the model is trying to locate (the right-side controls under it), and those
// marks drift off-screen. ON by default (the original behavior); set
// CRUX_SHOW_OVERLAY=1 to disable it when recording demo videos of the overlay.
const overlayContentProtection = process.env.CRUX_SHOW_OVERLAY !== '1';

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
  if (!overlayWindow || overlayWindow.isDestroyed()) return;
  stopOverlayTopmostWatch(); // nothing to keep on top while hidden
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
  const betterAuthSecret = getOrCreateBetterAuthSecret();
  backendPort = await startBackend({
    initialJwt,
    encryptionKey,
    opencodeServerPassword,
    betterAuthSecret,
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
      // Carry the overlay's current session back to the desktop so the shortcut
      // lands on the same conversation, exactly like the top-right button does.
      if (currentSessionId) mainWindow.webContents.send('overlay-session-update', currentSessionId);
    } else {
      // Soft-close had destroyed the desktop window; recreate it (focusMainWindow
      // reboots the backend + window) and carry the session into the fresh
      // renderer via pendingMainSessionRoute.
      if (currentSessionId) pendingMainSessionRoute = currentSessionId;
      await focusMainWindow();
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
    pendingActivation = { sessionId: currentSessionId };
    return;
  }
  // Open the overlay on whatever session the user is currently on. This is null
  // (fresh new chat) when Crux was idle in the tray, because soft-close wiped it.
  activateOverlay(currentSessionId);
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

// When the overlay hands control back to the desktop but soft-close had already
// destroyed the main window, we recreate it and replay this session route once
// its renderer finishes loading — so the freshly-booted desktop lands on the
// session the user was on in the overlay instead of a blank new chat.
let pendingMainSessionRoute = null;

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
const installSessionCookies = async (cookieHeader, maxAgeSeconds) => {
  if (!cookieHeader || typeof cookieHeader !== 'string') return;
  let parsed;
  try {
    parsed = new URL(HOSTED_URL);
  } catch {
    return;
  }
  const isHttps = parsed.protocol === 'https:';
  // The relayed Cookie header only carries name=value (the original Max-Age is
  // gone), so set an explicit expirationDate or Chromium treats these as
  // session cookies and drops them on quit — that's why Google sign-in didn't
  // persist while email (which keeps its server Max-Age) did. Mirror the
  // backend session length; fall back to 30 days if it wasn't relayed.
  const ttlSeconds = typeof maxAgeSeconds === 'number' && maxAgeSeconds > 0
    ? maxAgeSeconds
    : 60 * 60 * 24 * 30;
  const expirationDate = Math.floor(Date.now() / 1000) + ttlSeconds;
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
        expirationDate,
      });
      installed += 1;
    } catch (err) {
      console.warn(`[signin] failed to set cookie ${name}:`, err?.message || err);
    }
  }
  console.log(`[signin] installed ${installed} session cookie(s) on ${HOSTED_URL}`);
};

// Auth lifecycle broadcast — sign-in/sign-out happen in the main window's
// renderer, but the pre-created overlay window never unmounts, so it must be
// told explicitly to start/stop its authenticated loops (SSE reconnect,
// status polls) or it hammers the backends with 401s after logout.
const broadcastAuthState = (channel) => {
  for (const win of BrowserWindow.getAllWindows()) {
    if (win.isDestroyed()) continue;
    try { win.webContents.send(channel); } catch { /* window mid-teardown */ }
  }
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
    const { jwt, cookies, cookieMaxAgeSeconds } = await res.json();
    if (!jwt) throw new Error('Bridge response missing jwt');

    await installSessionCookies(cookies, cookieMaxAgeSeconds);
    writeJwt(jwt);
    broadcastAuthState('auth-signed-in');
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
// The session the user is actively on, shared across the desktop window and the
// overlay so the global shortcut can carry it between them. Kept fresh by both
// renderers (current-session:update) and by activateOverlay. WIPED to null when
// Crux goes fully idle in the tray (soft-close), so a cold shortcut from the
// background opens a fresh new chat instead of resurrecting old work.
let currentSessionId = null;
let overlayDisplayListenersAttached = false; // attach screen.on(...) only once
let lastOverlayRecreateAt = 0; // throttle crash-recovery recreates (anti-loop)
// Overlay panel windows (currently just the single content-sized control
// window). Tracked so the per-window resize/move/click-through IPC can target
// the exact window that sent a message and never act on the main window.
const overlayPanelWindows = new Set();
let screenStreamInterval = null; // interval ID for continuous screen capture

// preload.cjs exposes a powerful electronAPI (JWT, screen capture, native file
// open) to whatever origin the WebContents ends up on. Pinning both windows to
// their own bundled content is what stops a stray navigation (dropped link,
// redirect, window.open) from handing that surface to a remote origin.
function isAppOrigin(targetUrl) {
  return isDev ? targetUrl.startsWith('http://localhost:5173') : targetUrl.startsWith('file://');
}

function applyNavigationGuards(win) {
  win.webContents.on('will-navigate', (event, targetUrl) => {
    if (isAppOrigin(targetUrl)) return;
    event.preventDefault();
    if (/^https?:\/\//i.test(targetUrl)) shell.openExternal(targetUrl);
  });
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
}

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

  // A renderer crash (OOM, GPU fault, etc.) leaves the main window blank with no
  // way back. Reload it so it self-heals instead of stranding the user on a white
  // screen. Throttled so a crash-on-load can't spin into a tight reload loop.
  let lastMainReloadAt = 0;
  mainWindow.webContents.on('render-process-gone', (_e, details) => {
    console.warn(`[main] renderer gone: ${details && details.reason}`);
    const now = Date.now();
    if (now - lastMainReloadAt < 3000) return;
    lastMainReloadAt = now;
    if (mainWindow && !mainWindow.isDestroyed()) {
      try { mainWindow.reload(); } catch (err) {
        console.warn('[main] reload after crash failed:', err && err.message);
      }
    }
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
    // App is now fully idle in the tray — drop the carried session so the next
    // cold shortcut press opens a fresh new chat, not stale work.
    currentSessionId = null;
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
    if (pendingMainSessionRoute) {
      mainWindow.webContents.send('overlay-session-update', pendingMainSessionRoute);
      pendingMainSessionRoute = null;
    }
  });

  // When main window closes, destroy the overlay and quit
  mainWindow.on('closed', () => {
    mainWindow = null;
    if (overlayWindow && !overlayWindow.isDestroyed()) {
      overlayPanelWindows.delete(overlayWindow);
      overlayWindow.destroy();
      overlayWindow = null;
    }
  });

  applyNavigationGuards(mainWindow);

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

// Keep the overlay genuinely on top across app switches. setAlwaysOnTop is not
// sticky on any desktop OS: launching/focusing another app (Explorer, an image
// viewer, a fullscreen window) can quietly demote a topmost window below it, and
// there is no cross-process "another app came forward" event to react to. So we
// re-assert topmost on a light interval while the overlay is shown. This is
// cross-platform on purpose — Windows, macOS and Linux all exhibit the demotion.
let overlayTopmostTimer = null;
function startOverlayTopmostWatch() {
  stopOverlayTopmostWatch();
  overlayTopmostTimer = setInterval(() => {
    if (!overlayWindow || overlayWindow.isDestroyed() || !overlayWindow.isVisible()) {
      stopOverlayTopmostWatch();
      return;
    }
    assertOverlayTopmost();
  }, 500);
}
function stopOverlayTopmostWatch() {
  if (overlayTopmostTimer) {
    clearInterval(overlayTopmostTimer);
    overlayTopmostTimer = null;
  }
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

// The menu-bar strip height for a display: full bounds minus work area at the
// top. 0 on platforms/displays without a top strip (e.g. Windows taskbar is at
// the bottom); larger on notched MacBooks.
function menuBarHeightFor(display) {
  return Math.max(0, display.workArea.y - display.bounds.y);
}

// Pre-create overlay window (hidden) so activation is instant
function createOverlayWindow() {
  if (overlayWindow && !overlayWindow.isDestroyed()) return;

  // Fixed full-display transparent window — never moved or resized after
  // creation. On Windows a transparent window whose geometry changes desyncs
  // from the Chromium paint by a frame (the OS moves/resizes on one frame, the
  // renderer repaints the new region a frame later), which is what made the
  // cluster flicker and left-shift on open and on app-switch. A window that
  // never changes geometry is laid out entirely in CSS, so nothing moves at the
  // OS level and there is nothing to desync. It can't black out the desktop:
  // it's transparent + content-protected, exactly like the annotation window.
  // Full `bounds` (not workArea) so the window starts at y=0 and the DOM can
  // paint the compact island inside the menu-bar/notch row.
  const primaryDisplay = screen.getPrimaryDisplay();
  const displayBounds = primaryDisplay.bounds;

  overlayWindow = new BrowserWindow({
    x: displayBounds.x,
    y: displayBounds.y,
    width: displayBounds.width,
    height: displayBounds.height,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    alwaysOnTop: true,
    skipTaskbar: true,
    resizable: false,
    movable: false,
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
  overlayWindow.setContentProtection(overlayContentProtection);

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

  applyNavigationGuards(overlayWindow);

  // menuBarHeight rides in on the URL so the renderer can lay out the docked
  // cluster / notch island on first paint, before any IPC arrives.
  const overlayQuery = `overlay=true&menuBarHeight=${menuBarHeightFor(primaryDisplay)}`;
  if (isDev) {
    overlayWindow.loadURL(`http://localhost:5173?${overlayQuery}`);
  } else {
    const indexPath = path.join(__dirname, '../dist/index.html');
    const fileUrl = pathToFileURL(indexPath).href;
    overlayWindow.loadURL(`${fileUrl}?${overlayQuery}`);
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

// ── Live Assist annotation surface ──────────────────────────────────────────
// A full-screen, transparent, ALWAYS click-through window where Live Assist
// draws its on-screen annotations (circles, arrows, paths, sketches). Like
// the control overlay it is content-protected — invisible to screen capture
// and screen shares — and never focusable, so it can't steal input or block
// a single click. Created lazily on the first annotation, kept warm after.
let annotationWindow = null;

function ensureAnnotationWindow(display) {
  const b = display.bounds;
  if (annotationWindow && !annotationWindow.isDestroyed()) {
    annotationWindow.setBounds(b);
    return annotationWindow;
  }
  annotationWindow = new BrowserWindow({
    x: b.x,
    y: b.y,
    width: b.width,
    height: b.height,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    alwaysOnTop: true,
    skipTaskbar: true,
    resizable: false,
    movable: false,
    focusable: false,
    hasShadow: false,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      devTools: !app.isPackaged,
    },
  });
  // Pure visual layer — every click falls through to whatever is underneath.
  annotationWindow.setIgnoreMouseEvents(true);
  // One level ABOVE the overlay panel (also screen-saver) so marks drawn on
  // controls sitting under the panel render on top of it, not hidden behind.
  annotationWindow.setAlwaysOnTop(true, 'screen-saver', 1);
  annotationWindow.setContentProtection(overlayContentProtection);
  if (process.platform === 'darwin') {
    try { annotationWindow.setHiddenInMissionControl(true); } catch { /* older macOS */ }
    try { annotationWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true }); } catch { /* ignore */ }
  }
  applyNavigationGuards(annotationWindow);
  if (isDev) {
    annotationWindow.loadURL('http://localhost:5173?annotation=true');
  } else {
    const indexPath = path.join(__dirname, '../dist/index.html');
    annotationWindow.loadURL(`${pathToFileURL(indexPath).href}?annotation=true`);
  }
  annotationWindow.on('close', (e) => {
    if (!app.isQuitting) {
      e.preventDefault();
      annotationWindow.hide();
    }
  });
  // No crash-recreate loop here — the next live-annotations:show rebuilds it.
  annotationWindow.webContents.on('render-process-gone', (_e, details) => {
    if (details?.reason === 'clean-exit') return;
    try { annotationWindow.destroy(); } catch { /* ignore */ }
    annotationWindow = null;
  });
  return annotationWindow;
}

function hideAnnotationWindow() {
  if (!annotationWindow || annotationWindow.isDestroyed()) return;
  try {
    annotationWindow.webContents.send('live-annotations:clear');
    annotationWindow.hide();
  } catch { /* ignore */ }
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

  // Remember which session is on the overlay so crash-recovery can restore it,
  // and treat it as the live shared session the shortcut carries between screens.
  activeOverlaySessionId = sessionId;
  currentSessionId = sessionId;

  // Pin the overlay to the full bounds (y=0, menu-bar row included) of the
  // display the desktop window is on, so it covers exactly one monitor and the
  // CSS-positioned cluster lands where expected. mainWindow can be null if the
  // desktop window was closed but the overlay survived — fall back to the
  // primary display. This is the only setBounds call; the window never moves or
  // resizes again while shown, which is what keeps the cluster from
  // flickering/left-shifting.
  const mainBounds = (mainWindow && !mainWindow.isDestroyed())
    ? mainWindow.getBounds()
    : null;
  const display = mainBounds
    ? screen.getDisplayMatching(mainBounds)
    : screen.getPrimaryDisplay();
  const displayBounds = display.bounds;
  overlayWindow.setBounds({
    x: displayBounds.x,
    y: displayBounds.y,
    width: displayBounds.width,
    height: displayBounds.height,
  }, false);

  // Re-assert float-above-everything right before showing — macOS may have
  // dropped it since the last show (app/Space switch, fullscreen entry).
  assertOverlayTopmost();

  // Send session data to overlay React app
  overlayWindow.webContents.send('overlay-activate', sessionId || null);

  overlayWindow.show();
  setOverlayThrottlingAllowed(overlayWindow, false); // active while shown
  startOverlayTopmostWatch(); // keep it above apps focused after this point

  // NOTE: there is no longer a separate "answer" window. The response box now
  // lives inside the content-sized control window cluster (OverlayRoot), so the
  // overlay is a SINGLE window — no second app instance/SSE/session to spin up
  // on open (that duplicate instance was overwhelming the local backend and
  // hanging the desktop + overlay). One window also can't black out the desktop
  // because it's content-sized.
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

  // Only the bundled app renderer gets sensitive permissions; remote content
  // (e.g. the OAuth popup) is denied outright. `media` = mic for STT;
  // `display-capture` pairs with setDisplayMediaRequestHandler for live assist.
  const APP_GRANTED_PERMISSIONS = new Set(['media', 'display-capture']);
  const isPermissionAllowed = (permission, origin) =>
    APP_GRANTED_PERMISSIONS.has(permission) && isAppOrigin(origin || '');

  session.defaultSession.setPermissionRequestHandler((webContents, permission, callback) => {
    callback(isPermissionAllowed(permission, webContents?.getURL?.()));
  });
  session.defaultSession.setPermissionCheckHandler((webContents, permission, requestingOrigin) => {
    return isPermissionAllowed(permission, requestingOrigin || webContents?.getURL?.());
  });

  // Prime every macOS permission at startup so nothing prompts mid-response:
  // mic (STT), Screen Recording (frames + grounding captures), Accessibility
  // (AX-tree annotation grounding). The screen prompt only fires on a real
  // capture attempt, so make a throwaway 1x1 request when not yet granted.
  if (process.platform === 'darwin') {
    systemPreferences.askForMediaAccess('microphone').then((granted) => {
      console.log(`[Mic] macOS microphone access: ${granted ? 'granted' : 'denied'}`);
    });
    if (systemPreferences.getMediaAccessStatus('screen') !== 'granted') {
      desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 1, height: 1 } })
        .catch(() => { /* denied - the in-app permission banner handles guidance */ });
    }
    const axTrusted = systemPreferences.isTrustedAccessibilityClient(true);
    console.log(`[AX] macOS accessibility access: ${axTrusted ? 'granted' : 'prompted'}`);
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

// Clipboard — packaged builds load the renderer over file://, which is NOT a
// secure context, so `navigator.clipboard` is undefined and every Copy button
// fails silently. Route writes through the main process where the native
// `clipboard` module always works, regardless of context or platform.
ipcMain.handle('clipboard:write-text', (_, text) => {
  clipboard.writeText(String(text ?? ''));
  return true;
});

// In-app terminal — PTY lifecycle + I/O channels (see terminal-manager.js).
registerTerminalIpc();

// Backend discovery — renderer needs the dynamically-chosen local port +
// the hosted base URL (which differs between dev and packaged builds).
ipcMain.handle('get-backend-port', () => getBackendPort());
ipcMain.handle('get-hosted-url', () => HOSTED_URL);

// Bash approval sound — plays ONE alert when a No Access command is waiting on
// Allow/Deny. The main window and the overlay both fire this IPC for the same
// event, so dedupe by approvalId here to guarantee a single sound.
// shell.beep() maps to NSBeep on macOS, which plays at the separate "alert
// volume" — commonly muted on user machines, so prod users heard nothing.
// afplay a system sound through the normal output instead; beep is the fallback.
const playApprovalSound = () => {
  if (process.platform === 'darwin') {
    execFile('afplay', ['/System/Library/Sounds/Glass.aiff'], (err) => {
      if (err) shell.beep();
    });
  } else {
    shell.beep();
  }
};
const beepedApprovals = new Set();
ipcMain.on('bash-approval-pending', (_evt, approvalId) => {
  if (!approvalId || beepedApprovals.has(approvalId)) return;
  beepedApprovals.add(approvalId);
  // Bound the set so it can't grow unbounded over a long-lived session.
  if (beepedApprovals.size > 200) beepedApprovals.delete(beepedApprovals.values().next().value);
  playApprovalSound();
});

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
  if (ok) broadcastAuthState('auth-signed-in');
  if (ok && getBackgroundMode()) {
    try { enableBackgroundMode(); } catch (err) {
      console.warn('[main] enableBackgroundMode after sign-in failed:', err?.message || err);
    }
  }
  return ok;
});
ipcMain.handle('jwt-clear', () => {
  const ok = clearJwt();
  broadcastAuthState('auth-signed-out');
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

// One-time intro video. The renderer asks whether to play it on boot; after
// the video ends or is skipped it reports back, and we persist the flag so it
// never plays again. Persisted in userData/preferences.json.
ipcMain.handle('intro-seen-get', () => getIntroSeen());
ipcMain.handle('intro-seen-set', () => {
  try {
    return !!setIntroSeen(true);
  } catch (err) {
    console.warn('[main] failed to persist intro-seen:', err?.message || err);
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
      // macOS vibrancy materials follow the system appearance: under a Light
      // system theme 'sidebar' frosts LIGHT, but Glass paints dark-navy tints
      // + white text on top → washed-out, low-contrast bleed-through. Pin the
      // app appearance to dark while Glass is on so the dark frosted material
      // renders regardless of the user's macOS Light/Dark setting; restore to
      // 'system' on exit so 'Auto' color mode tracks the OS again.
      nativeTheme.themeSource = enabled ? 'dark' : 'system';
      // setVibrancy samples the window's effective appearance at call time, so
      // applying it in the same tick we flip themeSource frosts the OLD (light)
      // appearance under a Light macOS theme — the washout bug. Null it, then
      // re-apply on the next tick once the dark appearance has propagated so the
      // NSVisualEffectView rebuilds DARK regardless of the system Light/Dark
      // setting. This is what makes Glass look identical in both system themes.
      mainWindow.setVibrancy(null);
      if (enabled) {
        const pinDarkFrost = () => {
          try { mainWindow?.setVibrancy('sidebar'); } catch { /* window gone */ }
        };
        setImmediate(pinDarkFrost);
        // Second pass: covers slower appearance propagation on some macOS
        // versions where the next-tick re-apply still samples light.
        setTimeout(pinDarkFrost, 120);
      }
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
  // tg:// opens the Telegram app directly for the connect flow — several ISPs
  // DNS-block t.me, so the https link can't be the only path. Everything else
  // stays http(s); arbitrary schemes through shell.openExternal are unsafe.
  if (url && (url.startsWith('https://') || url.startsWith('http://') || url.startsWith('tg://'))) {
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
  // Renderer owns the socket + streams; main only tears down the annotation
  // surface so no marks linger after Live Assist turns off.
  hideAnnotationWindow();
  return { ok: true };
});

// Annotation relay: the overlay control window (which owns the Live Assist
// WS) forwards drawing payloads here; main routes them to the dedicated
// annotation window on the right display.
ipcMain.on('live-annotations:show', (event, payload) => {
  if (!senderOverlayPanel(event)) return;
  if (!payload || !Array.isArray(payload.items)) return;
  let display = null;
  if (payload.displayId != null) {
    display = screen.getAllDisplays().find((d) => String(d.id) === String(payload.displayId)) || null;
  }
  if (!display) display = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
  const win = ensureAnnotationWindow(display);
  const deliver = () => {
    if (!win || win.isDestroyed()) return;
    try {
      win.webContents.send('live-annotations:render', payload);
      win.showInactive();
      // Keep marks above the overlay panel even if it re-asserted its level.
      win.moveTop();
    } catch { /* ignore */ }
  };
  if (win.webContents.isLoading()) win.webContents.once('did-finish-load', deliver);
  else deliver();
});

ipcMain.on('live-annotations:clear', (event) => {
  if (!senderOverlayPanel(event)) return;
  hideAnnotationWindow();
});

// A capture that returns no sources or an empty thumbnail is ambiguous: the
// Screen Recording grant may be missing, OR the display is just asleep/locked.
// We treat the capture attempt itself as ground truth and only consult the
// (laggy, launch-cached) TCC probe AFTER a real failure to label *why*. This is
// the fix for the false "screen access revoked" alert: getMediaAccessStatus
// can report 'not-granted' for the life of a process that was launched before
// the grant landed, even while desktopCapturer is capturing fine — so gating
// capture on the probe fired a terminal alert while the screen shared normally.
function classifyCaptureFailure(transientCode) {
  if (process.platform !== 'darwin') return { error: transientCode };
  const status = systemPreferences.getMediaAccessStatus('screen');
  if (status === 'granted') {
    // OS confirms the grant but capture still failed. If the grant landed
    // after this process launched, macOS has us bound to the old decision
    // until restart — tell the user to relaunch, not to "grant again".
    if (screenRecordingAtLaunch !== 'granted') return { error: 'screen-permission-restart', status };
    return { error: transientCode }; // genuinely transient (display asleep/locked)
  }
  // OS reports no grant — the user must (re)grant in System Settings.
  return { error: 'screen-permission-denied', status };
}

// Capture the display the cursor is currently on (not always sources[0]).
// desktopCapturer's display_id matches the string form of screen API's id.
// displayId rides along so on-screen annotations grounded against this frame
// render onto the same monitor it was captured from.
// Hide Crux's own overlay + annotation windows from THIS capture so grounding
// sees the user's real screen, not our panel sitting on top of the target.
// Content protection only affects screen capture — the user still sees the
// windows. Restored right after; a recording only misses Crux for this instant.
async function captureActiveDisplayFrame(thumbnailSize, jpegQuality, applyProtection = true) {
  const cursor = screen.getCursorScreenPoint();
  const activeDisplay = screen.getDisplayNearestPoint(cursor);
  // Re-protecting the Crux windows keeps them out of the grounding frame, but a
  // screen RECORDER sees that 60ms as the overlay blinking out. The always-on
  // 1fps stream would do this every second, so it skips protection
  // (applyProtection=false) and stays steady on camera. When protection is
  // globally on (not recording) the windows are already hidden, so the frame is
  // clean regardless; the on-demand grounding shot still protects, so accuracy
  // is unaffected.
  const cruxWins = applyProtection
    ? [overlayWindow, annotationWindow].filter((w) => w && !w.isDestroyed())
    : [];
  for (const w of cruxWins) { try { w.setContentProtection(true); } catch { /* ignore */ } }
  if (cruxWins.length) await new Promise((r) => setTimeout(r, 60)); // let the flag take effect
  try {
    const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize });
    if (sources.length === 0) return classifyCaptureFailure('no-sources');
    const matched = sources.find((s) => String(s.display_id) === String(activeDisplay.id));
    const chosen = matched ?? sources[0];
    if (chosen.thumbnail.isEmpty()) return classifyCaptureFailure('empty-thumbnail');
    const jpegBuffer = chosen.thumbnail.toJPEG(jpegQuality);
    return {
      dataUrl: `data:image/jpeg;base64,${jpegBuffer.toString('base64')}`,
      displayId: String(chosen.display_id || activeDisplay.id),
    };
  } finally {
    for (const w of cruxWins) { try { w.setContentProtection(overlayContentProtection); } catch { /* ignore */ } }
  }
}

ipcMain.handle('live-assist:capture-frame', async () => {
  try {
    return await captureActiveDisplayFrame({ width: 1280, height: 720 }, 60, false);
  } catch (err) {
    console.error('[LiveAssist] frame capture failed:', err);
    return { error: 'capture-exception', message: err?.message || String(err) };
  }
});

// Full-resolution capture for the annotation grounding/verification passes.
// The 1fps stream uses a 720p thumbnail to keep always-on costs down; locating
// a small button needs the real pixels, so this is captured on demand only.
//
// The zoom-refine pass crops a small region out of THIS frame and re-grounds it
// — so its sharpness ceilings refine accuracy. On a high-DPI display a 1920-wide
// cap throws away half the native detail before the crop, blurring small targets
// (DAW knobs, map labels). Capture at native width up to this bound instead;
// the crop sent to the model stays well under any provider image limit.
const HD_CAPTURE_MAX_WIDTH = 3840;
ipcMain.handle('live-assist:capture-frame-hd', async () => {
  try {
    const cursor = screen.getCursorScreenPoint();
    const activeDisplay = screen.getDisplayNearestPoint(cursor);
    const scale = activeDisplay.scaleFactor || 1;
    const nativeW = Math.round(activeDisplay.size.width * scale);
    const nativeH = Math.round(activeDisplay.size.height * scale);
    const w = Math.min(HD_CAPTURE_MAX_WIDTH, nativeW);
    const h = Math.round(nativeH * (w / nativeW));
    return await captureActiveDisplayFrame({ width: w, height: h }, 80);
  } catch (err) {
    console.error('[LiveAssist] HD frame capture failed:', err);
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

// No-op: the overlay is a fixed full work-area window laid out in CSS, so the
// renderer never resizes it. Kept only because the renderer still uses the
// presence of resizeOverlayToContent as a feature-detect for the modern overlay
// (see `windowed` in OverlayRoot). The old overlay:move-by /
// overlay:control-fullscreen channels are gone — nothing moves or resizes.
ipcMain.on('overlay:resize-to-content', () => {
  /* intentionally empty — overlay geometry is fixed; see createOverlayWindow */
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

// Manual "Check for updates" from Settings.
ipcMain.handle('updates:check-now', () => checkForUpdatesNow());

// Set at boot when the running version differs from the previous run's stamp
// (first launch after an update). Consumed one-shot by app:get-update-info so
// the post-update toast shows exactly once per install, surviving renderer
// remounts and reloads.
let pendingUpdatedFrom = null;

// Renderer pulls this on mount: current version plus, on the first call after
// an update, the version we came from. Pull (vs push) avoids racing a
// webContents that isn't listening yet.
ipcMain.handle('app:get-update-info', () => {
  const updatedFrom = pendingUpdatedFrom;
  pendingUpdatedFrom = null;
  return { version: app.getVersion(), updatedFrom };
});

// --- Overlay Mode ---
ipcMain.on('set-overlay-mode', (_, enabled, payload) => {
  if (enabled) {
    // Enabling is driven from the live desktop renderer, so a main window must
    // exist; bail if it somehow doesn't.
    if (!mainWindow || mainWindow.isDestroyed()) return;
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
    // Keep the shared slot coherent with the button return.
    currentSessionId = sessionId;
    // Soft-close may have destroyed the desktop window while we were in the
    // overlay (opened from the tray). Recreate it and carry the session into the
    // fresh renderer, instead of silently no-opping (the old early-return bug
    // that left the user stuck in the overlay with nowhere to switch to).
    if (!mainWindow || mainWindow.isDestroyed()) {
      if (sessionId) pendingMainSessionRoute = sessionId;
      void focusMainWindow();
      return;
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

// Both renderers (desktop + overlay) report their current session here whenever
// it changes, so the main process always knows the live session for the global
// shortcut — even while the reporting window is hidden. Not persisted: soft-close
// wipes it so a cold shortcut from the tray starts fresh.
ipcMain.on('current-session:update', (_, sessionId) => {
  currentSessionId = sessionId || null;
});

// Boot sequence: start the local backend child, wait for /api/health, then
// create the main window so the renderer never sees a missing backend on
// first paint. If the backend fails to start the user gets an error dialog
// instead of an opaque blank window.
const bootApp = async () => {
  // DMG-launch self-relocation (macOS LetsMove pattern). When Crux is opened
  // straight from the mounted .dmg — or the user launches the copy still sitting
  // on the disk image after dragging it across — the app is running from
  // /Volumes/… instead of /Applications. Move ourselves into /Applications and
  // relaunch from the real install location. This sits at the VERY TOP of the
  // boot flow on purpose: a successful move quits THIS instance and relaunches
  // the moved copy, so spawning the backend or creating a window here would just
  // be work thrown away when this doomed instance dies moments later. Packaged +
  // macOS only; unpackaged dev runs and non-mac platforms never relocate. The
  // single-instance lock is acquired at module top level, so this is the
  // earliest point in the boot flow we can hook without restructuring it.
  if (process.platform === 'darwin' && app.isPackaged && !app.isInApplicationsFolder()) {
    try {
      const moved = app.moveToApplicationsFolder({
        conflictHandler: (conflictType) => {
          // A stale Crux already sits in /Applications but isn't running —
          // replace it so the user ends up with this (freshly-launched) copy.
          if (conflictType === 'exists') return true;
          // A copy in /Applications is already running: we can't overwrite a
          // live app, so tell the user to quit it first and abort the move.
          // This launch simply keeps running from the DMG for now.
          if (conflictType === 'existsAndRunning') {
            dialog.showMessageBoxSync({
              type: 'info',
              title: 'Crux is already running',
              message: 'Another copy of Crux is already running from your Applications folder.',
              detail: 'Quit the running copy first, then open Crux from the disk image again to move it into Applications.',
              buttons: ['OK'],
            });
            return false;
          }
          return false;
        },
      });
      // A successful move quits + relaunches the moved copy for us — bail out of
      // the boot flow immediately so this about-to-die instance never spawns the
      // backend or a window.
      if (moved) return;
    } catch (err) {
      // moveToApplicationsFolder can throw on filesystem/permission edge cases.
      // This must never brick a launch — log it and boot normally from wherever
      // the app currently lives.
      console.warn('[main] move to /Applications failed:', err?.message || err);
    }
  }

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

  // Per-install better-auth secret — signs the MCP custom-OAuth state JWT so
  // OAuth connectors like Google Workspace work in the packaged app. Same
  // safeStorage pattern as the encryption key.
  const betterAuthSecret = getOrCreateBetterAuthSecret();

  try {
    backendPort = await startBackend({
      initialJwt,
      encryptionKey,
      opencodeServerPassword,
      betterAuthSecret,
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

  // Post-update detection — if the version we're running differs from the one
  // stamped on the previous run, this launch is the first after an install
  // (pill click OR silent install-on-quit). Journal it and hold the old
  // version so the renderer can show a "Crux updated to vX" toast when it
  // asks via app:get-update-info. Packaged-only: dev version bumps shouldn't
  // toast. The stamp is refreshed every boot either way.
  if (app.isPackaged) {
    const lastRun = getLastRunVersion();
    const current = app.getVersion();
    if (lastRun && lastRun !== current) {
      pendingUpdatedFrom = lastRun;
      appendUpdateLog('updated', { from: lastRun, to: current });
      console.log(`[main] first launch after update: ${lastRun} → ${current}`);
    }
    setLastRunVersion(current);
  }

  // Auto-update — checks GitHub Releases in the background. When a new
  // version is downloaded, the renderer shows a "Downloading update… N%" →
  // "Restart to update" pill (TitleBar). Click → quitAndInstallNow(). Falls
  // back to install-on-quit. Every step lands in userData/update-log.jsonl.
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
