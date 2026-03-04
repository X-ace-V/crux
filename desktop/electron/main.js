import { app, BrowserWindow, Menu, ipcMain, dialog, shell, screen } from 'electron';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const isDev = !app.isPackaged;

Menu.setApplicationMenu(null);

let mainWindow = null;

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1300,
    height: 800,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    show: false,
    icon: path.join(__dirname, '../build/icon-24.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  mainWindow.once('ready-to-show', () => {
    mainWindow.show();
  });

  // Forward maximize state to renderer
  mainWindow.on('maximize', () => {
    mainWindow.webContents.send('maximize-changed', true);
  });
  mainWindow.on('unmaximize', () => {
    mainWindow.webContents.send('maximize-changed', false);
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

// Title bar window controls — use mainWindow directly (getFocusedWindow returns null after overlay mode)
ipcMain.on('window-minimize', () => {
  mainWindow?.minimize();
});

ipcMain.on('window-maximize', () => {
  if (mainWindow?.isMaximized()) {
    mainWindow.unmaximize();
  } else {
    mainWindow?.maximize();
  }
});

ipcMain.on('window-close', () => {
  mainWindow?.close();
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

// --- Window bounds for custom resize ---
ipcMain.handle('get-window-bounds', () => {
  if (!mainWindow || mainWindow.isDestroyed()) return null;
  return mainWindow.getBounds();
});

ipcMain.on('set-window-bounds', (_, bounds) => {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  mainWindow.setBounds(bounds);
});

// --- Overlay mouse forwarding ---
ipcMain.on('set-ignore-mouse', (_, ignore, opts) => {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  mainWindow.setIgnoreMouseEvents(ignore, opts || {});
});

// --- Overlay Mode ---
// Stores the window bounds before entering overlay so we can restore them
let preOverlayBounds = null;

ipcMain.on('set-overlay-mode', (_, enabled) => {
  if (!mainWindow || mainWindow.isDestroyed()) return;

  if (enabled) {
    // Save current bounds to restore later
    preOverlayBounds = mainWindow.getBounds();

    // Get the display the window is on
    const display = screen.getDisplayMatching(preOverlayBounds);
    const { width, height } = display.workAreaSize;

    // Make the window cover the full screen, always on top, transparent
    mainWindow.setAlwaysOnTop(true, 'screen-saver');
    mainWindow.setBounds({ x: display.workArea.x, y: display.workArea.y, width, height });
    mainWindow.setIgnoreMouseEvents(true, { forward: true });
    mainWindow.setBackgroundColor('#00000000');
    mainWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
    mainWindow.setSkipTaskbar(true);

    // Tell renderer to enable transparent hit-test forwarding
    mainWindow.webContents.send('overlay-mode-changed', true);
  } else {
    // Restore normal window
    mainWindow.setAlwaysOnTop(false);
    mainWindow.setIgnoreMouseEvents(false);
    mainWindow.setBackgroundColor('#00000000');
    mainWindow.setVisibleOnAllWorkspaces(false);
    mainWindow.setSkipTaskbar(false);
    mainWindow.setResizable(true);
    mainWindow.setMinimizable(true);
    mainWindow.setMaximizable(true);

    if (preOverlayBounds) {
      mainWindow.setBounds(preOverlayBounds);
      preOverlayBounds = null;
    }

    mainWindow.webContents.send('overlay-mode-changed', false);
  }
});

app.whenReady().then(createWindow);

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) createWindow();
});