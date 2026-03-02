interface ElectronAPI {
  platform: string;
  selectFolder: () => Promise<{ path: string; name: string } | null>;
  minimizeWindow: () => void;
  maximizeWindow: () => void;
  closeWindow: () => void;
  openOAuthWindow: (url: string) => Promise<{ success: boolean; url?: string; reason?: string }>;
  setOverlayMode?: (enabled: boolean) => void;
  onOverlayModeChanged?: (callback: (enabled: boolean) => void) => () => void;
  setIgnoreMouseEvents?: (ignore: boolean, opts?: { forward?: boolean }) => void;
}

declare global {
  interface Window {
    electronAPI?: ElectronAPI;
  }
}

export {};