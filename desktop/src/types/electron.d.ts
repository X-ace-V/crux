interface ElectronAPI {
  platform: string;
  selectFolder: () => Promise<{ path: string; name: string } | null>;
  minimizeWindow: () => void;
  maximizeWindow: () => void;
  closeWindow: () => void;
  openOAuthWindow: (url: string) => Promise<{ success: boolean; url?: string; reason?: string }>;
  getWindowBounds?: () => Promise<{ x: number; y: number; width: number; height: number } | null>;
  setWindowBounds?: (bounds: { x: number; y: number; width: number; height: number }) => void;
  setOverlayMode?: (enabled: boolean) => void;
  onOverlayModeChanged?: (callback: (enabled: boolean) => void) => () => void;
  setIgnoreMouseEvents?: (ignore: boolean, opts?: { forward?: boolean }) => void;
  onMaximizeChanged?: (callback: (maximized: boolean) => void) => () => void;
}

declare global {
  interface Window {
    electronAPI?: ElectronAPI;
  }
}

export {};