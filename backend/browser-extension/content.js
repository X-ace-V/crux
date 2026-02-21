// content.js
// Injected into pages - handles DOM manipulation and interactions

(function() {
  // Prevent multiple injections
  if (window.__opencodeBrowserControlInjected) {
    return;
  }
  window.__opencodeBrowserControlInjected = true;

  console.log('[content] OpenCode Browser Control content script loaded');

  // ============================================================================
  // Message Handler
  // ============================================================================

  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    const { id, action, params } = message;

    if (!action) {
      return false;
    }

    console.log('[content] Received action:', action, params);

    // Handle the action asynchronously
    handleAction(action, params)
      .then(result => {
        sendResponse({ success: true, data: result });
      })
      .catch(err => {
        console.error('[content] Action error:', err);
        sendResponse({ success: false, error: err.message });
      });

    // Return true to indicate async response
    return true;
  });

  // ============================================================================
  // Action Handlers
  // ============================================================================

  async function handleAction(action, params) {
    switch (action) {
      case 'navigate':
        return handleNavigate(params);

      case 'snapshot':
        return handleSnapshot(params);

      case 'click':
        return handleClick(params);

      case 'type':
        return handleType(params);

      case 'keyboard':
        return handleKeyboard(params);

      case 'scroll':
        return handleScroll(params);

      case 'evaluate':
        return handleEvaluate(params);

      case 'wait':
        return handleWait(params);

      case 'hover':
        return handleHover(params);

      case 'select':
        return handleSelect(params);

      case 'file_upload':
        return handleFileUpload(params);

      case 'drag':
        return handleDrag(params);

      case 'get_text':
        return handleGetText(params);

      case 'is_visible':
        return handleIsVisible(params);

      case 'is_enabled':
        return handleIsEnabled(params);

      case 'is_checked':
        return handleIsChecked(params);

      case 'iframe':
        return handleIframe(params);

      case 'canvas_type':
        return handleCanvasType(params);

      case 'highlight':
        return handleHighlight(params);

      case 'sequence':
        return handleSequence(params);

      case 'script':
        return handleScript(params);

      case 'batch':
        return handleBatch(params);

      default:
        throw new Error(`Unknown action: ${action}`);
    }
  }

  // ============================================================================
  // Element Resolution
  // ============================================================================

  function getElementByRef(ref) {
    const refs = window.__devBrowserRefs;
    if (!refs) {
      throw new Error('No snapshot refs found. Call browser_snapshot first.');
    }
    const element = refs[ref];
    if (!element) {
      throw new Error(`Ref "${ref}" not found. Available refs: ${Object.keys(refs).slice(0, 10).join(', ')}...`);
    }
    return element;
  }

  function getElement(params) {
    if (params.ref) {
      return getElementByRef(params.ref);
    }
    if (params.selector) {
      const element = document.querySelector(params.selector);
      if (!element) {
        throw new Error(`Element not found: ${params.selector}`);
      }
      return element;
    }
    return null;
  }

  function getElementCenter(element) {
    const rect = element.getBoundingClientRect();
    return {
      x: rect.left + rect.width / 2,
      y: rect.top + rect.height / 2
    };
  }

  // ============================================================================
  // Navigate
  // ============================================================================

  async function handleNavigate(params) {
    let url = params.url;
    if (!url.match(/^https?:\/\//i)) {
      url = 'https://' + url;
    }

    // Navigate
    window.location.href = url;

    // Wait for navigation to start
    await sleep(100);

    return { navigated: true, url };
  }

  // ============================================================================
  // Snapshot
  // ============================================================================

  async function handleSnapshot(params) {
    // Inject and run snapshot script if not already present
    if (!window.__devBrowser_getAISnapshot) {
      await injectSnapshotScript();
    }

    const options = {
      interactiveOnly: params.interactive_only !== false,
      maxElements: params.max_elements || 300,
      viewportOnly: params.viewport_only || false
    };

    const snapshot = window.__devBrowser_getAISnapshot(options);
    const url = window.location.href;
    const title = document.title;

    return {
      snapshot: `# Page: ${title}\n# URL: ${url}\n\n${snapshot}`,
      url,
      title
    };
  }

  async function injectSnapshotScript() {
    // Inject snapshot script into page context
    return new Promise((resolve, reject) => {
      if (window.__devBrowser_getAISnapshot) {
        resolve();
        return;
      }

      // Create a script element to inject the snapshot code into page context
      const script = document.createElement('script');
      script.src = chrome.runtime.getURL('snapshot.js');
      script.onload = () => {
        script.remove();
        // Wait a bit for the script to initialize
        setTimeout(() => {
          if (window.__devBrowser_getAISnapshot) {
            resolve();
          } else {
            reject(new Error('Snapshot script loaded but functions not available'));
          }
        }, 50);
      };
      script.onerror = () => {
        script.remove();
        reject(new Error('Failed to load snapshot script'));
      };

      // Inject the script
      (document.head || document.documentElement).appendChild(script);
    });
  }

  // ============================================================================
  // Click
  // ============================================================================

  async function handleClick(params) {
    const { ref, selector, x, y, position, button, click_count } = params;

    let targetX, targetY;
    let targetDesc = '';

    if (position) {
      // Click at viewport position
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      targetX = vw / 2;
      targetY = position === 'center-lower' ? (vh * 2) / 3 : vh / 2;
      targetDesc = `position (${targetX}, ${targetY})`;
    } else if (x !== undefined && y !== undefined) {
      targetX = x;
      targetY = y;
      targetDesc = `coordinates (${x}, ${y})`;
    } else {
      const element = getElement(params);
      if (!element) {
        throw new Error('Must provide ref, selector, position, or x/y coordinates');
      }

      // Scroll into view
      element.scrollIntoView({ block: 'center', behavior: 'instant' });
      await sleep(50);

      const center = getElementCenter(element);
      targetX = center.x;
      targetY = center.y;
      targetDesc = ref ? `[ref=${ref}]` : `"${selector}"`;

      // Direct click on element
      const clickCount = click_count || 1;
      const mouseButton = button === 'right' ? 2 : button === 'middle' ? 1 : 0;

      for (let i = 0; i < clickCount; i++) {
        dispatchMouseEvent(element, 'mousedown', targetX, targetY, mouseButton);
        dispatchMouseEvent(element, 'mouseup', targetX, targetY, mouseButton);
        dispatchMouseEvent(element, 'click', targetX, targetY, mouseButton);
      }

      if (clickCount === 2) {
        dispatchMouseEvent(element, 'dblclick', targetX, targetY, mouseButton);
      }

      return { clicked: true, target: targetDesc };
    }

    // Click at coordinates
    const elementAtPoint = document.elementFromPoint(targetX, targetY);
    if (elementAtPoint) {
      const clickCount = click_count || 1;
      const mouseButton = button === 'right' ? 2 : button === 'middle' ? 1 : 0;

      for (let i = 0; i < clickCount; i++) {
        dispatchMouseEvent(elementAtPoint, 'mousedown', targetX, targetY, mouseButton);
        dispatchMouseEvent(elementAtPoint, 'mouseup', targetX, targetY, mouseButton);
        dispatchMouseEvent(elementAtPoint, 'click', targetX, targetY, mouseButton);
      }
    }

    return { clicked: true, target: targetDesc };
  }

  function dispatchMouseEvent(element, type, x, y, button = 0) {
    const event = new MouseEvent(type, {
      bubbles: true,
      cancelable: true,
      view: window,
      clientX: x,
      clientY: y,
      button: button,
      buttons: button === 0 ? 1 : button === 2 ? 2 : 4
    });
    element.dispatchEvent(event);
  }

  // ============================================================================
  // Type
  // ============================================================================

  async function handleType(params) {
    const { text, press_enter } = params;
    const element = getElement(params);

    if (element) {
      // Focus the element
      element.focus();
      await sleep(50);

      // Clear and set value
      if ('value' in element) {
        element.value = '';
        element.value = text;

        // Dispatch input events
        element.dispatchEvent(new Event('input', { bubbles: true }));
        element.dispatchEvent(new Event('change', { bubbles: true }));
      } else if (element.isContentEditable) {
        element.textContent = text;
        element.dispatchEvent(new Event('input', { bubbles: true }));
      }

      if (press_enter) {
        dispatchKeyboardEvent(element, 'keydown', 'Enter', 13);
        dispatchKeyboardEvent(element, 'keyup', 'Enter', 13);
        await sleep(100);
      }

      const target = params.ref ? `[ref=${params.ref}]` : `"${params.selector}"`;
      return { typed: true, text, target };
    }

    // Type into focused element
    const focused = document.activeElement;
    if (focused && 'value' in focused) {
      focused.value = text;
      focused.dispatchEvent(new Event('input', { bubbles: true }));
      focused.dispatchEvent(new Event('change', { bubbles: true }));

      if (press_enter) {
        dispatchKeyboardEvent(focused, 'keydown', 'Enter', 13);
        dispatchKeyboardEvent(focused, 'keyup', 'Enter', 13);
      }
    }

    return { typed: true, text, target: 'focused element' };
  }

  // ============================================================================
  // Keyboard
  // ============================================================================

  async function handleKeyboard(params) {
    const { action, key, text, typing_delay } = params;
    const target = document.activeElement || document.body;
    const delay = typing_delay || 20;

    switch (action) {
      case 'press':
        if (!key) throw new Error('key is required for press action');
        await pressKey(target, key);
        return { pressed: key };

      case 'type':
        if (!text) throw new Error('text is required for type action');
        for (const char of text) {
          dispatchKeyboardEvent(target, 'keydown', char, char.charCodeAt(0));
          dispatchKeyboardEvent(target, 'keypress', char, char.charCodeAt(0));
          dispatchKeyboardEvent(target, 'keyup', char, char.charCodeAt(0));
          await sleep(delay);
        }
        return { typed: text };

      case 'down':
        if (!key) throw new Error('key is required for down action');
        dispatchKeyboardEvent(target, 'keydown', key, getKeyCode(key));
        return { keydown: key };

      case 'up':
        if (!key) throw new Error('key is required for up action');
        dispatchKeyboardEvent(target, 'keyup', key, getKeyCode(key));
        return { keyup: key };

      default:
        throw new Error(`Unknown keyboard action: ${action}`);
    }
  }

  async function pressKey(element, keyCombo) {
    // Parse key combinations like "Control+c", "Meta+v", "Enter"
    const parts = keyCombo.split('+');
    const modifiers = {
      ctrl: false,
      alt: false,
      shift: false,
      meta: false
    };

    let mainKey = parts[parts.length - 1];

    for (let i = 0; i < parts.length - 1; i++) {
      const mod = parts[i].toLowerCase();
      if (mod === 'control' || mod === 'ctrl') modifiers.ctrl = true;
      if (mod === 'alt') modifiers.alt = true;
      if (mod === 'shift') modifiers.shift = true;
      if (mod === 'meta' || mod === 'cmd' || mod === 'command') modifiers.meta = true;
    }

    const keyCode = getKeyCode(mainKey);

    const eventInit = {
      bubbles: true,
      cancelable: true,
      key: mainKey,
      code: getKeyCode(mainKey, true),
      keyCode: keyCode,
      which: keyCode,
      ctrlKey: modifiers.ctrl,
      altKey: modifiers.alt,
      shiftKey: modifiers.shift,
      metaKey: modifiers.meta
    };

    element.dispatchEvent(new KeyboardEvent('keydown', eventInit));
    element.dispatchEvent(new KeyboardEvent('keyup', eventInit));
  }

  function dispatchKeyboardEvent(element, type, key, keyCode) {
    const event = new KeyboardEvent(type, {
      bubbles: true,
      cancelable: true,
      key: key,
      code: getKeyCode(key, true),
      keyCode: keyCode,
      which: keyCode
    });
    element.dispatchEvent(event);
  }

  function getKeyCode(key, asCode = false) {
    const keyMap = {
      'Enter': asCode ? 'Enter' : 13,
      'Tab': asCode ? 'Tab' : 9,
      'Escape': asCode ? 'Escape' : 27,
      'Backspace': asCode ? 'Backspace' : 8,
      'Delete': asCode ? 'Delete' : 46,
      'ArrowUp': asCode ? 'ArrowUp' : 38,
      'ArrowDown': asCode ? 'ArrowDown' : 40,
      'ArrowLeft': asCode ? 'ArrowLeft' : 37,
      'ArrowRight': asCode ? 'ArrowRight' : 39,
      'Home': asCode ? 'Home' : 36,
      'End': asCode ? 'End' : 35,
      'PageUp': asCode ? 'PageUp' : 33,
      'PageDown': asCode ? 'PageDown' : 34,
      'Space': asCode ? 'Space' : 32,
      ' ': asCode ? 'Space' : 32
    };

    if (keyMap[key]) return keyMap[key];
    if (asCode) return `Key${key.toUpperCase()}`;
    return key.toUpperCase().charCodeAt(0);
  }

  // ============================================================================
  // Scroll
  // ============================================================================

  async function handleScroll(params) {
    const { direction, amount, position } = params;

    // Scroll element into view
    if (params.ref || params.selector) {
      const element = getElement(params);
      element.scrollIntoView({ block: 'center', behavior: 'smooth' });
      await sleep(300);
      const target = params.ref ? `[ref=${params.ref}]` : `"${params.selector}"`;
      return { scrolled: true, target, action: 'into view' };
    }

    // Scroll to position
    if (position) {
      if (position === 'top') {
        window.scrollTo({ top: 0, behavior: 'smooth' });
      } else if (position === 'bottom') {
        window.scrollTo({ top: document.body.scrollHeight, behavior: 'smooth' });
      }
      await sleep(300);
      return { scrolled: true, position };
    }

    // Scroll by direction
    if (direction) {
      const scrollAmount = amount || 500;
      let deltaX = 0, deltaY = 0;

      switch (direction) {
        case 'up': deltaY = -scrollAmount; break;
        case 'down': deltaY = scrollAmount; break;
        case 'left': deltaX = -scrollAmount; break;
        case 'right': deltaX = scrollAmount; break;
      }

      window.scrollBy({ left: deltaX, top: deltaY, behavior: 'smooth' });
      await sleep(300);
      return { scrolled: true, direction, amount: scrollAmount };
    }

    throw new Error('Provide direction, ref, selector, or position');
  }

  // ============================================================================
  // Evaluate
  // ============================================================================

  async function handleEvaluate(params) {
    const { script } = params;
    const result = eval(script);
    return {
      result: result === undefined ? 'undefined' : JSON.stringify(result, null, 2)
    };
  }

  // ============================================================================
  // Wait
  // ============================================================================

  async function handleWait(params) {
    const { condition, selector, script, timeout } = params;
    const waitTimeout = timeout || 30000;
    const startTime = Date.now();

    switch (condition) {
      case 'selector':
        if (!selector) throw new Error('selector is required');
        await waitForSelector(selector, waitTimeout);
        return { waited: true, condition: 'selector', selector };

      case 'hidden':
        if (!selector) throw new Error('selector is required');
        await waitForHidden(selector, waitTimeout);
        return { waited: true, condition: 'hidden', selector };

      case 'navigation':
        // Already navigated if we're here
        return { waited: true, condition: 'navigation', url: window.location.href };

      case 'network_idle':
        await waitForNetworkIdle(waitTimeout);
        return { waited: true, condition: 'network_idle' };

      case 'timeout':
        const waitMs = timeout || 1000;
        await sleep(waitMs);
        return { waited: true, condition: 'timeout', ms: waitMs };

      case 'function':
        if (!script) throw new Error('script is required for function condition');
        await waitForFunction(script, waitTimeout);
        return { waited: true, condition: 'function' };

      default:
        throw new Error(`Unknown wait condition: ${condition}`);
    }
  }

  async function waitForSelector(selector, timeout) {
    const startTime = Date.now();
    while (Date.now() - startTime < timeout) {
      if (document.querySelector(selector)) {
        return;
      }
      await sleep(100);
    }
    throw new Error(`Timeout waiting for selector: ${selector}`);
  }

  async function waitForHidden(selector, timeout) {
    const startTime = Date.now();
    while (Date.now() - startTime < timeout) {
      const element = document.querySelector(selector);
      if (!element || !isElementVisible(element)) {
        return;
      }
      await sleep(100);
    }
    throw new Error(`Timeout waiting for element to be hidden: ${selector}`);
  }

  async function waitForNetworkIdle(timeout) {
    // Simple implementation: wait for a period with no network activity
    await sleep(Math.min(timeout, 2000));
  }

  async function waitForFunction(script, timeout) {
    const startTime = Date.now();
    while (Date.now() - startTime < timeout) {
      try {
        const result = eval(script);
        if (result) return;
      } catch {}
      await sleep(100);
    }
    throw new Error('Timeout waiting for function condition');
  }

  function isElementVisible(element) {
    const style = window.getComputedStyle(element);
    return style.display !== 'none' &&
           style.visibility !== 'hidden' &&
           style.opacity !== '0' &&
           element.offsetWidth > 0 &&
           element.offsetHeight > 0;
  }

  // ============================================================================
  // Hover
  // ============================================================================

  async function handleHover(params) {
    const { x, y } = params;

    let targetX, targetY;
    let targetDesc = '';

    if (x !== undefined && y !== undefined) {
      targetX = x;
      targetY = y;
      targetDesc = `coordinates (${x}, ${y})`;
    } else {
      const element = getElement(params);
      if (!element) {
        throw new Error('Provide ref, selector, or x/y coordinates');
      }

      element.scrollIntoView({ block: 'center', behavior: 'instant' });
      await sleep(50);

      const center = getElementCenter(element);
      targetX = center.x;
      targetY = center.y;
      targetDesc = params.ref ? `[ref=${params.ref}]` : `"${params.selector}"`;

      // Dispatch hover events
      dispatchMouseEvent(element, 'mouseenter', targetX, targetY);
      dispatchMouseEvent(element, 'mouseover', targetX, targetY);
      dispatchMouseEvent(element, 'mousemove', targetX, targetY);

      return { hovered: true, target: targetDesc };
    }

    const elementAtPoint = document.elementFromPoint(targetX, targetY);
    if (elementAtPoint) {
      dispatchMouseEvent(elementAtPoint, 'mouseenter', targetX, targetY);
      dispatchMouseEvent(elementAtPoint, 'mouseover', targetX, targetY);
      dispatchMouseEvent(elementAtPoint, 'mousemove', targetX, targetY);
    }

    return { hovered: true, target: targetDesc };
  }

  // ============================================================================
  // Select
  // ============================================================================

  async function handleSelect(params) {
    const { value, label, index } = params;
    const element = getElement(params);

    if (!element || element.tagName !== 'SELECT') {
      throw new Error('Element is not a select');
    }

    if (value !== undefined) {
      element.value = value;
    } else if (label !== undefined) {
      const option = Array.from(element.options).find(o => o.text === label);
      if (option) {
        element.value = option.value;
      } else {
        throw new Error(`Option with label "${label}" not found`);
      }
    } else if (index !== undefined) {
      if (index >= 0 && index < element.options.length) {
        element.selectedIndex = index;
      } else {
        throw new Error(`Invalid option index: ${index}`);
      }
    }

    element.dispatchEvent(new Event('change', { bubbles: true }));

    const target = params.ref ? `[ref=${params.ref}]` : `"${params.selector}"`;
    return { selected: true, target };
  }

  // ============================================================================
  // File Upload (Limited support)
  // ============================================================================

  async function handleFileUpload(params) {
    // File upload is limited in extensions - we can't programmatically set files
    // This would require native messaging or debugger API
    throw new Error('File upload is not fully supported in extension mode. Use the browser\'s file picker manually.');
  }

  // ============================================================================
  // Drag
  // ============================================================================

  async function handleDrag(params) {
    const {
      source_ref, source_selector, source_x, source_y,
      target_ref, target_selector, target_x, target_y
    } = params;

    let sourcePos, targetPos;

    // Get source position
    if (source_x !== undefined && source_y !== undefined) {
      sourcePos = { x: source_x, y: source_y };
    } else if (source_ref || source_selector) {
      const element = getElement({ ref: source_ref, selector: source_selector });
      const center = getElementCenter(element);
      sourcePos = center;
    } else {
      throw new Error('Provide source_ref, source_selector, or source_x/y');
    }

    // Get target position
    if (target_x !== undefined && target_y !== undefined) {
      targetPos = { x: target_x, y: target_y };
    } else if (target_ref || target_selector) {
      const element = getElement({ ref: target_ref, selector: target_selector });
      const center = getElementCenter(element);
      targetPos = center;
    } else {
      throw new Error('Provide target_ref, target_selector, or target_x/y');
    }

    // Perform drag
    const sourceElement = document.elementFromPoint(sourcePos.x, sourcePos.y);
    const targetElement = document.elementFromPoint(targetPos.x, targetPos.y);

    if (sourceElement) {
      // Mouse down at source
      dispatchMouseEvent(sourceElement, 'mousedown', sourcePos.x, sourcePos.y);

      // Move to target (simulate drag)
      const steps = 10;
      for (let i = 1; i <= steps; i++) {
        const x = sourcePos.x + (targetPos.x - sourcePos.x) * (i / steps);
        const y = sourcePos.y + (targetPos.y - sourcePos.y) * (i / steps);
        dispatchMouseEvent(document.body, 'mousemove', x, y);
        await sleep(10);
      }

      // Mouse up at target
      if (targetElement) {
        dispatchMouseEvent(targetElement, 'mouseup', targetPos.x, targetPos.y);
      }
    }

    return {
      dragged: true,
      from: sourcePos,
      to: targetPos
    };
  }

  // ============================================================================
  // Get Text
  // ============================================================================

  async function handleGetText(params) {
    const element = getElement(params);
    if (!element) {
      throw new Error('Element not found');
    }

    let text, type;
    if (element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement) {
      text = element.value;
      type = 'value';
    } else if (element instanceof HTMLSelectElement) {
      text = element.options[element.selectedIndex]?.text || '';
      type = 'value';
    } else {
      text = element.textContent || '';
      type = 'text';
    }

    const target = params.ref ? `[ref=${params.ref}]` : `"${params.selector}"`;
    return { target, type, text };
  }

  // ============================================================================
  // Is Visible
  // ============================================================================

  async function handleIsVisible(params) {
    try {
      const element = getElement(params);
      if (!element) {
        return { visible: false, reason: 'not found' };
      }
      const visible = isElementVisible(element);
      return { visible };
    } catch {
      return { visible: false, reason: 'not found' };
    }
  }

  // ============================================================================
  // Is Enabled
  // ============================================================================

  async function handleIsEnabled(params) {
    try {
      const element = getElement(params);
      if (!element) {
        return { enabled: false, reason: 'not found' };
      }
      const enabled = !element.disabled;
      return { enabled };
    } catch {
      return { enabled: false, reason: 'not found' };
    }
  }

  // ============================================================================
  // Is Checked
  // ============================================================================

  async function handleIsChecked(params) {
    try {
      const element = getElement(params);
      if (!element) {
        return { checked: false, reason: 'not found' };
      }
      const checked = element.checked === true;
      return { checked };
    } catch {
      return { checked: false, reason: 'not found' };
    }
  }

  // ============================================================================
  // Iframe
  // ============================================================================

  async function handleIframe(params) {
    const { action } = params;

    if (action === 'enter') {
      const element = getElement(params);
      if (!element || element.tagName !== 'IFRAME') {
        throw new Error('Element is not an iframe');
      }
      // Note: Cross-origin iframes cannot be accessed
      try {
        const frameDoc = element.contentDocument || element.contentWindow?.document;
        if (frameDoc) {
          return { entered: true, url: element.src };
        }
      } catch {
        throw new Error('Cannot access cross-origin iframe');
      }
    }

    if (action === 'exit') {
      return { exited: true };
    }

    throw new Error(`Unknown iframe action: ${action}`);
  }

  // ============================================================================
  // Canvas Type
  // ============================================================================

  async function handleCanvasType(params) {
    const { text, position } = params;

    // Click in center of viewport
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const clickX = vw / 2;
    const clickY = (vh * 2) / 3;

    const elementAtPoint = document.elementFromPoint(clickX, clickY);
    if (elementAtPoint) {
      dispatchMouseEvent(elementAtPoint, 'mousedown', clickX, clickY);
      dispatchMouseEvent(elementAtPoint, 'mouseup', clickX, clickY);
      dispatchMouseEvent(elementAtPoint, 'click', clickX, clickY);
    }

    await sleep(100);

    // Jump to start if needed
    if (position !== 'current') {
      const isMac = navigator.platform.toUpperCase().indexOf('MAC') >= 0;
      await pressKey(document.activeElement || document.body, isMac ? 'Meta+Home' : 'Control+Home');
      await sleep(50);
    }

    // Type the text
    const target = document.activeElement || document.body;
    for (const char of text) {
      dispatchKeyboardEvent(target, 'keydown', char, char.charCodeAt(0));
      dispatchKeyboardEvent(target, 'keypress', char, char.charCodeAt(0));
      dispatchKeyboardEvent(target, 'keyup', char, char.charCodeAt(0));
      await sleep(20);
    }

    const posDesc = position === 'current' ? 'current position' : 'document start';
    return { typed: true, text: text.substring(0, 50), position: posDesc };
  }

  // ============================================================================
  // Highlight
  // ============================================================================

  async function handleHighlight(params) {
    const { enabled } = params;

    if (enabled) {
      injectHighlightStyle();
      document.documentElement.classList.add('__browser-mcp-active');
      return { highlight: true };
    } else {
      document.documentElement.classList.remove('__browser-mcp-active');
      const style = document.getElementById('__browser-mcp-glow');
      if (style) style.remove();
      return { highlight: false };
    }
  }

  function injectHighlightStyle() {
    if (document.getElementById('__browser-mcp-glow')) return;

    const style = document.createElement('style');
    style.id = '__browser-mcp-glow';
    style.textContent = `
      @keyframes __browser-mcp-rainbow {
        0% { box-shadow: inset 0 0 0 4px #ff0000; }
        17% { box-shadow: inset 0 0 0 4px #ff8800; }
        33% { box-shadow: inset 0 0 0 4px #ffff00; }
        50% { box-shadow: inset 0 0 0 4px #00ff00; }
        67% { box-shadow: inset 0 0 0 4px #0088ff; }
        83% { box-shadow: inset 0 0 0 4px #8800ff; }
        100% { box-shadow: inset 0 0 0 4px #ff0000; }
      }
      html.__browser-mcp-active {
        animation: __browser-mcp-rainbow 3s linear infinite !important;
      }
    `;
    document.head.appendChild(style);
  }

  // ============================================================================
  // Sequence
  // ============================================================================

  async function handleSequence(params) {
    const { actions } = params;
    const results = [];

    for (let i = 0; i < actions.length; i++) {
      const step = actions[i];
      const stepNum = i + 1;

      try {
        let result;
        switch (step.action) {
          case 'click':
            result = await handleClick(step);
            results.push(`${stepNum}. Clicked ${result.target}`);
            break;
          case 'type':
            result = await handleType(step);
            results.push(`${stepNum}. Typed "${step.text}"`);
            break;
          case 'snapshot':
            result = await handleSnapshot(step);
            results.push(`${stepNum}. Snapshot taken`);
            break;
          case 'screenshot':
            results.push(`${stepNum}. Screenshot (handled by background)`);
            break;
          case 'wait':
            await sleep(step.timeout || 1000);
            results.push(`${stepNum}. Waited ${step.timeout || 1000}ms`);
            break;
          default:
            results.push(`${stepNum}. Unknown action: ${step.action}`);
        }
      } catch (err) {
        results.push(`${stepNum}. FAILED: ${err.message}`);
        return { completed: false, results, failedAt: stepNum, error: err.message };
      }
    }

    return { completed: true, results };
  }

  // ============================================================================
  // Script (browser_script)
  // ============================================================================

  async function handleScript(params) {
    const { actions } = params;
    const results = [];
    let snapshotResult = null;

    for (let i = 0; i < actions.length; i++) {
      const step = actions[i];
      const stepNum = i + 1;

      try {
        switch (step.action) {
          case 'goto':
            window.location.href = step.url.startsWith('http') ? step.url : 'https://' + step.url;
            results.push(`${stepNum}. Navigating to ${step.url}`);
            // Can't continue after navigation
            return { completed: false, results, note: 'Navigation started - remaining steps skipped' };

          case 'waitForLoad':
            await sleep(step.timeout || 2000);
            results.push(`${stepNum}. Waited for load`);
            break;

          case 'waitForSelector':
            await waitForSelector(step.selector, step.timeout || 10000);
            results.push(`${stepNum}. Found "${step.selector}"`);
            break;

          case 'waitForNavigation':
            await sleep(step.timeout || 2000);
            results.push(`${stepNum}. Navigation completed`);
            break;

          case 'findAndFill':
            const fillEl = document.querySelector(step.selector);
            if (fillEl) {
              fillEl.focus();
              fillEl.value = step.text || '';
              fillEl.dispatchEvent(new Event('input', { bubbles: true }));
              if (step.pressEnter) {
                dispatchKeyboardEvent(fillEl, 'keydown', 'Enter', 13);
                dispatchKeyboardEvent(fillEl, 'keyup', 'Enter', 13);
              }
              results.push(`${stepNum}. Filled "${step.selector}"`);
            } else if (step.skipIfNotFound) {
              results.push(`${stepNum}. Skipped (not found): "${step.selector}"`);
            } else {
              throw new Error(`Element not found: "${step.selector}"`);
            }
            break;

          case 'findAndClick':
            const clickEl = document.querySelector(step.selector);
            if (clickEl) {
              clickEl.click();
              results.push(`${stepNum}. Clicked "${step.selector}"`);
            } else if (step.skipIfNotFound) {
              results.push(`${stepNum}. Skipped (not found): "${step.selector}"`);
            } else {
              throw new Error(`Element not found: "${step.selector}"`);
            }
            break;

          case 'fillByRef':
            const refFillEl = getElementByRef(step.ref);
            refFillEl.focus();
            refFillEl.value = step.text || '';
            refFillEl.dispatchEvent(new Event('input', { bubbles: true }));
            if (step.pressEnter) {
              dispatchKeyboardEvent(refFillEl, 'keydown', 'Enter', 13);
            }
            results.push(`${stepNum}. Filled [ref=${step.ref}]`);
            break;

          case 'clickByRef':
            const refClickEl = getElementByRef(step.ref);
            refClickEl.click();
            results.push(`${stepNum}. Clicked [ref=${step.ref}]`);
            break;

          case 'snapshot':
            snapshotResult = await handleSnapshot({});
            results.push(`${stepNum}. Snapshot taken`);
            break;

          case 'screenshot':
            results.push(`${stepNum}. Screenshot (handled by background)`);
            break;

          case 'keyboard':
            if (step.key) {
              await pressKey(document.activeElement || document.body, step.key);
              results.push(`${stepNum}. Pressed ${step.key}`);
            } else if (step.text) {
              await handleKeyboard({ action: 'type', text: step.text });
              results.push(`${stepNum}. Typed "${step.text}"`);
            }
            break;

          case 'evaluate':
            const evalResult = eval(step.code);
            results.push(`${stepNum}. Evaluated: ${JSON.stringify(evalResult)}`);
            break;

          default:
            results.push(`${stepNum}. Unknown action: ${step.action}`);
        }
      } catch (err) {
        results.push(`${stepNum}. FAILED: ${err.message}`);
        // Capture snapshot on failure
        try {
          snapshotResult = await handleSnapshot({});
          results.push(`-> Captured page state at failure`);
        } catch {}
        return { completed: false, results, failedAt: stepNum, error: err.message, snapshot: snapshotResult?.snapshot };
      }
    }

    // Auto-capture final state
    if (!snapshotResult) {
      try {
        snapshotResult = await handleSnapshot({});
        results.push(`-> Auto-captured final page state`);
      } catch {}
    }

    return { completed: true, results, snapshot: snapshotResult?.snapshot };
  }

  // ============================================================================
  // Batch (browser_batch_actions)
  // ============================================================================

  async function handleBatch(params) {
    // Batch actions involve navigation to multiple URLs
    // This is limited in content script context - each navigation would reload the page
    throw new Error('Batch actions with multiple URLs require page navigation which resets the content script. Use browser_script with goto action instead, or call browser_navigate separately for each URL.');
  }

  // ============================================================================
  // Utilities
  // ============================================================================

  function sleep(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
  }

})();
