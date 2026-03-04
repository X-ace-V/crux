import { app, BrowserWindow, Menu, ipcMain, dialog, shell, screen } from 'electron';
import path from 'path';
import { fileURLToPath, pathToFileURL } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const isDev = !app.isPackaged;

Menu.setApplicationMenu(null);

let mainWindow = null;
let overlayWindow = null;

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1300,
    height: 800,
    frame: false,
    transparent: false,
    backgroundColor: '#141414',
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

function createOverlayWindow(sessionId) {
  if (overlayWindow && !overlayWindow.isDestroyed()) {
    overlayWindow.focus();
    return;
  }

  // Get the display the desktop window is on
  const mainBounds = mainWindow.getBounds();
  const display = screen.getDisplayMatching(mainBounds);
  const { x, y, width, height } = display.workArea;

  overlayWindow = new BrowserWindow({
    x,
    y,
    width,
    height,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    alwaysOnTop: true,
    skipTaskbar: true,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  overlayWindow.setIgnoreMouseEvents(true, { forward: true });
  overlayWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });

  const params = new URLSearchParams({ overlay: 'true' });
  if (sessionId) params.set('sessionId', sessionId);

  if (isDev) {
    overlayWindow.loadURL(`http://localhost:5173?${params.toString()}`);
  } else {
    const indexPath = path.join(__dirname, '../dist/index.html');
    const fileUrl = pathToFileURL(indexPath).href;
    overlayWindow.loadURL(`${fileUrl}?${params.toString()}`);
  }

  overlayWindow.once('ready-to-show', () => {
    overlayWindow.show();
  });

  overlayWindow.on('closed', () => {
    overlayWindow = null;
  });

  // DevTools for overlay
  overlayWindow.webContents.on('before-input-event', (event, input) => {
    if (input.control && input.shift && input.key.toLowerCase() === 'i') {
      overlayWindow.webContents.toggleDevTools();
    }
  });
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

// --- Overlay mouse forwarding (retargeted to overlayWindow) ---
ipcMain.on('set-ignore-mouse', (_, ignore, opts) => {
  if (!overlayWindow || overlayWindow.isDestroyed()) return;
  overlayWindow.setIgnoreMouseEvents(ignore, opts || {});
});

// --- Overlay Mode ---
ipcMain.on('set-overlay-mode', (_, enabled, payload) => {
  if (!mainWindow || mainWindow.isDestroyed()) return;

  if (enabled) {
    const sessionId = payload?.sessionId || null;
    createOverlayWindow(sessionId);
    mainWindow.hide();
    mainWindow.webContents.send('overlay-mode-changed', true);
  } else {
    const sessionId = payload?.sessionId || null;
    if (overlayWindow && !overlayWindow.isDestroyed()) {
      overlayWindow.close();
    }
    mainWindow.show();
    mainWindow.focus();
    mainWindow.webContents.send('overlay-mode-changed', false);
    if (sessionId) {
      mainWindow.webContents.send('overlay-session-update', sessionId);
    }
  }
});

// --- Overlay session update forwarding ---
ipcMain.on('overlay-session-update', (_, sessionId) => {
  mainWindow?.webContents.send('overlay-session-update', sessionId);
});

app.whenReady().then(createWindow);

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) createWindow();
});
