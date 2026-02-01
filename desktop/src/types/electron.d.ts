interface ElectronAPI {
  platform: string;
  selectFolder: () => Promise<{ path: string; name: string } | null>;
  minimizeWindow: () => void;
  maximizeWindow: () => void;
  closeWindow: () => void;
}

declare global {
  interface Window {
    electronAPI?: ElectronAPI;
  }
}

export {};