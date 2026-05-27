/** Shape of the Electron preload bridge exposed on `window.electronAPI`. */
interface ElectronAPI {
  platform: string;
  selectFolder: () => Promise<{ path: string; name: string } | null>;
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
  setPaidStatus?: (paid: boolean) => void;
  onOverlayBlockedUnpaid?: (callback: () => void) => () => void;
  setAgentWorking?: (working: boolean) => void;
  onUpdateAvailable?: (callback: (info: { version: string | null }) => void) => () => void;
  onUpdateDownloadProgress?: (callback: (progress: { percent: number }) => void) => () => void;
  onUpdateDownloaded?: (callback: (info: { version: string | null }) => void) => () => void;
  restartToUpdate?: () => void;
  onOverlaySessionUpdate?: (callback: (sessionId: string) => void) => () => void;
  sendOverlaySessionUpdate?: (sessionId: string) => void;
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
  onDeepLinkSetPassword?: (callback: (token: string) => void) => () => void;
  onDeepLinkTelegramAuth?: (callback: (token: string) => void) => () => void;
  onDeepLinkSignin?: (callback: (result: { ok: boolean; error?: string }) => void) => () => void;
  onDeepLinkBillingReturn?: (callback: (result: { status?: string; paymentId?: string }) => void) => () => void;
  getJwt?: () => Promise<string | null>;
  setJwt?: (token: string) => Promise<boolean>;
  clearJwt?: () => Promise<boolean>;
  getBackendPort?: () => Promise<number | null>;
  getHostedUrl?: () => Promise<string | null>;
}

interface Window {
  electronAPI?: ElectronAPI;
}
