// utils/cruxDataDir.ts

import os from 'os';
import path from 'path';

export const getCruxDataDir = (): string => {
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
