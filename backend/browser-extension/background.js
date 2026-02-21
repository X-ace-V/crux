// background.js
// Service Worker - Manages offscreen document and handles Chrome APIs
// WebSocket connection is in offscreen.js (persistent)

let activeTabId = null;
let connectionStatus = 'disconnected';

// ============================================================================
// Offscreen Document Management
// ============================================================================

const OFFSCREEN_DOCUMENT_PATH = 'offscreen.html';
let creatingOffscreen = null;

async function hasOffscreenDocument() {
  const contexts = await chrome.runtime.getContexts({
    contextTypes: ['OFFSCREEN_DOCUMENT'],
    documentUrls: [chrome.runtime.getURL(OFFSCREEN_DOCUMENT_PATH)]
  });
  return contexts.length > 0;
}

async function setupOffscreenDocument() {
  if (await hasOffscreenDocument()) {
    console.log('[background] Offscreen document already exists');
    return;
  }

  if (creatingOffscreen) {
    await creatingOffscreen;
    return;
  }

  creatingOffscreen = chrome.offscreen.createDocument({
    url: OFFSCREEN_DOCUMENT_PATH,
    reasons: ['BLOBS'],  // Using BLOBS as a valid reason for persistent connection
    justification: 'Maintain WebSocket connection to backend server'
  });

  await creatingOffscreen;
  creatingOffscreen = null;
  console.log('[background] Offscreen document created');
}

// ============================================================================
// Message Handlers
// ============================================================================

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  // Status update from offscreen document
  if (message.type === 'ws_status_update') {
    connectionStatus = message.status;
    // Notify popup if open
    chrome.runtime.sendMessage({ type: 'status_update', status: message.status }).catch(() => {});
    return false;
  }

  // Command from backend (via offscreen)
  if (message.type === 'command_from_backend') {
    handleCommand(message.command);
    return false;
  }

  // Popup requesting status
  if (message.type === 'get_status') {
    sendResponse({ status: connectionStatus });
    return true;
  }

  // Popup requesting reconnect
  if (message.type === 'reconnect') {
    chrome.runtime.sendMessage({ type: 'ws_reconnect' }).catch(() => {});
    sendResponse({ ok: true });
    return true;
  }

  return false;
});

// ============================================================================
// Command Handling
// ============================================================================

async function handleCommand(message) {
  const { id, action, params } = message;

  try {
    let result;

    switch (action) {
      case 'navigate':
        result = await handleNavigate(params);
        break;
      case 'screenshot':
        result = await handleScreenshot(params);
        break;
      case 'tabs':
        result = await handleTabs(params);
        break;
      case 'pages':
        result = await handlePages(params);
        break;
      case 'snapshot':
        result = await handleSnapshot(params);
        break;
      default:
        // All other actions go to content script
        result = await sendToContentScript(action, params);
    }

    sendResponseToBackend(id, true, result);
  } catch (err) {
    console.error(`[background] Error handling ${action}:`, err);
    sendResponseToBackend(id, false, null, err.message);
  }
}

function sendResponseToBackend(id, success, data, error) {
  chrome.runtime.sendMessage({
    type: 'command_response',
    id,
    success,
    data,
    error
  }).catch((err) => {
    console.error('[background] Failed to send response to offscreen:', err);
  });
}

// ============================================================================
// Navigate (Background-only)
// ============================================================================

async function handleNavigate(params) {
  const { url } = params || {};

  if (!url) {
    throw new Error('URL is required for navigation');
  }

  const tabId = await getActiveTabId();

  // Navigate the current tab
  await chrome.tabs.update(tabId, { url });

  // Wait for navigation to complete
  await new Promise((resolve) => {
    const listener = (updatedTabId, changeInfo) => {
      if (updatedTabId === tabId && changeInfo.status === 'complete') {
        chrome.tabs.onUpdated.removeListener(listener);
        resolve();
      }
    };
    chrome.tabs.onUpdated.addListener(listener);

    // Timeout after 30 seconds
    setTimeout(() => {
      chrome.tabs.onUpdated.removeListener(listener);
      resolve();
    }, 30000);
  });

  // Small delay for page to stabilize
  await new Promise(r => setTimeout(r, 500));

  const tab = await chrome.tabs.get(tabId);
  return { url: tab.url, title: tab.title };
}

