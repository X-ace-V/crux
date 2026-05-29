/**
 * Crux Automation Glow Overlay
 *
 * Shows a glowing border around the viewport when browser automation
 * tools (chrome_*) are actively running. Uses Shadow DOM for CSS isolation.
 * Glow color is dynamic — matches the active AI model provider branding.
 */
(() => {
  'use strict';

  const GLOW_HOST_ID = '__crux_automation_glow_host__';
  const DEFAULT_COLOR = '#B9E0A6';

  let glowHost = null;
  let currentColor = null;

  /** Convert a hex color (#RRGGBB) to an "R, G, B" string for rgba() usage. */
  function hexToRgb(hex) {
    const h = hex.replace('#', '');
    const n = parseInt(h, 16);
    return `${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}`;
  }

  function setImportant(el, prop, value) {
    el.style.setProperty(prop, value, 'important');
  }

  /**
   * Build the <style> content for the glow.
   * @param {string|string[]} color — single hex or array of 4 hex colors (Google)
   */
  function buildStyles(color) {
    const isMulti = Array.isArray(color);
    // For single color providers
    const c = isMulti ? color[0] : color;
    const rgb = hexToRgb(c);

    // Google multi-color: cycle border color through 4 brand colors
    const googleKeyframes = isMulti ? `
      @keyframes crux-google-cycle {
        0%, 100% { border-color: ${color[0]}88; box-shadow: inset 0 0 22px 6px ${color[0]}55, inset 0 0 60px 14px ${color[0]}18; }
        25%      { border-color: ${color[1]}88; box-shadow: inset 0 0 22px 6px ${color[1]}55, inset 0 0 60px 14px ${color[1]}18; }
        50%      { border-color: ${color[2]}88; box-shadow: inset 0 0 22px 6px ${color[2]}55, inset 0 0 60px 14px ${color[2]}18; }
        75%      { border-color: ${color[3]}88; box-shadow: inset 0 0 22px 6px ${color[3]}55, inset 0 0 60px 14px ${color[3]}18; }
      }
    ` : '';

    const overlayAnimation = isMulti
      ? 'animation: crux-google-cycle 4s linear infinite;'
      : `animation: crux-glow-pulse 2.5s ease-in-out infinite;
         border: 2px solid rgba(${rgb}, 0.55);
         box-shadow: inset 0 0 18px 5px rgba(${rgb}, 0.35), inset 0 0 55px 12px rgba(${rgb}, 0.08);`;

    const overlayBorder = isMulti ? `border: 2px solid ${color[0]}88;` : '';

    return `
      *, *::before, *::after { box-sizing: border-box; margin: 0; padding: 0; }

      @keyframes crux-glow-pulse {
        0%, 100% {
          box-shadow: inset 0 0 18px 5px rgba(${rgb}, 0.35), inset 0 0 55px 12px rgba(${rgb}, 0.08);
        }
        50% {
          box-shadow: inset 0 0 28px 10px rgba(${rgb}, 0.55), inset 0 0 75px 22px rgba(${rgb}, 0.14);
        }
      }
      ${googleKeyframes}

      @keyframes crux-badge-enter {
        from { opacity: 0; transform: translateX(-50%) translateY(10px); }
        to   { opacity: 1; transform: translateX(-50%) translateY(0); }
      }

      .crux-glow-overlay {
        position: fixed;
        inset: 0;
        pointer-events: none;
        ${overlayBorder}
        ${overlayAnimation}
      }

      .crux-stop-pill {
        position: fixed;
        bottom: 24px;
        left: 50%;
        transform: translateX(-50%);
        pointer-events: auto;
        display: flex;
        align-items: center;
        justify-content: center;
        padding: 10px 28px;
        background: #1a1a1a;
        border: none;
        border-radius: 50px;
        color: #fff;
        font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
        font-size: 14px;
        line-height: 1;
        font-weight: 600;
        letter-spacing: 0.01em;
        cursor: pointer;
        user-select: none;
        z-index: 1;
        box-shadow: 0 2px 12px rgba(0, 0, 0, 0.4);
        animation: crux-badge-enter 0.25s ease-out;
        transition: background 0.15s ease;
        outline: none;
      }

      .crux-stop-pill:hover {
        background: #2a2a2a;
      }

      .crux-stop-pill:active {
        background: #333;
      }
    `;
  }

  function createGlowOverlay(color) {
    // If already showing with same color, skip
    if (document.getElementById(GLOW_HOST_ID)) {
      if (currentColor === JSON.stringify(color)) return;
      // Color changed — remove old and recreate
      const old = document.getElementById(GLOW_HOST_ID);
      if (old) old.remove();
    }

    currentColor = JSON.stringify(color);

    const host = document.createElement('div');
    host.id = GLOW_HOST_ID;
    setImportant(host, 'position', 'fixed');
    setImportant(host, 'inset', '0');
    setImportant(host, 'z-index', '2147483647');
    setImportant(host, 'pointer-events', 'none');
    setImportant(host, 'contain', 'layout style paint');
    setImportant(host, 'isolation', 'isolate');

    const shadow = host.attachShadow({ mode: 'closed' });

    const style = document.createElement('style');
    style.textContent = buildStyles(color);
    shadow.appendChild(style);

    // Glow overlay
    const overlay = document.createElement('div');
    overlay.className = 'crux-glow-overlay';
    shadow.appendChild(overlay);

    // Stop pill — clean dark button matching reference design
    const stopPill = document.createElement('button');
    stopPill.className = 'crux-stop-pill';
    stopPill.textContent = 'Stop Crux';
    stopPill.addEventListener('click', () => {
      try {
        chrome.runtime.sendMessage({ type: 'CRUX_STOP_AUTOMATION' });
      } catch { /* extension context gone */ }
      removeGlowOverlay();
    });
    shadow.appendChild(stopPill);

    // Mount
    const mount = document.documentElement || document.body;
    mount.appendChild(host);
    glowHost = host;
  }

  function removeGlowOverlay() {
    const el = document.getElementById(GLOW_HOST_ID);
    if (!el) { glowHost = null; return; }

    // Fade out over 400ms, then remove from DOM
    el.style.setProperty('transition', 'opacity 0.4s ease-out', 'important');
    el.style.setProperty('opacity', '0', 'important');
    setTimeout(() => { el.remove(); }, 400);
    glowHost = null;
    currentColor = null;
  }

  // ── Hide overlay during screenshots ──
  // The background.js sends { action: "chrome_screenshot_ping" } to all
  // content scripts before capturing. We hide the overlay so it doesn't
  // appear in the screenshot, then restore it after capture completes.
  let screenshotHideTimer = null;

  function hideForScreenshot() {
    const el = document.getElementById(GLOW_HOST_ID);
    if (!el) return;
    el.style.setProperty('display', 'none', 'important');

    // Restore after capture (generous window for the screenshot to complete)
    clearTimeout(screenshotHideTimer);
    screenshotHideTimer = setTimeout(() => {
      const el2 = document.getElementById(GLOW_HOST_ID);
      if (el2) el2.style.removeProperty('display');
    }, 1500);
  }

  // ── Message listener: toggle glow on/off + screenshot hide ──
  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message && message.type === 'CRUX_AUTOMATION_GLOW') {
      if (message.active) {
        createGlowOverlay(message.color || DEFAULT_COLOR);
      } else {
        removeGlowOverlay();
      }
      sendResponse({ ok: true });
      return false;
    }

    // Hide overlay when screenshot tool is about to capture
    if (message && message.action && message.action.includes('screenshot')) {
      hideForScreenshot();
      // Don't sendResponse — let the actual screenshot helper respond
    }

    return false;
  });

  // ── On page load: ask sidepanel for current glow state ──
  try {
    chrome.runtime.sendMessage({ type: 'CRUX_GET_GLOW_STATE' }, (response) => {
      if (chrome.runtime.lastError) return;
      if (response && response.active) {
        createGlowOverlay(response.color || DEFAULT_COLOR);
      }
    });
  } catch {
    // Extension context may not be available
  }

  // ── Cleanup on unload ──
  window.addEventListener('beforeunload', removeGlowOverlay);
})();
