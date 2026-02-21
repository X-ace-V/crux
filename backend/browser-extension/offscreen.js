// offscreen.js
// Maintains persistent WebSocket connection to backend
// Communicates with Service Worker via chrome.runtime messages

const WS_URL = 'ws://localhost:3001';
const RECONNECT_INTERVAL_MS = 3000;
const MAX_RECONNECT_DELAY_MS = 30000;

let ws = null;
let reconnectAttempts = 0;
let connectionStatus = 'disconnected';

// ============================================================================
// WebSocket Connection Management
// ============================================================================

function connect() {
  if (ws && ws.readyState === WebSocket.OPEN) {
    return;
  }

  console.log('[offscreen] Connecting to', WS_URL);
  updateStatus('connecting');

  try {
    ws = new WebSocket(WS_URL);

    ws.onopen = () => {
      console.log('[offscreen] Connected to backend');
      reconnectAttempts = 0;
      updateStatus('connected');

      // Send identification message
      ws.send(JSON.stringify({
        type: 'extension_connect',
        userAgent: navigator.userAgent
      }));
    };

    ws.onmessage = async (event) => {
      try {
        const message = JSON.parse(event.data);
        console.log('[offscreen] Received command:', message.action, message.id);

        // Forward command to Service Worker for handling
        chrome.runtime.sendMessage({
          type: 'command_from_backend',
          command: message
        });
      } catch (err) {
        console.error('[offscreen] Error handling message:', err);
      }
    };

    ws.onclose = () => {
      console.log('[offscreen] Connection closed');
      ws = null;
      updateStatus('disconnected');
      scheduleReconnect();
    };

    ws.onerror = (error) => {
      console.error('[offscreen] WebSocket error:', error);
      updateStatus('error');
    };
  } catch (err) {
    console.error('[offscreen] Failed to create WebSocket:', err);
    scheduleReconnect();
  }
}

function scheduleReconnect() {
  const delay = Math.min(
    RECONNECT_INTERVAL_MS * Math.pow(1.5, reconnectAttempts),
    MAX_RECONNECT_DELAY_MS
  );
  reconnectAttempts++;
  console.log(`[offscreen] Reconnecting in ${delay}ms (attempt ${reconnectAttempts})`);
  setTimeout(connect, delay);
}

function updateStatus(status) {
  connectionStatus = status;
  // Notify Service Worker of status change
  chrome.runtime.sendMessage({ type: 'ws_status_update', status }).catch(() => {});
}

function sendResponse(id, success, data, error) {
  if (!ws || ws.readyState !== WebSocket.OPEN) {
    console.error('[offscreen] Cannot send response - not connected');
    return;
  }

  const response = { id, success };
  if (data !== undefined) response.data = data;
  if (error !== undefined) response.error = error;

  console.log('[offscreen] Sending response:', id, success);
  ws.send(JSON.stringify(response));
}

// ============================================================================
// Message Handler from Service Worker
// ============================================================================

chrome.runtime.onMessage.addListener((message, sender, sendResponseFn) => {
  // Handle status request
  if (message.type === 'get_ws_status') {
    sendResponseFn({ status: connectionStatus });
    return true;
  }

  // Handle reconnect request
  if (message.type === 'ws_reconnect') {
    reconnectAttempts = 0;
    connect();
    sendResponseFn({ ok: true });
    return true;
  }

  // Handle command response (from Service Worker after processing)
  if (message.type === 'command_response') {
    sendResponse(message.id, message.success, message.data, message.error);
    sendResponseFn({ ok: true });
    return true;
  }

  return false;
});

// ============================================================================
// Initialize
// ============================================================================

console.log('[offscreen] Offscreen document starting...');
connect();
