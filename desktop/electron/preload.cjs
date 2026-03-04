const { contextBridge, ipcRenderer } = require('electron');

console.log('Preload script loaded!');

contextBridge.exposeInMainWorld('electronAPI', {
  platform: process.platform,
  selectFolder: () => ipcRenderer.invoke('select-folder'),

  // Window controls
  minimizeWindow: () => ipcRenderer.send('window-minimize'),
  maximizeWindow: () => ipcRenderer.send('window-maximize'),
  closeWindow: () => ipcRenderer.send('window-close'),

  // OAuth - open in Electron popup window
  openOAuthWindow: (url) => ipcRenderer.invoke('open-oauth-window', url),

  // Window bounds for custom resize (transparent windows lose native resize on Windows)
  getWindowBounds: () => ipcRenderer.invoke('get-window-bounds'),
  setWindowBounds: (bounds) => ipcRenderer.send('set-window-bounds', bounds),

  // Overlay mode - true OS-level always-on-top overlay
  setOverlayMode: (enabled) => ipcRenderer.send('set-overlay-mode', enabled),
  onOverlayModeChanged: (callback) => {
    const handler = (_, enabled) => callback(enabled);
    ipcRenderer.on('overlay-mode-changed', handler);
    return () => ipcRenderer.removeListener('overlay-mode-changed', handler);
  },

  // Mouse forwarding for overlay click-through
  setIgnoreMouseEvents: (ignore, opts) => ipcRenderer.send('set-ignore-mouse', ignore, opts),

  // Window maximize state
  onMaximizeChanged: (callback) => {
    const handler = (_, maximized) => callback(maximized);
    ipcRenderer.on('maximize-changed', handler);
    return () => ipcRenderer.removeListener('maximize-changed', handler);
  },
});
