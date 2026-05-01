/** Shape of the Electron preload bridge exposed on `window.electronAPI`. */
interface ElectronAPI {
  platform: string;
  selectFolder: () => Promise<{ path: string; name: string } | null>;
  minimizeWindow: () => void;
  maximizeWindow: () => void;
  closeWindow: () => void;
  openOAuthWindow: (url: string) => Promise<{ success: boolean; url?: string; reason?: string }>;
  openCheckoutWindow?: (url: string) => Promise<{ status: 'success' | 'cancelled' | 'error'; finalUrl?: string; reason?: string }>;
  openExternalUrl: (url: string) => void;
  openFileNative?: (absolutePath: string) => Promise<{ ok: boolean; error?: string }>;
  revealFileNative?: (absolutePath: string) => Promise<{ ok: boolean; error?: string }>;
  setOverlayMode?: (enabled: boolean, payload?: { sessionId?: string | null }) => void;
  onOverlayModeChanged?: (callback: (enabled: boolean) => void) => () => void;
  setIgnoreMouseEvents?: (ignore: boolean, opts?: { forward?: boolean }) => void;
  onOverlaySessionUpdate?: (callback: (sessionId: string) => void) => () => void;
  sendOverlaySessionUpdate?: (sessionId: string) => void;
  onOverlayActivate?: (callback: (sessionId: string | null) => void) => () => void;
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
}

interface Window {
  electronAPI?: ElectronAPI;
}
