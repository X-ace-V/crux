/**
 * Pseudo-terminal manager for the in-app terminal panel.
 *
 * One real PTY per terminal tab, kept alive in the main process so a chat's
 * shells keep running while the user is in another chat (history + long-running
 * commands survive). Terminals are keyed by a renderer-supplied id of the form
 * `${sessionId}::${tabId}`; the manager itself only cares about the opaque id.
 *
 * Output is mirrored to a bounded rolling buffer so a remount (chat switch,
 * panel toggle, window reload) can replay scrollback without losing history.
 *
 * Native dep: @lydell/node-pty — a prebuilt N-API fork (ABI-stable across
 * Node and Electron, no node-gyp/Visual Studio needed). Loaded via createRequire
 * because this file is ESM but the module is CommonJS.
 */

import os from 'os';
import { app } from 'electron';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);

// Lazy so a load failure (missing prebuilt binary) degrades to "terminal won't
// open" instead of crashing app startup.
let pty = null;
function getPty() {
  if (pty) return pty;
  pty = require('@lydell/node-pty');
  return pty;
}

// id -> { proc, sender, buffer: string[], bufLen, cols, rows }
const terminals = new Map();

// Cap replayed scrollback so a chatty process can't grow main-process memory
// without bound. ~256 KB of recent output is plenty for a usable history.
const MAX_BUFFER_CHARS = 256 * 1024;

function pickShell() {
  if (process.platform === 'win32') {
    // Resolve PowerShell's full path so the tab reads like a native terminal
    // (e.g. "C:\Windows\System32\WindowsPowerShell\v1.0\powershell.exe").
    const sysRoot = process.env.SystemRoot || 'C:\\Windows';
    const psFull = `${sysRoot}\\System32\\WindowsPowerShell\\v1.0\\powershell.exe`;
    const file = process.env.COMSPEC?.toLowerCase().includes('powershell')
      ? process.env.COMSPEC
      : psFull;
    return { file, args: [] };
  }
  // macOS / Linux: the user's own login shell so PATH, aliases, and rc files load.
  const shell = process.env.SHELL || (process.platform === 'darwin' ? '/bin/zsh' : '/bin/bash');
  return { file: shell, args: ['-l'] };
}

function appendBuffer(rec, data) {
  rec.buffer.push(data);
  rec.bufLen += data.length;
  while (rec.bufLen > MAX_BUFFER_CHARS && rec.buffer.length > 1) {
    rec.bufLen -= rec.buffer[0].length;
    rec.buffer.shift();
  }
}

function send(sender, channel, payload) {
  if (sender && !sender.isDestroyed()) {
    try { sender.send(channel, payload); } catch { /* window gone mid-send */ }
  }
}

function createTerminal(event, { id, cols, rows }) {
  const existing = terminals.get(id);
  if (existing) {
    // Remount: rebind to the (possibly new) webContents and replay history.
    existing.sender = event.sender;
    send(event.sender, 'terminal:data', { id, data: existing.buffer.join('') });
    return { ok: true, existed: true, title: existing.title };
  }

  const { file, args } = pickShell();
  let proc;
  try {
    proc = getPty().spawn(file, args, {
      name: 'xterm-256color',
      cols: cols || 80,
      rows: rows || 24,
      cwd: os.homedir(),
      env: { ...process.env, TERM: 'xterm-256color' },
    });
  } catch (err) {
    return { ok: false, error: String(err?.message || err) };
  }

  const rec = { proc, sender: event.sender, buffer: [], bufLen: 0, title: file };
  terminals.set(id, rec);

  proc.onData((data) => {
    appendBuffer(rec, data);
    send(rec.sender, 'terminal:data', { id, data });
  });

  proc.onExit(({ exitCode }) => {
    send(rec.sender, 'terminal:exit', { id, exitCode });
    terminals.delete(id);
  });

  return { ok: true, existed: false, title: file };
}

function killTerminal(id) {
  const rec = terminals.get(id);
  if (!rec) return;
  try { rec.proc.kill(); } catch { /* already dead */ }
  terminals.delete(id);
}

function killAllTerminals() {
  for (const id of [...terminals.keys()]) killTerminal(id);
}

// `ipc` is main.js's sender-checked wrapper around ipcMain.
export function registerTerminalIpc(ipc) {
  ipc.handle('terminal:create', (event, payload) => createTerminal(event, payload || {}));

  ipc.on('terminal:input', (_event, { id, data }) => {
    const rec = terminals.get(id);
    if (rec) { try { rec.proc.write(data); } catch { /* exited */ } }
  });

  ipc.on('terminal:resize', (_event, { id, cols, rows }) => {
    const rec = terminals.get(id);
    if (rec && cols > 0 && rows > 0) {
      try { rec.proc.resize(cols, rows); } catch { /* exited */ }
    }
  });

  ipc.on('terminal:kill', (_event, { id }) => killTerminal(id));

  app.on('before-quit', killAllTerminals);
}
