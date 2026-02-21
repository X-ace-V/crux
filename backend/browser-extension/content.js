// content.js
// Injected into pages - handles DOM manipulation and interactions
// Snapshot is handled by background.js using executeScript with world: MAIN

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
    const { action, params } = message;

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
      case 'highlight':
        return handleHighlight(params);
      default:
        throw new Error(`Unknown action: ${action}`);
    }
  }

  // ============================================================================
  // Element Selection
  // ============================================================================

  function getElement(params) {
    if (params.ref) {
      // Refs are stored by snapshot in window.__devBrowserRefs
      const refs = window.__devBrowserRefs;
      if (!refs) {
        throw new Error('No snapshot refs found. Call browser_snapshot first.');
      }
      const element = refs[params.ref];
      if (!element) {
        throw new Error(`Ref "${params.ref}" not found. Take a new snapshot.`);
      }
      return element;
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
  // Click
  // ============================================================================

  async function handleClick(params) {
    const { ref, selector, x, y, position, button, click_count } = params;

    let targetX, targetY;
    let targetDesc = '';

    if (position) {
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
      const center = getElementCenter(element);
      targetX = center.x;
      targetY = center.y;
      targetDesc = ref ? `ref ${ref}` : `selector ${selector}`;
    }

    // Get element at point and click it
    const targetElement = document.elementFromPoint(targetX, targetY);
    if (!targetElement) {
      throw new Error(`No element at coordinates (${targetX}, ${targetY})`);
    }

    // Dispatch mouse events
    const clickCount = click_count || 1;
    const buttonCode = button === 'right' ? 2 : button === 'middle' ? 1 : 0;

    for (let i = 0; i < clickCount; i++) {
      const eventInit = {
        bubbles: true,
        cancelable: true,
        view: window,
        clientX: targetX,
        clientY: targetY,
        button: buttonCode,
        detail: i + 1
      };

      targetElement.dispatchEvent(new MouseEvent('mousedown', eventInit));
      targetElement.dispatchEvent(new MouseEvent('mouseup', eventInit));
      targetElement.dispatchEvent(new MouseEvent('click', eventInit));
    }

    // Focus if it's focusable
    if (targetElement.focus) {
      targetElement.focus();
    }

    return { clicked: targetDesc, x: targetX, y: targetY };
  }

  // ============================================================================
  // Type
  // ============================================================================

  async function handleType(params) {
    const { ref, selector, text, press_enter } = params;

    let element;
    if (ref || selector) {
      element = getElement(params);
    } else {
      element = document.activeElement;
    }

    if (!element || element === document.body) {
      throw new Error('No element to type into. Provide ref/selector or focus an element first.');
    }

    // Focus the element
    element.focus();

    // Clear existing value if it's an input
    if ('value' in element) {
      element.value = '';
      element.dispatchEvent(new Event('input', { bubbles: true }));
    }

    // Type each character
    for (const char of text) {
      element.dispatchEvent(new KeyboardEvent('keydown', { key: char, bubbles: true }));
      element.dispatchEvent(new KeyboardEvent('keypress', { key: char, bubbles: true }));

      if ('value' in element) {
        element.value += char;
      } else if (element.isContentEditable) {
        document.execCommand('insertText', false, char);
      }

      element.dispatchEvent(new InputEvent('input', { data: char, bubbles: true }));
      element.dispatchEvent(new KeyboardEvent('keyup', { key: char, bubbles: true }));
    }

    // Press Enter if requested
    if (press_enter) {
      element.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true }));
      element.dispatchEvent(new KeyboardEvent('keypress', { key: 'Enter', code: 'Enter', bubbles: true }));
      element.dispatchEvent(new KeyboardEvent('keyup', { key: 'Enter', code: 'Enter', bubbles: true }));

      // Submit form if in a form
      const form = element.closest('form');
      if (form) {
        form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      }
    }

    return { typed: text, enterPressed: !!press_enter };
  }

  // ============================================================================
  // Keyboard
  // ============================================================================

  async function handleKeyboard(params) {
    const { action, key, text, typing_delay } = params;
    const target = document.activeElement || document.body;

    if (action === 'type' && text) {
      for (const char of text) {
        target.dispatchEvent(new KeyboardEvent('keydown', { key: char, bubbles: true }));
        target.dispatchEvent(new KeyboardEvent('keypress', { key: char, bubbles: true }));
        target.dispatchEvent(new KeyboardEvent('keyup', { key: char, bubbles: true }));

        if (typing_delay) {
          await sleep(typing_delay);
        }
      }
      return { typed: text };
    }

    if (key) {
      const eventInit = { key, code: key, bubbles: true, cancelable: true };

      if (action === 'press' || action === 'down') {
        target.dispatchEvent(new KeyboardEvent('keydown', eventInit));
      }
      if (action === 'press') {
        target.dispatchEvent(new KeyboardEvent('keypress', eventInit));
      }
      if (action === 'press' || action === 'up') {
        target.dispatchEvent(new KeyboardEvent('keyup', eventInit));
      }

      return { key, action };
    }

    throw new Error('Must provide key or text');
  }

  // ============================================================================
  // Scroll
  // ============================================================================

  async function handleScroll(params) {
    const { direction, amount, ref, selector, position } = params;

    let target = document;
    if (ref || selector) {
      target = getElement(params);
    }

    const scrollAmount = amount || 300;

    if (position === 'top') {
      if (target === document) {
        window.scrollTo(0, 0);
      } else {
        target.scrollTop = 0;
      }
      return { scrolled: 'to top' };
    }

    if (position === 'bottom') {
      if (target === document) {
        window.scrollTo(0, document.body.scrollHeight);
      } else {
        target.scrollTop = target.scrollHeight;
      }
      return { scrolled: 'to bottom' };
    }

    const scrollOptions = { behavior: 'smooth' };
    switch (direction) {
      case 'up':
        scrollOptions.top = -scrollAmount;
        break;
      case 'down':
        scrollOptions.top = scrollAmount;
        break;
      case 'left':
        scrollOptions.left = -scrollAmount;
        break;
      case 'right':
        scrollOptions.left = scrollAmount;
        break;
    }

    if (target === document) {
      window.scrollBy(scrollOptions);
    } else {
      target.scrollBy(scrollOptions);
    }

    return { scrolled: direction || 'default', amount: scrollAmount };
  }

  // ============================================================================
  // Evaluate
  // ============================================================================

  async function handleEvaluate(params) {
    const { script } = params;
    try {
      const result = eval(script);
      return { result: JSON.stringify(result) };
    } catch (err) {
      throw new Error(`Eval failed: ${err.message}`);
    }
  }

  // ============================================================================
  // Wait
  // ============================================================================

  async function handleWait(params) {
    const { condition, selector, script, timeout } = params;
    const maxWait = timeout || 30000;
    const startTime = Date.now();

    switch (condition) {
      case 'selector':
        while (Date.now() - startTime < maxWait) {
          if (document.querySelector(selector)) {
            return { waited: 'selector', found: true };
          }
          await sleep(100);
        }
        throw new Error(`Timeout waiting for selector: ${selector}`);

      case 'hidden':
        while (Date.now() - startTime < maxWait) {
          const el = document.querySelector(selector);
          if (!el || !isVisible(el)) {
            return { waited: 'hidden', hidden: true };
          }
          await sleep(100);
        }
        throw new Error(`Timeout waiting for element to hide: ${selector}`);

      case 'timeout':
        await sleep(Math.min(timeout || 1000, maxWait));
        return { waited: 'timeout', duration: timeout || 1000 };

      case 'network_idle':
        // Simple approximation - wait for no new requests
        await sleep(Math.min(1000, maxWait));
        return { waited: 'network_idle' };

      case 'function':
        while (Date.now() - startTime < maxWait) {
          try {
            if (eval(script)) {
              return { waited: 'function', result: true };
            }
          } catch {}
          await sleep(100);
        }
        throw new Error('Timeout waiting for function to return true');

      default:
        throw new Error(`Unknown wait condition: ${condition}`);
    }
  }

  // ============================================================================
  // Hover
  // ============================================================================

  async function handleHover(params) {
    const { ref, selector, x, y } = params;

    let targetX, targetY;

    if (x !== undefined && y !== undefined) {
      targetX = x;
      targetY = y;
    } else {
      const element = getElement(params);
      if (!element) {
        throw new Error('Must provide ref, selector, or x/y coordinates');
      }
      const center = getElementCenter(element);
      targetX = center.x;
      targetY = center.y;
    }

    const targetElement = document.elementFromPoint(targetX, targetY);
    if (targetElement) {
      targetElement.dispatchEvent(new MouseEvent('mouseenter', { bubbles: true, clientX: targetX, clientY: targetY }));
      targetElement.dispatchEvent(new MouseEvent('mouseover', { bubbles: true, clientX: targetX, clientY: targetY }));
      targetElement.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: targetX, clientY: targetY }));
    }

    return { hovered: true, x: targetX, y: targetY };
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

    let selectedValue;
    if (value !== undefined) {
      element.value = value;
      selectedValue = value;
    } else if (label !== undefined) {
      const option = Array.from(element.options).find(o => o.text === label);
      if (option) {
        element.value = option.value;
        selectedValue = option.value;
      }
    } else if (index !== undefined) {
      if (index >= 0 && index < element.options.length) {
        element.selectedIndex = index;
        selectedValue = element.options[index].value;
      }
    }

    element.dispatchEvent(new Event('change', { bubbles: true }));
    return { selected: selectedValue };
  }

  // ============================================================================
  // File Upload
  // ============================================================================

  async function handleFileUpload(params) {
    throw new Error('File upload is not supported via content script. Use browser automation tools instead.');
  }

  // ============================================================================
  // Drag
  // ============================================================================

  async function handleDrag(params) {
    const { source_ref, source_selector, source_x, source_y,
            target_ref, target_selector, target_x, target_y } = params;

    let startX, startY, endX, endY;

    if (source_x !== undefined && source_y !== undefined) {
      startX = source_x;
      startY = source_y;
    } else {
      const sourceEl = getElement({ ref: source_ref, selector: source_selector });
      const center = getElementCenter(sourceEl);
      startX = center.x;
      startY = center.y;
    }

    if (target_x !== undefined && target_y !== undefined) {
      endX = target_x;
      endY = target_y;
    } else {
      const targetEl = getElement({ ref: target_ref, selector: target_selector });
      const center = getElementCenter(targetEl);
      endX = center.x;
      endY = center.y;
    }

    const sourceEl = document.elementFromPoint(startX, startY);
    const targetEl = document.elementFromPoint(endX, endY);

    if (sourceEl) {
      sourceEl.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, clientX: startX, clientY: startY }));
      sourceEl.dispatchEvent(new DragEvent('dragstart', { bubbles: true, clientX: startX, clientY: startY }));
    }

    if (targetEl) {
      targetEl.dispatchEvent(new DragEvent('dragover', { bubbles: true, clientX: endX, clientY: endY }));
      targetEl.dispatchEvent(new DragEvent('drop', { bubbles: true, clientX: endX, clientY: endY }));
      targetEl.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, clientX: endX, clientY: endY }));
    }

    return { dragged: true, from: { x: startX, y: startY }, to: { x: endX, y: endY } };
  }

  // ============================================================================
  // Get Text
  // ============================================================================

  async function handleGetText(params) {
    const element = getElement(params);
    if (!element) {
      throw new Error('Must provide ref or selector');
    }

    const text = element.innerText || element.textContent || '';
    return { text: text.trim(), tagName: element.tagName.toLowerCase() };
  }

  // ============================================================================
  // Is Visible
  // ============================================================================

  async function handleIsVisible(params) {
    const element = getElement(params);
    return { visible: isVisible(element) };
  }

  function isVisible(el) {
    if (!el) return false;
    const style = window.getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden') return false;
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  }

  // ============================================================================
  // Is Enabled
  // ============================================================================

  async function handleIsEnabled(params) {
    const element = getElement(params);
    return { enabled: !element.disabled };
  }

  // ============================================================================
  // Is Checked
  // ============================================================================

  async function handleIsChecked(params) {
    const element = getElement(params);
    return { checked: !!element.checked };
  }

  // ============================================================================
  // Highlight
  // ============================================================================

  async function handleHighlight(params) {
    const { enabled } = params;

    // Remove existing highlights
    document.querySelectorAll('.__opencode_highlight').forEach(el => el.remove());

    if (!enabled) {
      return { highlighting: false };
    }

    // Add highlights to all ref elements
    const refs = window.__devBrowserRefs || {};
    for (const [ref, element] of Object.entries(refs)) {
      if (!element || !isVisible(element)) continue;

      const rect = element.getBoundingClientRect();
      const highlight = document.createElement('div');
      highlight.className = '__opencode_highlight';
      highlight.style.cssText = `
        position: fixed;
        left: ${rect.left}px;
        top: ${rect.top}px;
        width: ${rect.width}px;
        height: ${rect.height}px;
        border: 2px solid red;
        background: rgba(255, 0, 0, 0.1);
        pointer-events: none;
        z-index: 999999;
      `;

      const label = document.createElement('span');
      label.textContent = ref;
      label.style.cssText = `
        position: absolute;
        top: -18px;
        left: 0;
        background: red;
        color: white;
        font-size: 10px;
        padding: 1px 4px;
      `;
      highlight.appendChild(label);
      document.body.appendChild(highlight);
    }

    return { highlighting: true, count: Object.keys(refs).length };
  }

  // ============================================================================
  // Utilities
  // ============================================================================

  function sleep(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
  }

})();