// ============================================================================
// Screenshot (Background-only)
// ============================================================================

async function handleScreenshot(params) {
  const dataUrl = await chrome.tabs.captureVisibleTab(null, {
    format: 'jpeg',
    quality: 80
  });

  const base64 = dataUrl.split(',')[1];
  return { screenshot: base64, mimeType: 'image/jpeg' };
}

// ============================================================================
// Tabs Management (Background-only)
// ============================================================================

async function handleTabs(params) {
  const { tabAction, index, timeout } = params || {};

  switch (tabAction) {
    case 'list': {
      const tabs = await chrome.tabs.query({});
      return {
        tabs: tabs.map((t, i) => ({
          index: i,
          id: t.id,
          url: t.url,
          title: t.title,
          active: t.active
        }))
      };
    }

    case 'switch': {
      const tabs = await chrome.tabs.query({});
      if (index < 0 || index >= tabs.length) {
        throw new Error(`Invalid tab index: ${index}`);
      }
      const tab = tabs[index];
      await chrome.tabs.update(tab.id, { active: true });
      activeTabId = tab.id;
      return { switched: true, url: tab.url, tabId: tab.id };
    }

    case 'close': {
      const tabs = await chrome.tabs.query({});
      if (index < 0 || index >= tabs.length) {
        throw new Error(`Invalid tab index: ${index}`);
      }
      const tab = tabs[index];
      const closedUrl = tab.url;
      await chrome.tabs.remove(tab.id);
      if (activeTabId === tab.id) activeTabId = null;
      return { closed: true, url: closedUrl };
    }

    case 'wait_for_new': {
      const waitTimeout = timeout || 5000;
      const startTabs = await chrome.tabs.query({});
      const startIds = new Set(startTabs.map(t => t.id));

      const newTab = await new Promise((resolve, reject) => {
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

      activeTabId = newTab.id;
      await new Promise(r => setTimeout(r, 500));
      const updatedTab = await chrome.tabs.get(newTab.id);

      return { newTab: true, tabId: newTab.id, url: updatedTab.url, index: updatedTab.index };
    }

    default:
      throw new Error(`Unknown tabs action: ${tabAction}`);
  }
}

// ============================================================================
// Pages Management (Background-only)
// ============================================================================

async function handlePages(params) {
  const { pageAction, pageName } = params || {};

  if (pageAction === 'list') {
    const tabs = await chrome.tabs.query({});
    return { pages: tabs.map(t => t.title || t.url) };
  }

  if (pageAction === 'close' && pageName) {
    const tabs = await chrome.tabs.query({});
    const tab = tabs.find(t => t.title === pageName || t.url.includes(pageName));
    if (tab) {
      await chrome.tabs.remove(tab.id);
      return { closed: true, pageName };
    }
    throw new Error(`Page not found: ${pageName}`);
  }

  throw new Error(`Unknown pages action: ${pageAction}`);
}

// ============================================================================
// Snapshot (Using executeScript with world: MAIN)
// ============================================================================

async function handleSnapshot(params) {
  const tabId = await getActiveTabId();
  const options = {
    interactiveOnly: params?.interactive_only !== false,
    maxElements: params?.max_elements || 300,
    viewportOnly: params?.viewport_only || false
  };

  // Execute snapshot code directly in page's main world
  const results = await chrome.scripting.executeScript({
    target: { tabId },
    world: 'MAIN',
    func: generateSnapshot,
    args: [options]
  });

  if (!results || !results[0]) {
    throw new Error('Failed to execute snapshot script');
  }

  if (results[0].result.error) {
    throw new Error(results[0].result.error);
  }

  const tab = await chrome.tabs.get(tabId);
  return {
    snapshot: `# Page: ${tab.title}\n# URL: ${tab.url}\n\n${results[0].result.snapshot}`,
    url: tab.url,
    title: tab.title
  };
}

// This function runs in the page's main world
function generateSnapshot(options) {
  try {
    // Store refs for later element selection
    window.__devBrowserRefs = {};
    let refCounter = 0;

    const INTERACTIVE_ROLES = [
      'button', 'checkbox', 'combobox', 'link', 'menuitem', 'menuitemcheckbox',
      'menuitemradio', 'option', 'radio', 'searchbox', 'slider', 'spinbutton',
      'switch', 'tab', 'textbox', 'treeitem', 'gridcell', 'scrollbar'
    ];

    const LANDMARK_ROLES = [
      'banner', 'complementary', 'contentinfo', 'form', 'main', 'navigation',
      'region', 'search'
    ];

    function isElementVisible(el) {
      if (!el || el.nodeType !== 1) return false;
      const style = window.getComputedStyle(el);
      if (style.display === 'none' || style.visibility === 'hidden') return false;
      if (parseFloat(style.opacity) === 0) return false;
      const rect = el.getBoundingClientRect();
      if (rect.width === 0 && rect.height === 0) return false;
      return true;
    }

    function getAriaRole(el) {
      const explicit = el.getAttribute('role');
      if (explicit) return explicit;

      const tag = el.tagName.toLowerCase();
      const type = el.getAttribute('type')?.toLowerCase();

      const implicitRoles = {
        'a': el.hasAttribute('href') ? 'link' : null,
        'button': 'button',
        'input': {
          'button': 'button', 'checkbox': 'checkbox', 'radio': 'radio',
          'range': 'slider', 'search': 'searchbox', 'text': 'textbox',
          'email': 'textbox', 'tel': 'textbox', 'url': 'textbox',
          'password': 'textbox', 'number': 'spinbutton', 'submit': 'button'
        }[type] || 'textbox',
        'select': 'combobox',
        'textarea': 'textbox',
        'img': 'img',
        'nav': 'navigation',
        'main': 'main',
        'header': 'banner',
        'footer': 'contentinfo',
        'aside': 'complementary',
        'form': 'form',
        'article': 'article',
        'section': 'region',
        'ul': 'list', 'ol': 'list',
        'li': 'listitem',
        'table': 'table', 'tr': 'row', 'td': 'cell', 'th': 'columnheader',
        'h1': 'heading', 'h2': 'heading', 'h3': 'heading',
        'h4': 'heading', 'h5': 'heading', 'h6': 'heading'
      };

      if (typeof implicitRoles[tag] === 'object') {
        return implicitRoles[tag][type] || 'textbox';
      }
      return implicitRoles[tag] || 'generic';
    }

    function getAccessibleName(el) {
      // aria-label takes precedence
      const ariaLabel = el.getAttribute('aria-label');
      if (ariaLabel) return ariaLabel.trim();

      // aria-labelledby
      const labelledBy = el.getAttribute('aria-labelledby');
      if (labelledBy) {
        const labels = labelledBy.split(/\s+/).map(id => {
          const labelEl = document.getElementById(id);
          return labelEl ? labelEl.textContent : '';
        }).filter(Boolean);
        if (labels.length) return labels.join(' ').trim();
      }

      // For inputs, check associated label
      if (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT') {
        if (el.id) {
          const label = document.querySelector(`label[for="${el.id}"]`);
          if (label) return label.textContent.trim();
        }
        // Check parent label
        const parentLabel = el.closest('label');
        if (parentLabel) return parentLabel.textContent.trim();
      }

      // For images, use alt text
      if (el.tagName === 'IMG') {
        return el.getAttribute('alt') || '';
      }

      // For buttons and links, use text content
      if (['BUTTON', 'A'].includes(el.tagName)) {
        return el.textContent.trim().substring(0, 100);
      }

      // placeholder as fallback for inputs
      if (el.placeholder) {
        return el.placeholder;
      }

      return '';
    }

    function shouldIncludeElement(el, role) {
      if (!isElementVisible(el)) return false;

      // Always include interactive elements
      if (INTERACTIVE_ROLES.includes(role)) return true;

      // Include landmarks
      if (LANDMARK_ROLES.includes(role)) return true;

      // Include headings
      if (role === 'heading') return true;

      // Include images with alt text
      if (role === 'img' && el.getAttribute('alt')) return true;

      // Include elements with explicit ARIA
      if (el.hasAttribute('aria-label') || el.hasAttribute('aria-labelledby')) return true;

      // In non-interactive-only mode, include more elements
      if (!options.interactiveOnly) return true;

      return false;
    }

    function buildTree(root) {
      const nodes = [];

      function visit(el, depth) {
        if (!el || el.nodeType !== 1) return;
        if (depth > 20) return; // Prevent infinite recursion

        const role = getAriaRole(el);

        if (shouldIncludeElement(el, role)) {
          const name = getAccessibleName(el);
          const rect = el.getBoundingClientRect();

          // Check if in viewport
          const inViewport = rect.top < window.innerHeight && rect.bottom > 0 &&
                           rect.left < window.innerWidth && rect.right > 0;

          if (!options.viewportOnly || inViewport) {
            const ref = `e${refCounter++}`;
            window.__devBrowserRefs[ref] = el;

            const node = {
              role,
              name: name || undefined,
              ref,
              rect: { x: Math.round(rect.x), y: Math.round(rect.y),
                      width: Math.round(rect.width), height: Math.round(rect.height) }
            };

            // Add state info
            if (el.disabled) node.disabled = true;
            if (el.checked) node.checked = true;
            if (el.getAttribute('aria-expanded') === 'true') node.expanded = true;
            if (el.getAttribute('aria-selected') === 'true') node.selected = true;

            // Heading level
            if (role === 'heading') {
              const level = el.tagName.match(/H(\d)/)?.[1];
              if (level) node.level = parseInt(level);
            }

            nodes.push(node);

            if (nodes.length >= options.maxElements) return;
          }
        }

        // Visit children
        for (const child of el.children) {
          if (nodes.length >= options.maxElements) break;
          visit(child, depth + 1);
        }
      }

      visit(root, 0);
      return nodes;
    }

    // Build the tree
    const nodes = buildTree(document.body);

    // Format as YAML-like output
    const lines = nodes.map(node => {
      let line = `- ${node.role}`;
      if (node.name) line += ` "${node.name.substring(0, 80)}"`;
      line += ` [ref=${node.ref}]`;
      if (node.disabled) line += ' [disabled]';
      if (node.checked) line += ' [checked]';
      if (node.expanded) line += ' [expanded]';
      if (node.selected) line += ' [selected]';
      if (node.level) line += ` [level=${node.level}]`;
      return line;
    });

    if (nodes.length >= options.maxElements) {
      lines.push(`# (truncated at ${options.maxElements} elements)`);
    }

    return { snapshot: lines.join('\n'), refCount: nodes.length };
  } catch (err) {
    return { error: err.message };
  }
}

// ============================================================================
// Content Script Communication
// ============================================================================

async function getActiveTabId() {
  if (activeTabId) {
    try {
      await chrome.tabs.get(activeTabId);
      return activeTabId;
    } catch {
      activeTabId = null;
    }
  }

  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab) {
    throw new Error('No active tab found');
  }

  activeTabId = tab.id;
  return activeTabId;
}

async function sendToContentScript(action, params) {
  const tabId = await getActiveTabId();

  // Ensure content script is injected
  try {
    await chrome.scripting.executeScript({
      target: { tabId },
      files: ['content.js']
    });
  } catch (err) {
    console.log('[background] Content script injection:', err.message);
  }

  // Send message to content script
  const response = await chrome.tabs.sendMessage(tabId, { action, params });

  if (!response.success) {
    throw new Error(response.error || 'Action failed');
  }

  return response.data;
}

// ============================================================================
// Tab Tracking
// ============================================================================

chrome.tabs.onActivated.addListener((activeInfo) => {
  activeTabId = activeInfo.tabId;
  console.log('[background] Active tab changed:', activeTabId);
});

// ============================================================================
// Initialize
// ============================================================================

console.log('[background] OpenCode Browser Control starting...');
setupOffscreenDocument().catch(err => {
  console.error('[background] Failed to setup offscreen document:', err);
});
