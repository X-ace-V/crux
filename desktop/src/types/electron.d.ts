// NOTE: name this `TccPermissionStatus`, NOT `PermissionStatus` — the latter is
// a built-in DOM interface (Permissions API). A global alias of that name makes
// TS resolve these fields to the DOM object type, breaking string comparisons.
/** macOS TCC permission status as reported by Electron's systemPreferences. */
type TccPermissionStatus = 'granted' | 'denied' | 'restricted' | 'not-determined';

/** Accessibility + Screen Recording grants the Computer Use MCP needs on macOS. */
interface ComputerUsePermissions {
  accessibility: TccPermissionStatus;
  screenRecording: TccPermissionStatus;
  /** Screen Recording status snapshotted at app launch — used to detect that a
   *  mid-session grant needs a restart before it takes effect. */
  screenRecordingAtLaunch: TccPermissionStatus;
}

/** Shape of the Electron preload bridge exposed on `window.electronAPI`. */
interface ElectronAPI {
  platform: string;
  selectFolder: () => Promise<{ path: string; name: string } | null>;
  /** Native clipboard write via main process — works in file:// (non-secure) builds. */
  copyText?: (text: string) => Promise<boolean>;
  minimizeWindow: () => void;
  maximizeWindow: () => void;
  closeWindow: () => void;
  setGlassMode?: (enabled: boolean) => void;
  openOAuthWindow: (url: string) => Promise<{ success: boolean; url?: string; reason?: string }>;
  openExternalUrl: (url: string) => void;
  openFileNative?: (absolutePath: string) => Promise<{ ok: boolean; error?: string }>;
  revealFileNative?: (absolutePath: string) => Promise<{ ok: boolean; error?: string }>;
  setOverlayMode?: (enabled: boolean, payload?: { sessionId?: string | null }) => void;
  onOverlayModeChanged?: (callback: (enabled: boolean) => void) => () => void;
  setIgnoreMouseEvents?: (ignore: boolean, opts?: { forward?: boolean }) => void;
  resizeOverlayToContent?: (width: number, height: number) => void;
  setPaidStatus?: (paid: boolean) => void;
  onOverlayBlockedUnpaid?: (callback: () => void) => () => void;
  setAgentWorking?: (working: boolean) => void;
  onUpdateAvailable?: (callback: (info: { version: string | null }) => void) => () => void;
  onUpdateDownloadProgress?: (callback: (progress: { percent: number }) => void) => () => void;
  onUpdateDownloaded?: (callback: (info: { version: string | null }) => void) => () => void;
  onUpdateError?: (callback: () => void) => () => void;
  restartToUpdate?: () => void;
  checkForUpdatesNow?: () => Promise<
    | { status: 'dev' }
    | { status: 'up-to-date' }
    | { status: 'update-available'; version: string | null }
    | { status: 'error'; message: string }
  >;
  getAppUpdateInfo?: () => Promise<{ version: string; updatedFrom: string | null }>;
  checkComputerUsePermissions?: () => Promise<ComputerUsePermissions>;
  requestAccessibility?: () => Promise<{ accessibility: TccPermissionStatus }>;
  openComputerUsePermission?: (which: 'accessibility' | 'screen-recording') => void;
  relaunchApp?: () => void;
  onOverlaySessionUpdate?: (callback: (sessionId: string) => void) => () => void;
  sendOverlaySessionUpdate?: (sessionId: string) => void;
  /** Desktop + overlay report their live session so the global shortcut can
   *  carry it between screens. Pass null for a new chat. */
  notifyCurrentSession?: (sessionId: string | null) => void;
  /** Ping when a No Access bash command needs Allow/Deny — main plays one
   *  deduped system beep (both this window and the overlay may fire it). */
  notifyApprovalPending?: (approvalId: string) => void;
  onOverlayActivate?: (callback: (sessionId: string | null) => void) => () => void;
  onOverlayDeactivate?: (callback: (payload?: { reason?: string }) => void) => () => void;
  captureScreen?: () => Promise<string | null>;
  startScreenStream?: () => void;
  stopScreenStream?: () => void;
  onScreenFrame?: (callback: (dataUrl: string) => void) => () => void;
  getLoginItemEnabled?: () => Promise<boolean>;
  setLoginItemEnabled?: (enabled: boolean) => Promise<boolean>;
  getBackgroundMode?: () => Promise<boolean>;
  setBackgroundMode?: (enabled: boolean) => Promise<boolean>;
  /** One-time intro video: true once the first-launch video has been seen. */
  getIntroSeen?: () => Promise<boolean>;
  /** Persist that the intro video has been seen; never plays again after. */
  markIntroSeen?: () => Promise<boolean>;
  onDeepLinkSetPassword?: (callback: (token: string) => void) => () => void;
  onDeepLinkTelegramAuth?: (callback: (token: string) => void) => () => void;
  onDeepLinkSignin?: (callback: (result: { ok: boolean; error?: string }) => void) => () => void;
  onDeepLinkBillingReturn?: (callback: (result: { status?: string; paymentId?: string }) => void) => () => void;
  getJwt?: () => Promise<string | null>;
  setJwt?: (token: string) => Promise<boolean>;
  clearJwt?: () => Promise<boolean>;
  /** Auth lifecycle broadcasts — fired by main whenever the stored JWT is
   *  written (sign-in) or cleared (sign-out), in every window. */
  onAuthSignedIn?: (callback: () => void) => () => void;
  onAuthSignedOut?: (callback: () => void) => () => void;
  getBackendPort?: () => Promise<number | null>;
  getHostedUrl?: () => Promise<string | null>;

  /** In-app terminal PTY bridge. */
  terminal?: {
    create: (payload: { id: string; cols: number; rows: number }) =>
      Promise<{ ok: boolean; existed?: boolean; title?: string; error?: string }>;
    input: (id: string, data: string) => void;
    resize: (id: string, cols: number, rows: number) => void;
    kill: (id: string) => void;
    onData: (callback: (payload: { id: string; data: string }) => void) => () => void;
    onExit: (callback: (payload: { id: string; exitCode: number }) => void) => () => void;
  };
}

interface Window {
  electronAPI?: ElectronAPI;
}
