// services/browserWs.ts
// WebSocket server for browser extension communication
// This runs in the backend so the extension can always connect

import { WebSocketServer, WebSocket } from 'ws';

const BROWSER_WS_PORT = 3001;

// State
let wss: WebSocketServer | null = null;
let extensionSocket: WebSocket | null = null;
let extensionInfo: { userAgent?: string } = {};

// Pending commands waiting for responses
const pendingCommands = new Map<string, {
  resolve: (data: any) => void;
  reject: (error: Error) => void;
  timeout: ReturnType<typeof setTimeout>;
}>();

// Default timeout for commands (30 seconds)
const DEFAULT_TIMEOUT_MS = 30000;

// Simple ID generator
let commandIdCounter = 0;
function generateId(): string {
  return `cmd_${Date.now()}_${++commandIdCounter}`;
}

// ============================================================================
// WebSocket Server Management
// ============================================================================

export function startBrowserWebSocketServer(): Promise<void> {
  return new Promise((resolve, reject) => {
    try {
      wss = new WebSocketServer({ port: BROWSER_WS_PORT });

      wss.on('listening', () => {
        console.log(`[browser-ws] WebSocket server listening on ws://localhost:${BROWSER_WS_PORT}`);
        resolve();
      });

      wss.on('connection', (ws, req) => {
        console.log('[browser-ws] Extension connected from:', req.socket.remoteAddress);
        handleConnection(ws);
      });

      wss.on('error', (error: NodeJS.ErrnoException) => {
        if (error.code === 'EADDRINUSE') {
          console.log('[browser-ws] Port 3001 already in use - another instance running');
          resolve(); // Don't fail, just continue
        } else {
          console.error('[browser-ws] Server error:', error);
          reject(error);
        }
      });

    } catch (error) {
      console.error('[browser-ws] Failed to start server:', error);
      reject(error);
    }
  });
}

function handleConnection(ws: WebSocket): void {
  // Only allow one extension connection at a time
  if (extensionSocket && extensionSocket.readyState === WebSocket.OPEN) {
    console.log('[browser-ws] Replacing existing extension connection');
    extensionSocket.close();
  }

  extensionSocket = ws;

  ws.on('message', (data) => {
    try {
      const message = JSON.parse(data.toString());
      handleMessage(message);
    } catch (err) {
      console.error('[browser-ws] Failed to parse message:', err);
    }
  });

  ws.on('close', () => {
    console.log('[browser-ws] Extension disconnected');
    if (extensionSocket === ws) {
      extensionSocket = null;
      extensionInfo = {};
    }

    // Reject all pending commands
    for (const [id, pending] of pendingCommands) {
      clearTimeout(pending.timeout);
      pending.reject(new Error('Extension disconnected'));
      pendingCommands.delete(id);
    }
  });

  ws.on('error', (error) => {
    console.error('[browser-ws] Connection error:', error);
  });
}

function handleMessage(message: any): void {
  // Handle extension identification
  if (message.type === 'extension_connect') {
    extensionInfo = { userAgent: message.userAgent };
    console.log('[browser-ws] Extension identified:', extensionInfo.userAgent?.substring(0, 50));
    return;
  }

  // Handle command responses
  if (message.id) {
    const pending = pendingCommands.get(message.id);
    if (pending) {
      clearTimeout(pending.timeout);
      pendingCommands.delete(message.id);

      if (message.success) {
        pending.resolve(message.data);
      } else {
        pending.reject(new Error(message.error || 'Unknown error'));
      }
    }
    return;
  }
}

// ============================================================================
// Public API
// ============================================================================

export function isExtensionConnected(): boolean {
  return extensionSocket !== null && extensionSocket.readyState === WebSocket.OPEN;
}

export function getExtensionInfo(): { userAgent?: string } {
  return extensionInfo;
}

export async function sendBrowserCommand(
  action: string,
  params: Record<string, any> = {},
  timeoutMs: number = DEFAULT_TIMEOUT_MS
): Promise<any> {
  if (!isExtensionConnected()) {
    throw new Error('Browser extension not connected. Please install and enable the OpenCode Browser Control extension.');
  }

  const id = generateId();

  return new Promise((resolve, reject) => {
    // Set up timeout
    const timeout = setTimeout(() => {
      pendingCommands.delete(id);
      reject(new Error(`Command "${action}" timed out after ${timeoutMs}ms`));
    }, timeoutMs);

    // Store pending command
    pendingCommands.set(id, { resolve, reject, timeout });

    // Send command to extension
    const message = JSON.stringify({ id, action, params });
    extensionSocket!.send(message);

    console.log(`[browser-ws] Sent command: ${action} (${id})`);
  });
}
