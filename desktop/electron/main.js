import { app, BrowserWindow, Menu, ipcMain, dialog, shell } from 'electron';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const isDev = !app.isPackaged;

Menu.setApplicationMenu(null);

function createWindow() {
  const mainWindow = new BrowserWindow({
    width: 1300,
    height: 800,
    frame: false,
    icon: path.join(__dirname, '../build/icon-24.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  mainWindow.webContents.on('before-input-event', (event, input) => {
    if (input.control && input.shift && input.key.toLowerCase() === 'i') {
        mainWindow.webContents.toggleDevTools();
    }
  });

  if (isDev) {
    mainWindow.loadURL('http://localhost:5173');
  } else {
    mainWindow.loadFile(path.join(__dirname, '../dist/index.html'));
  }
}

// Handle folder selection
ipcMain.handle('select-folder', async () => {
  const result = await dialog.showOpenDialog({
    properties: ['openDirectory']
  });
  
  if (result.canceled || result.filePaths.length === 0) {
    return null;
  }
  
  const folderPath = result.filePaths[0];
  const folderName = path.basename(folderPath);
  
  return {
    path: folderPath,
    name: folderName
  };
});

// Title bar window controls
ipcMain.on('window-minimize', () => {
  BrowserWindow.getFocusedWindow()?.minimize();
});

ipcMain.on('window-maximize', () => {
  const win = BrowserWindow.getFocusedWindow();
  if (win?.isMaximized()) {
    win.unmaximize();
  } else {
    win?.maximize();
  }
});

ipcMain.on('window-close', () => {
  BrowserWindow.getFocusedWindow()?.close();
});

// Open OAuth in a popup window (returns when auth completes or window closes)
ipcMain.handle('open-oauth-window', async (_, url) => {
  return new Promise((resolve) => {
    const authWindow = new BrowserWindow({
      width: 600,
      height: 700,
      parent: BrowserWindow.getFocusedWindow(),
      modal: false,
      show: true,
      webPreferences: {
        nodeIntegration: false,
        contextIsolation: true,
      },
    });

    authWindow.loadURL(url);

    // Listen for redirect to callback URL
    authWindow.webContents.on('will-redirect', (event, redirectUrl) => {
      if (redirectUrl.includes('/api/oauth/callback')) {
        // Let it load the callback page, then close after delay
        setTimeout(() => {
          if (!authWindow.isDestroyed()) {
            authWindow.close();
          }
          resolve({ success: true, url: redirectUrl });
        }, 2000); // Show "Connected!" for 2 seconds
      }
    });

    // Also check on page load (for some OAuth flows)
    authWindow.webContents.on('did-navigate', (event, navigatedUrl) => {
      if (navigatedUrl.includes('/api/oauth/callback')) {
        setTimeout(() => {
          if (!authWindow.isDestroyed()) {
            authWindow.close();
          }
          resolve({ success: true, url: navigatedUrl });
        }, 2000);
      }
    });

    // Handle window closed by user
    authWindow.on('closed', () => {
      resolve({ success: false, reason: 'closed' });
    });
  });
});

app.whenReady().then(createWindow);

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) createWindow();
});