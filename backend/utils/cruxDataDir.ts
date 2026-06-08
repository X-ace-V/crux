// utils/cruxDataDir.ts

import os from 'os';
import path from 'path';

// Resolve the root directory used for per-user storage. Order:
//   1. CRUX_DATA_DIR — explicit override. Electron's main process sets this to
//      the single shared Crux root (identical in dev and packaged) and the
//      backend spawner forwards it. See electron/main.js resolveCruxRoot().
//   2. OS default per-platform (below) — used by `tsx`/standalone runs not
//      spawned by Electron. MUST stay byte-for-byte equivalent to
//      resolveCruxRoot() so spawned and standalone backends never diverge:
//        Windows: %LOCALAPPDATA%\Crux    mac: ~/Library/Application Support/Crux
//        Linux:   ~/.local/share/crux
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
