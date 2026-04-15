// utils/cruxDataDir.ts

import os from 'os';
import path from 'path';

// Resolve the root directory used for per-user storage. Order:
//   1. CRUX_DATA_DIR — explicit override. Electron's backend-spawner sets this
//      to app.getPath('userData') so installer-app data lives under
//      %APPDATA%\Crux (Win) / ~/Library/Application Support/Crux (mac) /
//      ~/.config/Crux (Linux), the platform-conventional location.
//   2. OS default per-platform — used by `tsx` dev runs and any code path
//      that isn't spawned by Electron.
export const getCruxDataDir = (): string => {
  if (process.env.CRUX_DATA_DIR) return process.env.CRUX_DATA_DIR;

  const platform = os.platform();

  switch (platform) {
    case 'win32': {
      const localAppDataDirectory = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
      return path.join(localAppDataDirectory, 'Crux');
    }
    case 'darwin':
      return path.join(os.homedir(), 'Library', 'Application Support', 'Crux');
    default:
      return path.join(os.homedir(), '.local', 'share', 'crux');
  }
};
