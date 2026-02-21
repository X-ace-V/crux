// background.js
// Service Worker - WebSocket client that routes commands to content scripts

const WS_URL = 'ws://localhost:3001';
const RECONNECT_INTERVAL_MS = 3000;
const MAX_RECONNECT_DELAY_MS = 30000;

let ws = null;
let reconnectAttempts = 0;
let activeTabId = null;
let connectionStatus = 'disconnected';

// Pending responses from content scripts
const pendingRequests = new Map();

// ============================================================================
// WebSocket Connection Management
// ============================================================================

function connect() {
  if (ws && ws.readyState === WebSocket.OPEN) {
    return;
  }

  console.log('[background] Connecting to', WS_URL);
  updateStatus('connecting');

  try {
    ws = new WebSocket(WS_URL);

    ws.onopen = () => {
      console.log('[background] Connected to backend');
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
        console.log('[background] Received:', message.action, message.id);
        await handleCommand(message);
      } catch (err) {
        console.error('[background] Error handling message:', err);
      }
    };

    ws.onclose = () => {
      console.log('[background] Connection closed');
      ws = null;
      updateStatus('disconnected');
      scheduleReconnect();
    };

    ws.onerror = (error) => {
      console.error('[background] WebSocket error:', error);
      updateStatus('error');
    };
  } catch (err) {
    console.error('[background] Failed to create WebSocket:', err);
    scheduleReconnect();
  }
}

function scheduleReconnect() {
  const delay = Math.min(
    RECONNECT_INTERVAL_MS * Math.pow(1.5, reconnectAttempts),
    MAX_RECONNECT_DELAY_MS
  );
  reconnectAttempts++;
  console.log(`[background] Reconnecting in ${delay}ms (attempt ${reconnectAttempts})`);
  setTimeout(connect, delay);
}

function updateStatus(status) {
  connectionStatus = status;
  // Notify popup if open
  chrome.runtime.sendMessage({ type: 'status_update', status }).catch(() => {});
}

function sendResponse(id, success, data, error) {
  if (!ws || ws.readyState !== WebSocket.OPEN) {
    console.error('[background] Cannot send response - not connected');
    return;
  }

  const response = { id, success };
  if (data !== undefined) response.data = data;
  if (error !== undefined) response.error = error;

  console.log('[background] Sending response:', id, success);
  ws.send(JSON.stringify(response));
}

// ============================================================================
// Command Handling
// ============================================================================

async function handleCommand(message) {
  const { id, action, params } = message;

  try {
    // Actions that run in background.js directly
    if (action === 'navigate') {
      await handleNavigate(id, params);
      return;
    }

    if (action === 'screenshot') {
      await handleScreenshot(id, params);
      return;
    }

    if (action === 'tabs') {
      await handleTabs(id, params);
      return;
    }

    if (action === 'pages') {
      await handlePages(id, params);
      return;
    }

    // All other actions go to content script
    await sendToContentScript(id, action, params);

  } catch (err) {
    console.error(`[background] Error handling ${action}:`, err);
    sendResponse(id, false, null, err.message);
  }
}

// ============================================================================
// Background-only Actions
// ============================================================================

async function handleNavigate(id, params) {
  const { url } = params || {};

  if (!url) {
    sendResponse(id, false, null, 'URL is required for navigation');
    return;
  }

  try {
    const tabId = await getActiveTabId();

    // Navigate the current tab to the URL
    await chrome.tabs.update(tabId, { url });

    // Wait for the page to start loading
    await new Promise(resolve => setTimeout(resolve, 500));

    // Wait for navigation to complete
    await new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        chrome.tabs.onUpdated.removeListener(listener);
        resolve(); // Resolve anyway after timeout
      }, 30000);

      const listener = (updatedTabId, changeInfo, tab) => {
        if (updatedTabId === tabId && changeInfo.status === 'complete') {
          clearTimeout(timeout);
          chrome.tabs.onUpdated.removeListener(listener);
          resolve();
        }
      };

      chrome.tabs.onUpdated.addListener(listener);
    });

    // Get final tab info
    const tab = await chrome.tabs.get(tabId);

    sendResponse(id, true, {
      url: tab.url,
      title: tab.title
    });
  } catch (err) {
    sendResponse(id, false, null, err.message);
  }
}

async function handleScreenshot(id, params) {
  try {
    const tabId = await getActiveTabId();

    // Capture visible tab
    const dataUrl = await chrome.tabs.captureVisibleTab(null, {
      format: 'jpeg',
      quality: 80
    });

    // Extract base64 data (remove data:image/jpeg;base64, prefix)
    const base64 = dataUrl.split(',')[1];

    sendResponse(id, true, {
      screenshot: base64,
      mimeType: 'image/jpeg'
    });
  } catch (err) {
    sendResponse(id, false, null, err.message);
  }
}

