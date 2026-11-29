const { contextBridge, ipcRenderer } = require('electron');

console.log('Preload script loaded!');

contextBridge.exposeInMainWorld('electronAPI', {
  platform: process.platform,
  selectFolder: () => ipcRenderer.invoke('select-folder'),

  // Native clipboard write — packaged builds run over file:// (non-secure
  // context) where `navigator.clipboard` is unavailable, so Copy buttons must
  // go through the main process. See clipboard util for the fallback chain.
  copyText: (text) => ipcRenderer.invoke('clipboard:write-text', text),

  // In-app terminal — PTY bridge. `create` is idempotent: a remount with an
  // existing id replays buffered scrollback instead of spawning a new shell.
  // Subscribe to onData BEFORE calling create so the replay isn't missed.
  terminal: {
    create: (payload) => ipcRenderer.invoke('terminal:create', payload),
    input: (id, data) => ipcRenderer.send('terminal:input', { id, data }),
    resize: (id, cols, rows) => ipcRenderer.send('terminal:resize', { id, cols, rows }),
    kill: (id) => ipcRenderer.send('terminal:kill', { id }),
    onData: (callback) => {
      const handler = (_, payload) => callback(payload);
      ipcRenderer.on('terminal:data', handler);
      return () => ipcRenderer.removeListener('terminal:data', handler);
    },
    onExit: (callback) => {
      const handler = (_, payload) => callback(payload);
      ipcRenderer.on('terminal:exit', handler);
      return () => ipcRenderer.removeListener('terminal:exit', handler);
    },
  },

  // Backend discovery — renderer reads the local backend port at startup
  // (it changes between launches if the default 47561 is taken) and the
  // hosted base URL (localhost:3000 in dev, https://api.crux.org.in in prod).
  getBackendPort: () => ipcRenderer.invoke('get-backend-port'),
  getHostedUrl: () => ipcRenderer.invoke('get-hosted-url'),

  // Bash approval sound — the renderer pings this when a No Access command is
  // waiting on Allow/Deny. Main plays a single system beep, deduped per
  // approvalId (the main window AND overlay both fire it, so main ensures one).
  notifyApprovalPending: (approvalId) => ipcRenderer.send('bash-approval-pending', approvalId),

  // JWT bridge — Electron stores the hosted-issued token in the OS keychain
  // via safeStorage. C13 wires the actual login flow that produces the JWT.
  getJwt: () => ipcRenderer.invoke('jwt-get'),
  setJwt: (token) => ipcRenderer.invoke('jwt-set', token),
  clearJwt: () => ipcRenderer.invoke('jwt-clear'),

  // Auth lifecycle — main broadcasts sign-in/sign-out so always-alive windows
  // (overlay) can start/stop their authenticated loops without unmounting.
  onAuthSignedIn: (callback) => {
    const handler = () => callback();
    ipcRenderer.on('auth-signed-in', handler);
    return () => ipcRenderer.removeListener('auth-signed-in', handler);
  },
  onAuthSignedOut: (callback) => {
    const handler = () => callback();
    ipcRenderer.on('auth-signed-out', handler);
    return () => ipcRenderer.removeListener('auth-signed-out', handler);
  },

  // Launch-at-login toggle — reads/writes app.getLoginItemSettings(). Bound
  // in main.js; the first-run consent dialog flips openAtLogin on its own,
  // this IPC exists for the Settings UI to let users change their mind.
  getLoginItemEnabled: () => ipcRenderer.invoke('login-item-get'),
  setLoginItemEnabled: (enabled) => ipcRenderer.invoke('login-item-set', enabled),

  // Background mode (Settings → "Run in background") — bundles login-item +
  // tray icon + global shortcut (CommandOrControl+Shift+Space) as a single
  // toggle. Persists to userData/preferences.json so the next launch
  // re-applies the same state.
  getBackgroundMode: () => ipcRenderer.invoke('background-mode-get'),
  setBackgroundMode: (enabled) => ipcRenderer.invoke('background-mode-set', enabled),

  // One-time intro video gate — plays once on the first-ever launch, then
  // markIntroSeen() persists the flag so it never shows again.
  getIntroSeen: () => ipcRenderer.invoke('intro-seen-get'),
  markIntroSeen: () => ipcRenderer.invoke('intro-seen-set'),

  // Window controls
  minimizeWindow: () => ipcRenderer.send('window-minimize'),
  maximizeWindow: () => ipcRenderer.send('window-maximize'),
  closeWindow: () => ipcRenderer.send('window-close'),

  // Glass mode — toggles native window material (Win11 acrylic / macOS
  // sidebar vibrancy) so desktop wallpaper blurs through behind the app.
  setGlassMode: (enabled) => ipcRenderer.send('set-glass-mode', !!enabled),

  // OAuth - open in Electron popup window
  openOAuthWindow: (url) => ipcRenderer.invoke('open-oauth-window', url),

  // Open external URLs in native browser
  openExternalUrl: (url) => ipcRenderer.send('open-external-url', url),

  // Open a local file in its OS-default native app (e.g. .docx → Word, .xlsx → Excel).
  // Returns { ok: boolean, error?: string } — error populated when no associated
  // app is available or the OS rejects the open.
  openFileNative: (absolutePath) => ipcRenderer.invoke('files:open-native', absolutePath),

  // Reveal a local file in Finder/Explorer. Returns { ok, error? } so the UI can
  // distinguish success from silent failure.
  revealFileNative: (absolutePath) => ipcRenderer.invoke('files:reveal-native', absolutePath),

  // Overlay mode - two-window architecture
  setOverlayMode: (enabled, payload) => ipcRenderer.send('set-overlay-mode', enabled, payload),
  onOverlayModeChanged: (callback) => {
    const handler = (_, enabled) => callback(enabled);
    ipcRenderer.on('overlay-mode-changed', handler);
    return () => ipcRenderer.removeListener('overlay-mode-changed', handler);
  },

  // Mouse forwarding for overlay click-through
  setIgnoreMouseEvents: (ignore, opts) => ipcRenderer.send('set-ignore-mouse', ignore, opts),

  // Feature-detect flag for the modern full-screen overlay (see `windowed` in
  // OverlayRoot). The overlay is a fixed full work-area window, so this is a
  // no-op on the main side — it exists only so the renderer can tell it's running
  // against a main process that supports the current overlay.
  resizeOverlayToContent: (width, height) => ipcRenderer.send('overlay:resize-to-content', { width, height }),

  // Sync billing.isPaid to main so the global shortcut / tray paths can
  // gate overlay launches for unpaid users.
  setPaidStatus: (paid) => ipcRenderer.send('set-paid-status', !!paid),

  // Main process notifies renderer when an overlay launch was refused due
  // to unpaid status — used to surface the upgrade toast.
  onOverlayBlockedUnpaid: (callback) => {
    const handler = () => callback();
    ipcRenderer.on('overlay-blocked-unpaid', handler);
    return () => ipcRenderer.removeListener('overlay-blocked-unpaid', handler);
  },

  // Renderer mirrors `isAgentWorking` to main so a soft-close (X) that lands
  // mid-task can defer the backend shutdown until the response finishes.
  setAgentWorking: (working) => ipcRenderer.send('set-agent-working', !!working),

  // Auto-update lifecycle — main forwards `electron-updater` events so the
  // TitleBar can show a "Restart to update" pill (VSCode-style). The pill's
  // click handler invokes `restartToUpdate`, which forces install + relaunch.
  onUpdateAvailable: (callback) => {
    const handler = (_, info) => callback(info);
    ipcRenderer.on('update-available', handler);
    return () => ipcRenderer.removeListener('update-available', handler);
  },
  onUpdateDownloadProgress: (callback) => {
    const handler = (_, progress) => callback(progress);
    ipcRenderer.on('update-download-progress', handler);
    return () => ipcRenderer.removeListener('update-download-progress', handler);
  },
  onUpdateDownloaded: (callback) => {
    const handler = (_, info) => callback(info);
    ipcRenderer.on('update-downloaded', handler);
    return () => ipcRenderer.removeListener('update-downloaded', handler);
  },
  onUpdateError: (callback) => {
    const handler = () => callback();
    ipcRenderer.on('update-error', handler);
    return () => ipcRenderer.removeListener('update-error', handler);
  },
  restartToUpdate: () => ipcRenderer.send('restart-to-update'),
  checkForUpdatesNow: () => ipcRenderer.invoke('updates:check-now'),
  // One-shot post-update info: { version, updatedFrom }. `updatedFrom` is
  // non-null only on the first call after an install — the renderer uses it
  // to show a "Crux updated to vX" toast exactly once.
  getAppUpdateInfo: () => ipcRenderer.invoke('app:get-update-info'),

  // Computer Use (nut.js MCP) macOS permission onboarding
  checkComputerUsePermissions: () => ipcRenderer.invoke('computer-use:check-permissions'),
  requestAccessibility: () => ipcRenderer.invoke('computer-use:request-accessibility'),
  openComputerUsePermission: (which) =>
    ipcRenderer.send('computer-use:open-permission-settings', which),
  relaunchApp: () => ipcRenderer.send('computer-use:relaunch'),

  // Overlay session sync — desktop listens for session update from overlay
  onOverlaySessionUpdate: (callback) => {
    const handler = (_, sessionId) => callback(sessionId);
    ipcRenderer.on('overlay-session-update', handler);
    return () => ipcRenderer.removeListener('overlay-session-update', handler);
  },

  // Overlay sends its sessionId to desktop via main process
  sendOverlaySessionUpdate: (sessionId) => ipcRenderer.send('overlay-session-update', sessionId),

  // Both desktop + overlay report their live session so the main process can
  // carry it across the global shortcut. Pass null for a new chat.
  notifyCurrentSession: (sessionId) => ipcRenderer.send('current-session:update', sessionId),

  // Screen capture for screen-viewing mode
  captureScreen: () => ipcRenderer.invoke('capture-screen'),

  // Continuous screen stream
  startScreenStream: () => ipcRenderer.send('start-screen-stream'),
  stopScreenStream: () => ipcRenderer.send('stop-screen-stream'),
  onScreenFrame: (callback) => {
    const handler = (_, dataUrl) => callback(dataUrl);
    ipcRenderer.on('screen-frame', handler);
    return () => ipcRenderer.removeListener('screen-frame', handler);
  },

  // Overlay activation — receives sessionId from main when overlay is shown
  onOverlayActivate: (callback) => {
    const handler = (_, sessionId) => callback(sessionId);
    ipcRenderer.on('overlay-activate', handler);
    return () => ipcRenderer.removeListener('overlay-activate', handler);
  },
  onOverlayDeactivate: (callback) => {
    const handler = (_, payload) => callback(payload);
    ipcRenderer.on('overlay-deactivate', handler);
    return () => ipcRenderer.removeListener('overlay-deactivate', handler);
  },

  // Live Assist — cost-optimized always-on-listening mode. The renderer owns
  // the audio streams + WebSocket; the main process only exposes loopback
  // init + on-demand frame capture.
  liveAssist: {
    start: () => ipcRenderer.invoke('live-assist:start'),
    stop: () => ipcRenderer.invoke('live-assist:stop'),
    captureFrame: () => ipcRenderer.invoke('live-assist:capture-frame'),
    // Full-resolution capture — used on demand for annotation grounding and
    // verification, where the 720p stream thumbnail is too blurry.
    captureFrameHd: () => ipcRenderer.invoke('live-assist:capture-frame-hd'),
  },

  // Live Assist on-screen annotations. The overlay control window (WS owner)
  // sends show/clear; the dedicated annotation window listens for render/clear.
  liveAnnotations: {
    show: (payload) => ipcRenderer.send('live-annotations:show', payload),
    clear: () => ipcRenderer.send('live-annotations:clear'),
    onRender: (callback) => {
      const handler = (_, payload) => callback(payload);
      ipcRenderer.on('live-annotations:render', handler);
      return () => ipcRenderer.removeListener('live-annotations:render', handler);
    },
    onClear: (callback) => {
      const handler = () => callback();
      ipcRenderer.on('live-annotations:clear', handler);
      return () => ipcRenderer.removeListener('live-annotations:clear', handler);
    },
  },

  // Deep-link handoff — `crux://set-password?token=…` fires once the renderer
  // has mounted (or immediately if the deep link arrived mid-session).
  onDeepLinkSetPassword: (callback) => {
    const handler = (_, token) => callback(token);
    ipcRenderer.on('deep-link-set-password', handler);
    return () => ipcRenderer.removeListener('deep-link-set-password', handler);
  },

  // Same pattern for `crux://telegram-auth/<token>` — the api.crux.org.in
  // /auth/callback page fires this when a Telegram bot link is clicked in a
  // browser without a Crux session cookie. The renderer routes to
  // /telegram-auth/<token> where TelegramAuthPage completes the link.
  onDeepLinkTelegramAuth: (callback) => {
    const handler = (_, token) => callback(token);
    ipcRenderer.on('deep-link-telegram-auth', handler);
    return () => ipcRenderer.removeListener('deep-link-telegram-auth', handler);
  },

  // `crux://signin?bridge=<id>` — fired by the hosted /auth/callback page
  // after Google OAuth completes in the user's default browser. Main has
  // already exchanged the bridge for {jwt, cookies}, set the cookie on
  // defaultSession, and stored the JWT — by the time this callback fires
  // the renderer just needs to rehydrate its session (a soft reload to
  // re-run AuthGuard is enough). `result.ok=false` means the exchange
  // failed; surface the error inline rather than reloading.
  onDeepLinkSignin: (callback) => {
    const handler = (_, result) => callback(result);
    ipcRenderer.on('deep-link-signin', handler);
    return () => ipcRenderer.removeListener('deep-link-signin', handler);
  },

  // `crux://billing-return?...` — fired by the hosted Dodo return page after
  // checkout completes in an external browser. The renderer routes Billing
  // back into view and lets BillingContext poll the webhook-backed status.
  onDeepLinkBillingReturn: (callback) => {
    const handler = (_, result) => callback(result);
    ipcRenderer.on('deep-link-billing-return', handler);
    return () => ipcRenderer.removeListener('deep-link-billing-return', handler);
  },
});