async function handleTabs(id, params) {
  const { tabAction, index, timeout } = params || {};

  try {
    switch (tabAction) {
      case 'list': {
        const tabs = await chrome.tabs.query({});
        const tabList = tabs.map((t, i) => ({
          index: i,
          id: t.id,
          url: t.url,
          title: t.title,
          active: t.active
        }));
        sendResponse(id, true, { tabs: tabList });
        break;
      }

      case 'switch': {
        const tabs = await chrome.tabs.query({});
        if (index < 0 || index >= tabs.length) {
          sendResponse(id, false, null, `Invalid tab index: ${index}`);
          return;
        }
        const tab = tabs[index];
        await chrome.tabs.update(tab.id, { active: true });
        activeTabId = tab.id;
        sendResponse(id, true, {
          switched: true,
          url: tab.url,
          tabId: tab.id
        });
        break;
      }

      case 'close': {
        const tabs = await chrome.tabs.query({});
        if (index < 0 || index >= tabs.length) {
          sendResponse(id, false, null, `Invalid tab index: ${index}`);
          return;
        }
        const tab = tabs[index];
        const closedUrl = tab.url;
        await chrome.tabs.remove(tab.id);
        if (activeTabId === tab.id) {
          activeTabId = null;
        }
        sendResponse(id, true, { closed: true, url: closedUrl });
        break;
      }

      case 'wait_for_new': {
        const waitTimeout = timeout || 5000;
        const startTabs = await chrome.tabs.query({});
        const startIds = new Set(startTabs.map(t => t.id));

        // Listen for new tab
        const newTabPromise = new Promise((resolve, reject) => {
          const timeoutId = setTimeout(() => {
            chrome.tabs.onCreated.removeListener(listener);
            reject(new Error(`No new tab opened within ${waitTimeout}ms`));
          }, waitTimeout);

          const listener = (tab) => {
            if (!startIds.has(tab.id)) {
              clearTimeout(timeoutId);
              chrome.tabs.onCreated.removeListener(listener);
              resolve(tab);
            }
          };

          chrome.tabs.onCreated.addListener(listener);
        });

        const newTab = await newTabPromise;
        activeTabId = newTab.id;

        // Wait a bit for the tab to load
        await new Promise(r => setTimeout(r, 500));
        const updatedTab = await chrome.tabs.get(newTab.id);

        sendResponse(id, true, {
          newTab: true,
          tabId: newTab.id,
          url: updatedTab.url,
          index: updatedTab.index
        });
        break;
      }

      default:
        sendResponse(id, false, null, `Unknown tabs action: ${tabAction}`);
    }
  } catch (err) {
    sendResponse(id, false, null, err.message);
  }
}

async function handlePages(id, params) {
  const { pageAction, pageName } = params || {};

  try {
    if (pageAction === 'list') {
      const tabs = await chrome.tabs.query({});
      const pages = tabs.map(t => t.title || t.url);
      sendResponse(id, true, { pages });
    } else if (pageAction === 'close' && pageName) {
      const tabs = await chrome.tabs.query({});
      const tab = tabs.find(t => t.title === pageName || t.url.includes(pageName));
      if (tab) {
        await chrome.tabs.remove(tab.id);
        sendResponse(id, true, { closed: true, pageName });
      } else {
        sendResponse(id, false, null, `Page not found: ${pageName}`);
      }
    } else {
      sendResponse(id, false, null, `Unknown pages action: ${pageAction}`);
    }
  } catch (err) {
    sendResponse(id, false, null, err.message);
  }
}

// ============================================================================
// Content Script Communication
// ============================================================================

async function getActiveTabId() {
  // If we have a tracked active tab, verify it still exists
  if (activeTabId) {
    try {
      await chrome.tabs.get(activeTabId);
      return activeTabId;
    } catch {
      activeTabId = null;
    }
  }

  // Get the currently active tab
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab) {
    throw new Error('No active tab found');
  }

  activeTabId = tab.id;
  return activeTabId;
}

async function sendToContentScript(id, action, params) {
  const tabId = await getActiveTabId();

  // Ensure content script is injected
  try {
    await chrome.scripting.executeScript({
      target: { tabId, allFrames: false },
      files: ['content.js']
    });
  } catch (err) {
    // Script might already be injected, continue
    console.log('[background] Content script injection:', err.message);
  }

  // Send message to content script
  try {
    const response = await chrome.tabs.sendMessage(tabId, {
      id,
      action,
      params
    });

    // Forward response back to WebSocket
    sendResponse(id, response.success, response.data, response.error);
  } catch (err) {
    console.error('[background] Failed to send to content script:', err);
    sendResponse(id, false, null, `Failed to communicate with page: ${err.message}`);
  }
}

// ============================================================================
// Message Handlers from Popup/Content Scripts
// ============================================================================

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.type === 'get_status') {
    sendResponse({ status: connectionStatus });
    return true;
  }

  if (message.type === 'reconnect') {
    reconnectAttempts = 0;
    connect();
    sendResponse({ ok: true });
    return true;
  }

  return false;
});

// ============================================================================
// Tab tracking
// ============================================================================

chrome.tabs.onActivated.addListener((activeInfo) => {
  activeTabId = activeInfo.tabId;
  console.log('[background] Active tab changed:', activeTabId);
});

// ============================================================================
// Initialize
// ============================================================================

console.log('[background] OpenCode Browser Control starting...');
connect();
