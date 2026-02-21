// tools.ts
// Browser MCP Tool Definitions and Handlers

import type { Page, ElementHandle } from 'playwright';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { SNAPSHOT_SCRIPT, DEFAULT_SNAPSHOT_OPTIONS, type SnapshotOptions } from './snapshot.js';
import {
  ensureConnected,
  getPage,
  listPages,
  closePage,
  waitForPageLoad,
} from './connection.js';
import { ensureBrowserRunning } from './browser-launcher.js';

// ---------------------------------------------------------------------------
// Track active page for tab switching
// ---------------------------------------------------------------------------
let activePageOverride: Page | null = null;

// ---------------------------------------------------------------------------
// Snapshot Functions
// ---------------------------------------------------------------------------

async function getAISnapshot(page: Page, options: SnapshotOptions = {}): Promise<string> {
  const isInjected = await page.evaluate(() => {
    return !!(globalThis as any).__devBrowser_getAISnapshot;
  });

  if (!isInjected) {
    await page.evaluate((script: string) => {
      eval(script);
    }, SNAPSHOT_SCRIPT);
  }

  const optsToSend = {
    interactiveOnly: options.interactiveOnly ?? true,
    maxElements: options.maxElements ?? 300,
    viewportOnly: options.viewportOnly ?? false,
  };

  const result = await page.evaluate((opts) => {
    return (globalThis as any).__devBrowser_getAISnapshot(opts);
  }, optsToSend);

  const url = page.url();
  const title = await page.title();

  return `# Page: ${title}\n# URL: ${url}\n\n${result}`;
}

async function selectSnapshotRef(page: Page, ref: string): Promise<ElementHandle | null> {
  const elementHandle = await page.evaluateHandle((refId: string) => {
    const w = globalThis as any;
    const refs = w.__devBrowserRefs;
    if (!refs) {
      throw new Error('No snapshot refs found. Call browser_snapshot first.');
    }
    const element = refs[refId];
    if (!element) {
      throw new Error(`Ref "${refId}" not found. Available refs: ${Object.keys(refs).join(', ')}`);
    }
    return element;
  }, ref);

  const element = elementHandle.asElement();
  if (!element) {
    await elementHandle.dispose();
    return null;
  }

  return element;
}

function resetSnapshotManager() {
  // Placeholder - snapshot state is maintained in page context via __devBrowserRefs
}

// ---------------------------------------------------------------------------
// Helper Functions
// ---------------------------------------------------------------------------

function toAIFriendlyError(error: unknown, context: string): Error {
  const message = error instanceof Error ? error.message : String(error);

  if (message.includes('strict mode violation')) {
    return new Error(
      `Selector "${context}" matched multiple elements. Run browser_snapshot() to get updated refs.`
    );
  }

  if (message.includes('intercepts pointer events') || message.includes('element is not visible')) {
    return new Error(
      `Element "${context}" is blocked by another element (modal, overlay, or banner). ` +
        `Try: 1) Look for close/dismiss buttons in the snapshot, 2) Press Escape, 3) Click outside the overlay.`
    );
  }

  if (message.includes('Target closed') || message.includes('Page closed')) {
    return new Error(
      `The page was closed. Use browser_pages(action="list") to see open pages.`
    );
  }

  return new Error(`${message}. Try taking a new browser_snapshot() to see current page state.`);
}

async function getElementCoordinates(
  element: ElementHandle
): Promise<{ centerX: number; centerY: number; x: number; y: number; width: number; height: number } | null> {
  try {
    await element.scrollIntoViewIfNeeded();
    const box = await element.boundingBox();
    if (!box) return null;
    return {
      centerX: Math.round(box.x + box.width / 2),
      centerY: Math.round(box.y + box.height / 2),
      x: Math.round(box.x),
      y: Math.round(box.y),
      width: Math.round(box.width),
      height: Math.round(box.height),
    };
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Visual Highlight (Glow Effect)
// ---------------------------------------------------------------------------

async function injectActiveTabGlow(page: Page): Promise<void> {
  await page.evaluate(() => {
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
    document.documentElement.classList.add('__browser-mcp-active');
  });
}

async function removeActiveTabGlow(page: Page): Promise<void> {
  await page.evaluate(() => {
    document.documentElement.classList.remove('__browser-mcp-active');
    const style = document.getElementById('__browser-mcp-glow');
    if (style) style.remove();
  });
}

// ---------------------------------------------------------------------------
// Tool Input Types
// ---------------------------------------------------------------------------

interface BrowserNavigateInput {
  url: string;
  page_name?: string;
}

interface BrowserSnapshotInput {
  page_name?: string;
  interactive_only?: boolean;
  max_elements?: number;
  full_snapshot?: boolean;
  viewport_only?: boolean;
}

interface BrowserClickInput {
  ref?: string;
  selector?: string;
  x?: number;
  y?: number;
  position?: 'center' | 'center-lower';
  button?: 'left' | 'right' | 'middle';
  click_count?: number;
  page_name?: string;
}

interface BrowserTypeInput {
  ref?: string;
  selector?: string;
  text: string;
  press_enter?: boolean;
  page_name?: string;
}

interface BrowserKeyboardInput {
  action: 'press' | 'type' | 'down' | 'up';
  key?: string;
  text?: string;
  typing_delay?: number;
  page_name?: string;
}

interface BrowserScrollInput {
  direction?: 'up' | 'down' | 'left' | 'right';
  amount?: number;
  ref?: string;
  selector?: string;
  position?: 'top' | 'bottom';
  page_name?: string;
}

interface BrowserScreenshotInput {
  page_name?: string;
  full_page?: boolean;
}

interface BrowserEvaluateInput {
  script: string;
  page_name?: string;
}

interface BrowserPagesInput {
  action: 'list' | 'close';
  page_name?: string;
}

interface BrowserWaitInput {
  condition: 'selector' | 'hidden' | 'navigation' | 'network_idle' | 'timeout' | 'function';
  selector?: string;
  script?: string;
  timeout?: number;
  page_name?: string;
}

interface BrowserHoverInput {
  ref?: string;
  selector?: string;
  x?: number;
  y?: number;
  page_name?: string;
}

interface BrowserSelectInput {
  ref?: string;
  selector?: string;
  value?: string;
  label?: string;
  index?: number;
  page_name?: string;
}

interface BrowserFileUploadInput {
  ref?: string;
  selector?: string;
  files: string[];
  page_name?: string;
}

interface BrowserDragInput {
  source_ref?: string;
  source_selector?: string;
  source_x?: number;
  source_y?: number;
  target_ref?: string;
  target_selector?: string;
  target_x?: number;
  target_y?: number;
  page_name?: string;
}

interface BrowserGetTextInput {
  ref?: string;
  selector?: string;
  page_name?: string;
}

interface BrowserIsVisibleInput {
  ref?: string;
  selector?: string;
  page_name?: string;
}

interface BrowserIsEnabledInput {
  ref?: string;
  selector?: string;
  page_name?: string;
}

interface BrowserIsCheckedInput {
  ref?: string;
  selector?: string;
  page_name?: string;
}

interface BrowserIframeInput {
  action: 'enter' | 'exit';
  ref?: string;
  selector?: string;
  page_name?: string;
}

interface BrowserTabsInput {
  action: 'list' | 'switch' | 'close' | 'wait_for_new';
  index?: number;
  timeout?: number;
  page_name?: string;
}

interface BrowserCanvasTypeInput {
  text: string;
  position?: 'start' | 'current';
  page_name?: string;
}

interface BrowserHighlightInput {
  enabled: boolean;
  page_name?: string;
}

interface SequenceAction {
  action: 'click' | 'type' | 'snapshot' | 'screenshot' | 'wait';
  ref?: string;
  selector?: string;
  x?: number;
  y?: number;
  text?: string;
  press_enter?: boolean;
  full_page?: boolean;
  timeout?: number;
}

interface BrowserSequenceInput {
  actions: SequenceAction[];
  page_name?: string;
}

interface ScriptAction {
  action: 'goto' | 'waitForLoad' | 'waitForSelector' | 'waitForNavigation' | 'findAndFill' | 'findAndClick' | 'fillByRef' | 'clickByRef' | 'snapshot' | 'screenshot' | 'keyboard' | 'evaluate';
  url?: string;
  selector?: string;
  ref?: string;
  text?: string;
  key?: string;
  pressEnter?: boolean;
  timeout?: number;
  fullPage?: boolean;
  code?: string;
  skipIfNotFound?: boolean;
}

interface BrowserScriptInput {
  actions: ScriptAction[];
  page_name?: string;
}

interface BrowserBatchActionsInput {
  urls: string[];
  extractScript: string;
  waitForSelector?: string;
  page_name?: string;
}

// ---------------------------------------------------------------------------
// Tool Definitions (All 25 Tools)
// ---------------------------------------------------------------------------

export const toolDefinitions = [
  {
    name: 'browser_navigate',
    description: 'Navigate to a URL. Returns page snapshot after navigation.',
    inputSchema: {
      type: 'object',
      properties: {
        url: { type: 'string', description: 'The URL to navigate to' },
        page_name: { type: 'string', description: 'Optional page name (default: "main")' },
      },
      required: ['url'],
    },
  },
  {
    name: 'browser_snapshot',
    description: 'Get ARIA accessibility tree with element refs like [ref=e5]. Use refs with browser_click and browser_type.',
    inputSchema: {
      type: 'object',
      properties: {
        page_name: { type: 'string', description: 'Optional page name' },
        interactive_only: { type: 'boolean', description: 'Only show interactive elements (default: true)' },
        max_elements: { type: 'number', description: 'Maximum elements (default: 300)' },
        full_snapshot: { type: 'boolean', description: 'Force complete snapshot instead of diff' },
        viewport_only: { type: 'boolean', description: 'Only include visible elements' },
      },
    },
  },
  {
    name: 'browser_click',
    description: 'Click an element by ref, selector, or coordinates.',
    inputSchema: {
      type: 'object',
      properties: {
        ref: { type: 'string', description: 'Element ref from snapshot (e.g., "e5")' },
        selector: { type: 'string', description: 'CSS selector' },
        x: { type: 'number', description: 'X coordinate' },
        y: { type: 'number', description: 'Y coordinate' },
        position: { type: 'string', enum: ['center', 'center-lower'], description: 'Click viewport position' },
        button: { type: 'string', enum: ['left', 'right', 'middle'], description: 'Mouse button' },
        click_count: { type: 'number', description: 'Number of clicks (2 for double-click)' },
        page_name: { type: 'string' },
      },
    },
  },
  {
    name: 'browser_type',
    description: 'Type text into an input field.',
    inputSchema: {
      type: 'object',
      properties: {
        ref: { type: 'string', description: 'Element ref' },
        selector: { type: 'string', description: 'CSS selector' },
        text: { type: 'string', description: 'Text to type' },
        press_enter: { type: 'boolean', description: 'Press Enter after typing' },
        page_name: { type: 'string' },
      },
      required: ['text'],
    },
  },
  {
    name: 'browser_keyboard',
    description: 'Send keyboard input. Use for shortcuts (Ctrl+C), special keys (Enter, Tab), or typing into canvas apps.',
    inputSchema: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['press', 'type', 'down', 'up'], description: 'Action type' },
        key: { type: 'string', description: 'Key to press: "Enter", "Tab", "Meta+v"' },
        text: { type: 'string', description: 'Text to type (for action="type")' },
        typing_delay: { type: 'number', description: 'Delay between keystrokes (default: 20)' },
        page_name: { type: 'string' },
      },
      required: ['action'],
    },
  },
  {
    name: 'browser_scroll',
    description: 'Scroll the page or scroll an element into view.',
    inputSchema: {
      type: 'object',
      properties: {
        direction: { type: 'string', enum: ['up', 'down', 'left', 'right'] },
        amount: { type: 'number', description: 'Pixels to scroll (default: 500)' },
        ref: { type: 'string', description: 'Element ref to scroll into view' },
        selector: { type: 'string', description: 'CSS selector to scroll into view' },
        position: { type: 'string', enum: ['top', 'bottom'], description: 'Scroll to page extremes' },
        page_name: { type: 'string' },
      },
    },
  },
  {
    name: 'browser_screenshot',
    description: 'Take a screenshot of the page.',
    inputSchema: {
      type: 'object',
      properties: {
        page_name: { type: 'string' },
        full_page: { type: 'boolean', description: 'Capture full scrollable page' },
      },
    },
  },
  {
    name: 'browser_evaluate',
    description: 'Execute custom JavaScript in the page context.',
    inputSchema: {
      type: 'object',
      properties: {
        script: { type: 'string', description: 'JavaScript code to execute' },
        page_name: { type: 'string' },
      },
      required: ['script'],
    },
  },
  {
    name: 'browser_pages',
    description: 'List all open pages or close a specific page.',
    inputSchema: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['list', 'close'] },
        page_name: { type: 'string', description: 'Page to close (for action="close")' },
      },
      required: ['action'],
    },
  },
  {
    name: 'browser_wait',
    description: 'Wait for a condition before proceeding.',
    inputSchema: {
      type: 'object',
      properties: {
        condition: { type: 'string', enum: ['selector', 'hidden', 'navigation', 'network_idle', 'timeout', 'function'] },
        selector: { type: 'string', description: 'CSS selector (for selector/hidden conditions)' },
        script: { type: 'string', description: 'JS expression returning true when ready (for function condition)' },
        timeout: { type: 'number', description: 'Timeout in ms (default: 30000)' },
        page_name: { type: 'string' },
      },
      required: ['condition'],
    },
  },
  {
    name: 'browser_hover',
    description: 'Hover over an element to trigger hover states, dropdowns, or tooltips.',
    inputSchema: {
      type: 'object',
      properties: {
        ref: { type: 'string' },
        selector: { type: 'string' },
        x: { type: 'number' },
        y: { type: 'number' },
        page_name: { type: 'string' },
      },
    },
  },
  {
    name: 'browser_select',
    description: 'Select an option from a <select> dropdown.',
    inputSchema: {
      type: 'object',
      properties: {
        ref: { type: 'string' },
        selector: { type: 'string' },
        value: { type: 'string', description: 'Option value to select' },
        label: { type: 'string', description: 'Option text to select' },
        index: { type: 'number', description: 'Option index (0-based)' },
        page_name: { type: 'string' },
      },
    },
  },
  {
    name: 'browser_file_upload',
    description: 'Upload files to a file input element.',
    inputSchema: {
      type: 'object',
      properties: {
        ref: { type: 'string' },
        selector: { type: 'string' },
        files: { type: 'array', items: { type: 'string' }, description: 'Array of absolute file paths' },
        page_name: { type: 'string' },
      },
      required: ['files'],
    },
  },
  {
    name: 'browser_drag',
    description: 'Drag and drop from source to target location.',
    inputSchema: {
      type: 'object',
      properties: {
        source_ref: { type: 'string' },
        source_selector: { type: 'string' },
        source_x: { type: 'number' },
        source_y: { type: 'number' },
        target_ref: { type: 'string' },
        target_selector: { type: 'string' },
        target_x: { type: 'number' },
        target_y: { type: 'number' },
        page_name: { type: 'string' },
      },
    },
  },
  {
    name: 'browser_get_text',
    description: 'Get text content or input value from an element.',
    inputSchema: {
      type: 'object',
      properties: {
        ref: { type: 'string' },
        selector: { type: 'string' },
        page_name: { type: 'string' },
      },
    },
  },
  {
    name: 'browser_is_visible',
    description: 'Check if an element is visible. Returns true/false.',
    inputSchema: {
      type: 'object',
      properties: {
        ref: { type: 'string' },
        selector: { type: 'string' },
        page_name: { type: 'string' },
      },
    },
  },
  {
    name: 'browser_is_enabled',
    description: 'Check if an element is enabled (not disabled). Returns true/false.',
    inputSchema: {
      type: 'object',
      properties: {
        ref: { type: 'string' },
        selector: { type: 'string' },
        page_name: { type: 'string' },
      },
    },
  },
  {
    name: 'browser_is_checked',
    description: 'Check if a checkbox/radio is checked. Returns true/false.',
    inputSchema: {
      type: 'object',
      properties: {
        ref: { type: 'string' },
        selector: { type: 'string' },
        page_name: { type: 'string' },
      },
    },
  },
  {
    name: 'browser_iframe',
    description: 'Enter or exit an iframe to interact with its content.',
    inputSchema: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['enter', 'exit'] },
        ref: { type: 'string' },
        selector: { type: 'string' },
        page_name: { type: 'string' },
      },
      required: ['action'],
    },
  },
  {
    name: 'browser_tabs',
    description: 'Manage browser tabs/popups. Handle new windows from clicks.',
    inputSchema: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['list', 'switch', 'close', 'wait_for_new'] },
        index: { type: 'number', description: 'Tab index for switch/close' },
        timeout: { type: 'number', description: 'Timeout for wait_for_new (default: 5000)' },
        page_name: { type: 'string' },
      },
      required: ['action'],
    },
  },
  {
    name: 'browser_canvas_type',
    description: 'Type text into canvas apps like Google Docs, Sheets, Figma.',
    inputSchema: {
      type: 'object',
      properties: {
        text: { type: 'string', description: 'Text to type' },
        position: { type: 'string', enum: ['start', 'current'], description: 'Jump to start or type at current position' },
        page_name: { type: 'string' },
      },
      required: ['text'],
    },
  },
  {
    name: 'browser_sequence',
    description: 'Execute actions in sequence using existing refs.',
    inputSchema: {
      type: 'object',
      properties: {
        actions: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              action: { type: 'string', enum: ['click', 'type', 'snapshot', 'screenshot', 'wait'] },
              ref: { type: 'string' },
              selector: { type: 'string' },
              x: { type: 'number' },
              y: { type: 'number' },
              text: { type: 'string' },
              press_enter: { type: 'boolean' },
              full_page: { type: 'boolean' },
              timeout: { type: 'number' },
            },
            required: ['action'],
          },
        },
        page_name: { type: 'string' },
      },
      required: ['actions'],
    },
  },
  {
    name: 'browser_script',
    description: 'Execute complete browser workflows in ONE call. 5-10x faster. Actions find elements at RUNTIME.',
    inputSchema: {
      type: 'object',
      properties: {
        actions: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              action: { type: 'string', enum: ['goto', 'waitForLoad', 'waitForSelector', 'waitForNavigation', 'findAndFill', 'findAndClick', 'fillByRef', 'clickByRef', 'snapshot', 'screenshot', 'keyboard', 'evaluate'] },
              url: { type: 'string' },
              selector: { type: 'string' },
              ref: { type: 'string' },
              text: { type: 'string' },
              key: { type: 'string' },
              pressEnter: { type: 'boolean' },
              timeout: { type: 'number' },
              fullPage: { type: 'boolean' },
              code: { type: 'string' },
              skipIfNotFound: { type: 'boolean' },
            },
            required: ['action'],
          },
        },
        page_name: { type: 'string' },
      },
      required: ['actions'],
    },
  },
  {
    name: 'browser_batch_actions',
    description: 'Extract data from multiple URLs in ONE call. Max 20 URLs.',
    inputSchema: {
      type: 'object',
      properties: {
        urls: { type: 'array', items: { type: 'string' }, maxItems: 20, minItems: 1 },
        extractScript: { type: 'string', description: 'JS code that extracts data. Must return an object.' },
        waitForSelector: { type: 'string', description: 'Wait for this selector before extracting' },
        page_name: { type: 'string' },
      },
      required: ['urls', 'extractScript'],
    },
  },
  {
    name: 'browser_highlight',
    description: 'Toggle visual highlight glow on current tab.',
    inputSchema: {
      type: 'object',
      properties: {
        enabled: { type: 'boolean', description: 'true to show, false to hide' },
        page_name: { type: 'string' },
      },
      required: ['enabled'],
    },
  },
];

// ---------------------------------------------------------------------------
// Tool Handler
// ---------------------------------------------------------------------------

export async function handleToolCall(name: string, args: unknown): Promise<CallToolResult> {
  try {
    await ensureBrowserRunning();

    switch (name) {
      // -----------------------------------------------------------------------
      // browser_navigate
      // -----------------------------------------------------------------------
      case 'browser_navigate': {
        const input = args as BrowserNavigateInput;
        let url = input.url;
        if (!url.match(/^https?:\/\//i)) {
          url = 'https://' + url;
        }
        const page = await getPage(input.page_name);
        await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 });
        await waitForPageLoad(page);
        resetSnapshotManager();
        const snapshot = await getAISnapshot(page, DEFAULT_SNAPSHOT_OPTIONS);
        return { content: [{ type: 'text', text: snapshot }] };
      }

      // -----------------------------------------------------------------------
      // browser_snapshot
      // -----------------------------------------------------------------------
      case 'browser_snapshot': {
        const input = args as BrowserSnapshotInput;
        const page = await getPage(input.page_name);
        const snapshot = await getAISnapshot(page, {
          interactiveOnly: input.interactive_only ?? true,
          maxElements: input.max_elements ?? 300,
          viewportOnly: input.viewport_only,
        });
        return { content: [{ type: 'text', text: snapshot }] };
      }

      // -----------------------------------------------------------------------
      // browser_click
      // -----------------------------------------------------------------------
      case 'browser_click': {
        const input = args as BrowserClickInput;
        const page = await getPage(input.page_name);
        const viewport = page.viewportSize() || { width: 1280, height: 720 };
        const button = input.button || 'left';
        const clickCount = input.click_count || 1;

        try {
          if (input.position) {
            const x = viewport.width / 2;
            const y = input.position === 'center-lower' ? (viewport.height * 2) / 3 : viewport.height / 2;
            await page.mouse.click(x, y, { button, clickCount });
            await waitForPageLoad(page);
            return { content: [{ type: 'text', text: `Clicked at position (${x}, ${y})` }] };
          }

          if (input.x !== undefined && input.y !== undefined) {
            await page.mouse.click(input.x, input.y, { button, clickCount });
            await waitForPageLoad(page);
            return { content: [{ type: 'text', text: `Clicked at (${input.x}, ${input.y})` }] };
          }

          if (input.ref) {
            const element = await selectSnapshotRef(page, input.ref);
            if (!element) throw new Error(`Element with ref "${input.ref}" not found`);
            const coords = await getElementCoordinates(element);
            if (coords) {
              await page.mouse.click(coords.centerX, coords.centerY, { button, clickCount });
            } else {
              await element.click({ button, clickCount });
            }
            await element.dispose();
            await waitForPageLoad(page);
            return { content: [{ type: 'text', text: `Clicked element [ref=${input.ref}]` }] };
          }

          if (input.selector) {
            await page.click(input.selector, { button, clickCount });
            await waitForPageLoad(page);
            return { content: [{ type: 'text', text: `Clicked element: ${input.selector}` }] };
          }

          throw new Error('Must provide ref, selector, position, or x/y coordinates');
        } catch (error) {
          throw toAIFriendlyError(error, input.ref || input.selector || 'click target');
        }
      }

      // -----------------------------------------------------------------------
      // browser_type
      // -----------------------------------------------------------------------
      case 'browser_type': {
        const input = args as BrowserTypeInput;
        const page = await getPage(input.page_name);

        try {
          if (input.ref) {
            const element = await selectSnapshotRef(page, input.ref);
            if (!element) throw new Error(`Element with ref "${input.ref}" not found`);
            await element.click();
            await element.fill(input.text);
            if (input.press_enter) {
              await page.keyboard.press('Enter');
              await waitForPageLoad(page);
            }
            await element.dispose();
            return { content: [{ type: 'text', text: `Typed "${input.text}" into [ref=${input.ref}]` }] };
          }

          if (input.selector) {
            await page.fill(input.selector, input.text);
            if (input.press_enter) {
              await page.keyboard.press('Enter');
              await waitForPageLoad(page);
            }
            return { content: [{ type: 'text', text: `Typed "${input.text}" into ${input.selector}` }] };
          }

          await page.keyboard.type(input.text);
          if (input.press_enter) {
            await page.keyboard.press('Enter');
            await waitForPageLoad(page);
          }
          return { content: [{ type: 'text', text: `Typed "${input.text}" into focused element` }] };
        } catch (error) {
          throw toAIFriendlyError(error, input.ref || input.selector || 'input');
        }
      }

      // -----------------------------------------------------------------------
      // browser_keyboard
      // -----------------------------------------------------------------------
      case 'browser_keyboard': {
        const input = args as BrowserKeyboardInput;
        const page = await getPage(input.page_name);
        const delay = input.typing_delay ?? 20;

        switch (input.action) {
          case 'press':
            if (!input.key) throw new Error('key is required for press action');
            await page.keyboard.press(input.key);
            return { content: [{ type: 'text', text: `Pressed key: ${input.key}` }] };
          case 'type':
            if (!input.text) throw new Error('text is required for type action');
            await page.keyboard.type(input.text, { delay });
            return { content: [{ type: 'text', text: `Typed: "${input.text}"` }] };
          case 'down':
            if (!input.key) throw new Error('key is required for down action');
            await page.keyboard.down(input.key);
            return { content: [{ type: 'text', text: `Key down: ${input.key}` }] };
          case 'up':
            if (!input.key) throw new Error('key is required for up action');
            await page.keyboard.up(input.key);
            return { content: [{ type: 'text', text: `Key up: ${input.key}` }] };
          default:
            throw new Error(`Unknown keyboard action: ${input.action}`);
        }
      }

      // -----------------------------------------------------------------------
      // browser_scroll
      // -----------------------------------------------------------------------
      case 'browser_scroll': {
        const input = args as BrowserScrollInput;
        const page = await getPage(input.page_name);

        if (input.ref) {
          const element = await selectSnapshotRef(page, input.ref);
          if (!element) {
            return { content: [{ type: 'text', text: `Error: Could not find element with ref "${input.ref}"` }], isError: true };
          }
          await element.scrollIntoViewIfNeeded();
          resetSnapshotManager();
          return { content: [{ type: 'text', text: `Scrolled [ref=${input.ref}] into view` }] };
        }

        if (input.selector) {
          const element = await page.$(input.selector);
          if (!element) {
            return { content: [{ type: 'text', text: `Error: Could not find element matching "${input.selector}"` }], isError: true };
          }
          await element.scrollIntoViewIfNeeded();
          resetSnapshotManager();
          return { content: [{ type: 'text', text: `Scrolled "${input.selector}" into view` }] };
        }

        if (input.position) {
          if (input.position === 'top') {
            await page.evaluate(() => window.scrollTo(0, 0));
          } else {
            await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
          }
          resetSnapshotManager();
          return { content: [{ type: 'text', text: `Scrolled to ${input.position} of page` }] };
        }

        if (input.direction) {
          const scrollAmount = input.amount || 500;
          let deltaX = 0, deltaY = 0;
          switch (input.direction) {
            case 'up': deltaY = -scrollAmount; break;
            case 'down': deltaY = scrollAmount; break;
            case 'left': deltaX = -scrollAmount; break;
            case 'right': deltaX = scrollAmount; break;
          }
          const vp = page.viewportSize();
          const centerX = (vp?.width || 1280) / 2;
          const centerY = (vp?.height || 720) / 2;
          await page.mouse.move(centerX, centerY);
          await page.mouse.wheel(deltaX, deltaY);
          resetSnapshotManager();
          return { content: [{ type: 'text', text: `Scrolled ${input.direction} by ${scrollAmount}px` }] };
        }

        return { content: [{ type: 'text', text: 'Error: Provide direction, ref, selector, or position' }], isError: true };
      }

      // -----------------------------------------------------------------------
      // browser_screenshot
      // -----------------------------------------------------------------------
      case 'browser_screenshot': {
        const input = args as BrowserScreenshotInput;
        const page = await getPage(input.page_name);
        const buffer = await page.screenshot({
          fullPage: input.full_page ?? false,
          type: 'jpeg',
          quality: 80,
        });
        return {
          content: [{ type: 'image', data: buffer.toString('base64'), mimeType: 'image/jpeg' }],
        };
      }

      // -----------------------------------------------------------------------
      // browser_evaluate
      // -----------------------------------------------------------------------
      case 'browser_evaluate': {
        const input = args as BrowserEvaluateInput;
        const page = await getPage(input.page_name);
        const result = await page.evaluate((script) => eval(script), input.script);
        const resultStr = result === undefined ? 'undefined' : JSON.stringify(result, null, 2);
        return { content: [{ type: 'text', text: `Result: ${resultStr}` }] };
      }

      // -----------------------------------------------------------------------
      // browser_pages
      // -----------------------------------------------------------------------
      case 'browser_pages': {
        const input = args as BrowserPagesInput;
        if (input.action === 'list') {
          const pages = listPages();
          return { content: [{ type: 'text', text: `Open pages: ${pages.join(', ') || '(none)'}` }] };
        }
        if (input.action === 'close') {
          if (!input.page_name) throw new Error('page_name is required for close action');
          const closed = await closePage(input.page_name);
          return { content: [{ type: 'text', text: closed ? `Closed page: ${input.page_name}` : `Page not found: ${input.page_name}` }] };
        }
        throw new Error(`Unknown action: ${input.action}`);
      }

      // -----------------------------------------------------------------------
      // browser_wait
      // -----------------------------------------------------------------------
      case 'browser_wait': {
        const input = args as BrowserWaitInput;
        const page = await getPage(input.page_name);
        const timeout = input.timeout ?? 30000;

        switch (input.condition) {
          case 'selector':
            if (!input.selector) return { content: [{ type: 'text', text: 'Error: selector is required' }], isError: true };
            await page.waitForSelector(input.selector, { timeout });
            return { content: [{ type: 'text', text: `Element "${input.selector}" appeared` }] };
          case 'hidden':
            if (!input.selector) return { content: [{ type: 'text', text: 'Error: selector is required' }], isError: true };
            await page.waitForSelector(input.selector, { state: 'hidden', timeout });
            return { content: [{ type: 'text', text: `Element "${input.selector}" is now hidden` }] };
          case 'navigation':
            await page.waitForNavigation({ timeout });
            return { content: [{ type: 'text', text: `Navigation completed. Now at: ${page.url()}` }] };
          case 'network_idle':
            await page.waitForLoadState('networkidle', { timeout });
            return { content: [{ type: 'text', text: 'Network is idle' }] };
          case 'timeout':
            const waitMs = input.timeout || 1000;
            await page.waitForTimeout(waitMs);
            return { content: [{ type: 'text', text: `Waited ${waitMs}ms` }] };
          case 'function':
            if (!input.script) return { content: [{ type: 'text', text: 'Error: script is required for function condition' }], isError: true };
            await page.waitForFunction(input.script, { timeout });
            return { content: [{ type: 'text', text: `Custom condition met` }] };
          default:
            return { content: [{ type: 'text', text: `Error: Unknown condition "${input.condition}"` }], isError: true };
        }
      }

      // -----------------------------------------------------------------------
      // browser_hover
      // -----------------------------------------------------------------------
      case 'browser_hover': {
        const input = args as BrowserHoverInput;
        const page = await getPage(input.page_name);

        if (input.x !== undefined && input.y !== undefined) {
          await page.mouse.move(input.x, input.y);
          return { content: [{ type: 'text', text: `Hovered at coordinates (${input.x}, ${input.y})` }] };
        }

        if (input.ref) {
          const element = await selectSnapshotRef(page, input.ref);
          if (!element) return { content: [{ type: 'text', text: `Error: Could not find element with ref "${input.ref}"` }], isError: true };
          const coords = await getElementCoordinates(element);
          if (coords) {
            await page.mouse.move(coords.centerX, coords.centerY);
            return { content: [{ type: 'text', text: `Hovered over [ref=${input.ref}] at (${coords.centerX}, ${coords.centerY})` }] };
          }
          await element.hover();
          return { content: [{ type: 'text', text: `Hovered over [ref=${input.ref}]` }] };
        }

        if (input.selector) {
          await page.hover(input.selector);
          return { content: [{ type: 'text', text: `Hovered over "${input.selector}"` }] };
        }

        return { content: [{ type: 'text', text: 'Error: Provide ref, selector, or x/y coordinates' }], isError: true };
      }

      // -----------------------------------------------------------------------
      // browser_select
      // -----------------------------------------------------------------------
      case 'browser_select': {
        const input = args as BrowserSelectInput;
        const page = await getPage(input.page_name);

        let selectOption: { value?: string; label?: string; index?: number } | undefined;
        if (input.value !== undefined) selectOption = { value: input.value };
        else if (input.label !== undefined) selectOption = { label: input.label };
        else if (input.index !== undefined) selectOption = { index: input.index };

        if (!selectOption) return { content: [{ type: 'text', text: 'Error: Provide value, label, or index' }], isError: true };

        if (input.ref) {
          const element = await selectSnapshotRef(page, input.ref);
          if (!element) return { content: [{ type: 'text', text: `Error: Could not find element with ref "${input.ref}"` }], isError: true };
          await element.selectOption(selectOption);
          return { content: [{ type: 'text', text: `Selected option in [ref=${input.ref}]` }] };
        }

        if (input.selector) {
          await page.selectOption(input.selector, selectOption);
          return { content: [{ type: 'text', text: `Selected option in "${input.selector}"` }] };
        }

        return { content: [{ type: 'text', text: 'Error: Provide ref or selector' }], isError: true };
      }

      // -----------------------------------------------------------------------
      // browser_file_upload
      // -----------------------------------------------------------------------
      case 'browser_file_upload': {
        const input = args as BrowserFileUploadInput;
        const page = await getPage(input.page_name);

        if (!input.files || input.files.length === 0) {
          return { content: [{ type: 'text', text: 'Error: At least one file path is required' }], isError: true };
        }

        let element: ElementHandle | null = null;
        if (input.ref) {
          element = await selectSnapshotRef(page, input.ref);
        } else if (input.selector) {
          element = await page.$(input.selector);
        }

        if (!element) {
          return { content: [{ type: 'text', text: 'Error: Could not find file input element' }], isError: true };
        }

        await element.setInputFiles(input.files);
        const target = input.ref ? `[ref=${input.ref}]` : `"${input.selector}"`;
        return { content: [{ type: 'text', text: `Uploaded ${input.files.length} file(s) to ${target}` }] };
      }

      // -----------------------------------------------------------------------
      // browser_drag
      // -----------------------------------------------------------------------
      case 'browser_drag': {
        const input = args as BrowserDragInput;
        const page = await getPage(input.page_name);

        let sourcePos: { x: number; y: number } | null = null;
        let targetPos: { x: number; y: number } | null = null;

        if (input.source_x !== undefined && input.source_y !== undefined) {
          sourcePos = { x: input.source_x, y: input.source_y };
        } else if (input.source_ref) {
          const element = await selectSnapshotRef(page, input.source_ref);
          if (!element) return { content: [{ type: 'text', text: `Error: Could not find source with ref "${input.source_ref}"` }], isError: true };
          const box = await element.boundingBox();
          if (!box) return { content: [{ type: 'text', text: `Error: Source element has no bounding box` }], isError: true };
          sourcePos = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
        } else if (input.source_selector) {
          const element = await page.$(input.source_selector);
          if (!element) return { content: [{ type: 'text', text: `Error: Could not find source "${input.source_selector}"` }], isError: true };
          const box = await element.boundingBox();
          if (!box) return { content: [{ type: 'text', text: `Error: Source element has no bounding box` }], isError: true };
          sourcePos = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
        }

        if (input.target_x !== undefined && input.target_y !== undefined) {
          targetPos = { x: input.target_x, y: input.target_y };
        } else if (input.target_ref) {
          const element = await selectSnapshotRef(page, input.target_ref);
          if (!element) return { content: [{ type: 'text', text: `Error: Could not find target with ref "${input.target_ref}"` }], isError: true };
          const box = await element.boundingBox();
          if (!box) return { content: [{ type: 'text', text: `Error: Target element has no bounding box` }], isError: true };
          targetPos = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
        } else if (input.target_selector) {
          const element = await page.$(input.target_selector);
          if (!element) return { content: [{ type: 'text', text: `Error: Could not find target "${input.target_selector}"` }], isError: true };
          const box = await element.boundingBox();
          if (!box) return { content: [{ type: 'text', text: `Error: Target element has no bounding box` }], isError: true };
          targetPos = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
        }

        if (!sourcePos) return { content: [{ type: 'text', text: 'Error: Provide source_ref, source_selector, or source_x/y' }], isError: true };
        if (!targetPos) return { content: [{ type: 'text', text: 'Error: Provide target_ref, target_selector, or target_x/y' }], isError: true };

        await page.mouse.move(sourcePos.x, sourcePos.y);
        await page.mouse.down();
        await page.mouse.move(targetPos.x, targetPos.y, { steps: 10 });
        await page.mouse.up();

        return { content: [{ type: 'text', text: `Dragged from (${sourcePos.x}, ${sourcePos.y}) to (${targetPos.x}, ${targetPos.y})` }] };
      }

      // -----------------------------------------------------------------------
      // browser_get_text
      // -----------------------------------------------------------------------
      case 'browser_get_text': {
        const input = args as BrowserGetTextInput;
        const page = await getPage(input.page_name);

        let element: ElementHandle | null = null;
        let target: string = '';

        if (input.ref) {
          element = await selectSnapshotRef(page, input.ref);
          target = `[ref=${input.ref}]`;
        } else if (input.selector) {
          element = await page.$(input.selector);
          target = `"${input.selector}"`;
        }

        if (!element) return { content: [{ type: 'text', text: `Error: Could not find element` }], isError: true };

        const value = await element.evaluate((el) => {
          if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) return { type: 'value', text: el.value };
          if (el instanceof HTMLSelectElement) return { type: 'value', text: el.options[el.selectedIndex]?.text || '' };
          return { type: 'text', text: el.textContent || '' };
        });

        return { content: [{ type: 'text', text: `${target} ${value.type}: "${value.text}"` }] };
      }

      // -----------------------------------------------------------------------
      // browser_is_visible
      // -----------------------------------------------------------------------
      case 'browser_is_visible': {
        const input = args as BrowserIsVisibleInput;
        const page = await getPage(input.page_name);

        try {
          if (input.ref) {
            const element = await selectSnapshotRef(page, input.ref);
            if (!element) return { content: [{ type: 'text', text: `false (element [ref=${input.ref}] not found)` }] };
            const isVisible = await element.isVisible();
            return { content: [{ type: 'text', text: `${isVisible}` }] };
          } else if (input.selector) {
            const element = await page.$(input.selector);
            if (!element) return { content: [{ type: 'text', text: `false (element "${input.selector}" not found)` }] };
            const isVisible = await element.isVisible();
            return { content: [{ type: 'text', text: `${isVisible}` }] };
          }
          return { content: [{ type: 'text', text: 'Error: Provide ref or selector' }], isError: true };
        } catch (err) {
          return { content: [{ type: 'text', text: toAIFriendlyError(err, input.ref || input.selector || 'element').message }], isError: true };
        }
      }

      // -----------------------------------------------------------------------
      // browser_is_enabled
      // -----------------------------------------------------------------------
      case 'browser_is_enabled': {
        const input = args as BrowserIsEnabledInput;
        const page = await getPage(input.page_name);

        try {
          if (input.ref) {
            const element = await selectSnapshotRef(page, input.ref);
            if (!element) return { content: [{ type: 'text', text: `false (element [ref=${input.ref}] not found)` }] };
            const isEnabled = await element.isEnabled();
            return { content: [{ type: 'text', text: `${isEnabled}` }] };
          } else if (input.selector) {
            const element = await page.$(input.selector);
            if (!element) return { content: [{ type: 'text', text: `false (element "${input.selector}" not found)` }] };
            const isEnabled = await element.isEnabled();
            return { content: [{ type: 'text', text: `${isEnabled}` }] };
          }
          return { content: [{ type: 'text', text: 'Error: Provide ref or selector' }], isError: true };
        } catch (err) {
          return { content: [{ type: 'text', text: toAIFriendlyError(err, input.ref || input.selector || 'element').message }], isError: true };
        }
      }

      // -----------------------------------------------------------------------
      // browser_is_checked
      // -----------------------------------------------------------------------
      case 'browser_is_checked': {
        const input = args as BrowserIsCheckedInput;
        const page = await getPage(input.page_name);

        try {
          if (input.ref) {
            const element = await selectSnapshotRef(page, input.ref);
            if (!element) return { content: [{ type: 'text', text: `false (element [ref=${input.ref}] not found)` }] };
            const isChecked = await element.isChecked();
            return { content: [{ type: 'text', text: `${isChecked}` }] };
          } else if (input.selector) {
            const element = await page.$(input.selector);
            if (!element) return { content: [{ type: 'text', text: `false (element "${input.selector}" not found)` }] };
            const isChecked = await element.isChecked();
            return { content: [{ type: 'text', text: `${isChecked}` }] };
          }
          return { content: [{ type: 'text', text: 'Error: Provide ref or selector' }], isError: true };
        } catch (err) {
          return { content: [{ type: 'text', text: toAIFriendlyError(err, input.ref || input.selector || 'element').message }], isError: true };
        }
      }

      // -----------------------------------------------------------------------
      // browser_iframe
      // -----------------------------------------------------------------------
      case 'browser_iframe': {
        const input = args as BrowserIframeInput;
        const page = await getPage(input.page_name);

        if (input.action === 'enter') {
          let frameElement: ElementHandle | null = null;
          if (input.ref) {
            frameElement = await selectSnapshotRef(page, input.ref);
          } else if (input.selector) {
            frameElement = await page.$(input.selector);
          }

          if (!frameElement) return { content: [{ type: 'text', text: 'Error: Could not find iframe' }], isError: true };

          const frame = await frameElement.contentFrame();
          if (!frame) return { content: [{ type: 'text', text: 'Error: Element is not an iframe' }], isError: true };

          const frameUrl = frame.url();
          return { content: [{ type: 'text', text: `Entered iframe. Frame URL: ${frameUrl}` }] };
        } else if (input.action === 'exit') {
          return { content: [{ type: 'text', text: 'Exited iframe. Now working with main page.' }] };
        }

        return { content: [{ type: 'text', text: `Error: Unknown iframe action "${input.action}"` }], isError: true };
      }

      // -----------------------------------------------------------------------
      // browser_tabs
      // -----------------------------------------------------------------------
      case 'browser_tabs': {
        const input = args as BrowserTabsInput;
        const b = await ensureConnected();

        if (input.action === 'list') {
          const allPages = b.contexts().flatMap((ctx) => ctx.pages());
          const pageList = allPages.map((p, i) => `${i}: ${p.url()}`).join('\n');
          let output = `Open tabs (${allPages.length}):\n${pageList}`;
          if (allPages.length > 1) {
            output += `\n\nMultiple tabs detected! Use browser_tabs(action="switch", index=N) to switch.`;
          }
          return { content: [{ type: 'text', text: output }] };
        }

        if (input.action === 'switch') {
          if (input.index === undefined) return { content: [{ type: 'text', text: 'Error: index is required for switch' }], isError: true };
          const allPages = b.contexts().flatMap((ctx) => ctx.pages());
          if (input.index < 0 || input.index >= allPages.length) {
            return { content: [{ type: 'text', text: `Error: Invalid tab index ${input.index}` }], isError: true };
          }
          const targetPage = allPages[input.index]!;
          await targetPage.bringToFront();
          activePageOverride = targetPage;
          await injectActiveTabGlow(targetPage);
          return { content: [{ type: 'text', text: `Switched to tab ${input.index}: ${targetPage.url()}` }] };
        }

        if (input.action === 'close') {
          if (input.index === undefined) return { content: [{ type: 'text', text: 'Error: index is required for close' }], isError: true };
          const allPages = b.contexts().flatMap((ctx) => ctx.pages());
          if (input.index < 0 || input.index >= allPages.length) {
            return { content: [{ type: 'text', text: `Error: Invalid tab index ${input.index}` }], isError: true };
          }
          const targetPage = allPages[input.index]!;
          const closedUrl = targetPage.url();
          if (activePageOverride === targetPage) activePageOverride = null;
          await targetPage.close();
          return { content: [{ type: 'text', text: `Closed tab ${input.index}: ${closedUrl}` }] };
        }

        if (input.action === 'wait_for_new') {
          const waitTimeout = input.timeout || 5000;
          const context = b.contexts()[0];
          if (!context) return { content: [{ type: 'text', text: 'Error: No browser context' }], isError: true };

          try {
            const newPage = await context.waitForEvent('page', { timeout: waitTimeout });
            await newPage.waitForLoadState('domcontentloaded');
            const allPages = context.pages();
            const newIndex = allPages.indexOf(newPage);
            activePageOverride = newPage;
            await injectActiveTabGlow(newPage);
            return { content: [{ type: 'text', text: `New tab opened at index ${newIndex}: ${newPage.url()}` }] };
          } catch {
            return { content: [{ type: 'text', text: `No new tab opened within ${waitTimeout}ms` }], isError: true };
          }
        }

        return { content: [{ type: 'text', text: `Error: Unknown tabs action "${input.action}"` }], isError: true };
      }

      // -----------------------------------------------------------------------
      // browser_canvas_type
      // -----------------------------------------------------------------------
      case 'browser_canvas_type': {
        const input = args as BrowserCanvasTypeInput;
        const page = await getPage(input.page_name);
        const jumpToStart = input.position !== 'current';

        const viewport = page.viewportSize();
        const clickX = (viewport?.width || 1280) / 2;
        const clickY = ((viewport?.height || 720) * 2) / 3;
        await page.mouse.click(clickX, clickY);
        await page.waitForTimeout(100);

        if (jumpToStart) {
          const isMac = process.platform === 'darwin';
          const modifier = isMac ? 'Meta' : 'Control';
          await page.keyboard.press(`${modifier}+Home`);
          await page.waitForTimeout(50);
        }

        await page.keyboard.type(input.text);
        const positionDesc = jumpToStart ? 'at document start' : 'at current position';
        return { content: [{ type: 'text', text: `Typed "${input.text.length > 50 ? input.text.slice(0, 50) + '...' : input.text}" ${positionDesc}` }] };
      }

      // -----------------------------------------------------------------------
      // browser_sequence
      // -----------------------------------------------------------------------
      case 'browser_sequence': {
        const input = args as BrowserSequenceInput;
        const page = await getPage(input.page_name);
        const results: string[] = [];

        for (let i = 0; i < input.actions.length; i++) {
          const step = input.actions[i];
          const stepNum = i + 1;

          try {
            switch (step.action) {
              case 'click': {
                if (step.x !== undefined && step.y !== undefined) {
                  await page.mouse.click(step.x, step.y);
                  results.push(`${stepNum}. Clicked at (${step.x}, ${step.y})`);
                } else if (step.ref) {
                  const element = await selectSnapshotRef(page, step.ref);
                  if (!element) throw new Error(`Ref "${step.ref}" not found`);
                  await element.click();
                  results.push(`${stepNum}. Clicked [ref=${step.ref}]`);
                } else if (step.selector) {
                  await page.click(step.selector);
                  results.push(`${stepNum}. Clicked "${step.selector}"`);
                }
                await waitForPageLoad(page);
                break;
              }
              case 'type': {
                let element: ElementHandle | null = null;
                if (step.ref) {
                  element = await selectSnapshotRef(page, step.ref);
                } else if (step.selector) {
                  element = await page.$(step.selector);
                }
                if (!element) throw new Error('Element not found for type');
                await element.click();
                await element.fill(step.text || '');
                if (step.press_enter) {
                  await element.press('Enter');
                  await waitForPageLoad(page);
                }
                const target = step.ref ? `[ref=${step.ref}]` : `"${step.selector}"`;
                results.push(`${stepNum}. Typed "${step.text}" into ${target}`);
                break;
              }
              case 'snapshot': {
                await getAISnapshot(page, DEFAULT_SNAPSHOT_OPTIONS);
                results.push(`${stepNum}. Snapshot taken`);
                break;
              }
              case 'screenshot': {
                results.push(`${stepNum}. Screenshot taken`);
                break;
              }
              case 'wait': {
                const timeout = step.timeout || 1000;
                await new Promise((r) => setTimeout(r, timeout));
                results.push(`${stepNum}. Waited ${timeout}ms`);
                break;
              }
              default:
                results.push(`${stepNum}. Unknown action: ${step.action}`);
            }
          } catch (err) {
            const errMsg = err instanceof Error ? err.message : String(err);
            results.push(`${stepNum}. FAILED: ${errMsg}`);
            return { content: [{ type: 'text', text: `Sequence stopped at step ${stepNum}:\n${results.join('\n')}` }], isError: true };
          }
        }

        return { content: [{ type: 'text', text: `Sequence completed (${input.actions.length} actions):\n${results.join('\n')}` }] };
      }

      // -----------------------------------------------------------------------
      // browser_script
      // -----------------------------------------------------------------------
      case 'browser_script': {
        const input = args as BrowserScriptInput;
        const page = await getPage(input.page_name);
        const results: string[] = [];
        let snapshotResult = '';
        let screenshotData: { type: 'image'; mimeType: string; data: string } | null = null;

        for (let i = 0; i < input.actions.length; i++) {
          const step = input.actions[i];
          const stepNum = i + 1;

          try {
            switch (step.action) {
              case 'goto': {
                if (!step.url) throw new Error('goto requires url');
                let fullUrl = step.url;
                if (!fullUrl.startsWith('http://') && !fullUrl.startsWith('https://')) {
                  fullUrl = 'https://' + fullUrl;
                }
                await page.goto(fullUrl, { waitUntil: 'domcontentloaded', timeout: step.timeout || 30000 });
                results.push(`${stepNum}. Navigated to ${fullUrl}`);
                break;
              }
              case 'waitForLoad': {
                await waitForPageLoad(page, step.timeout || 10000);
                results.push(`${stepNum}. Page loaded`);
                break;
              }
              case 'waitForSelector': {
                if (!step.selector) throw new Error('waitForSelector requires selector');
                await page.waitForSelector(step.selector, { timeout: step.timeout || 10000 });
                results.push(`${stepNum}. Found "${step.selector}"`);
                break;
              }
              case 'waitForNavigation': {
                await page.waitForNavigation({ timeout: step.timeout || 10000 }).catch(() => {});
                results.push(`${stepNum}. Navigation completed`);
                break;
              }
              case 'findAndFill': {
                if (!step.selector) throw new Error('findAndFill requires selector');
                const element = await page.$(step.selector);
                if (element) {
                  await element.click();
                  await element.fill(step.text || '');
                  if (step.pressEnter) {
                    await element.press('Enter');
                    await waitForPageLoad(page);
                  }
                  results.push(`${stepNum}. Filled "${step.selector}" with "${step.text || ''}"`);
                } else if (step.skipIfNotFound) {
                  results.push(`${stepNum}. Skipped (not found): "${step.selector}"`);
                } else {
                  throw new Error(`Element not found: "${step.selector}"`);
                }
                break;
              }
              case 'findAndClick': {
                if (!step.selector) throw new Error('findAndClick requires selector');
                const element = await page.$(step.selector);
                if (element) {
                  await element.click();
                  await waitForPageLoad(page);
                  results.push(`${stepNum}. Clicked "${step.selector}"`);
                } else if (step.skipIfNotFound) {
                  results.push(`${stepNum}. Skipped (not found): "${step.selector}"`);
                } else {
                  throw new Error(`Element not found: "${step.selector}"`);
                }
                break;
              }
              case 'fillByRef': {
                if (!step.ref) throw new Error('fillByRef requires ref');
                const element = await selectSnapshotRef(page, step.ref);
                if (element) {
                  await element.click();
                  await element.fill(step.text || '');
                  if (step.pressEnter) {
                    await element.press('Enter');
                    await waitForPageLoad(page);
                  }
                  results.push(`${stepNum}. Filled [ref=${step.ref}] with "${step.text || ''}"`);
                } else if (step.skipIfNotFound) {
                  results.push(`${stepNum}. Skipped (ref not found): "${step.ref}"`);
                } else {
                  throw new Error(`Ref not found: "${step.ref}"`);
                }
                break;
              }
              case 'clickByRef': {
                if (!step.ref) throw new Error('clickByRef requires ref');
                const element = await selectSnapshotRef(page, step.ref);
                if (element) {
                  await element.click();
                  await waitForPageLoad(page);
                  results.push(`${stepNum}. Clicked [ref=${step.ref}]`);
                } else if (step.skipIfNotFound) {
                  results.push(`${stepNum}. Skipped (ref not found): "${step.ref}"`);
                } else {
                  throw new Error(`Ref not found: "${step.ref}"`);
                }
                break;
              }
              case 'snapshot': {
                snapshotResult = await getAISnapshot(page, DEFAULT_SNAPSHOT_OPTIONS);
                results.push(`${stepNum}. Snapshot taken`);
                break;
              }
              case 'screenshot': {
                const buffer = await page.screenshot({ fullPage: step.fullPage ?? false, type: 'jpeg', quality: 80 });
                screenshotData = { type: 'image', mimeType: 'image/jpeg', data: buffer.toString('base64') };
                results.push(`${stepNum}. Screenshot taken`);
                break;
              }
              case 'keyboard': {
                if (step.key) {
                  await page.keyboard.press(step.key);
                  results.push(`${stepNum}. Pressed key: ${step.key}`);
                } else if (step.text) {
                  await page.keyboard.type(step.text);
                  results.push(`${stepNum}. Typed: "${step.text}"`);
                }
                break;
              }
              case 'evaluate': {
                if (!step.code) throw new Error('evaluate requires code');
                const evalResult = await page.evaluate((code: string) => eval(code), step.code);
                results.push(`${stepNum}. Evaluated: ${JSON.stringify(evalResult)}`);
                break;
              }
              default:
                results.push(`${stepNum}. Unknown action: ${(step as any).action}`);
            }
          } catch (err) {
            const errMsg = err instanceof Error ? err.message : String(err);
            results.push(`${stepNum}. FAILED: ${errMsg}`);

            try {
              snapshotResult = await getAISnapshot(page, DEFAULT_SNAPSHOT_OPTIONS);
              results.push(`→ Captured page state at failure`);
            } catch { /* empty */ }

            const content: CallToolResult['content'] = [{ type: 'text', text: `Script stopped at step ${stepNum}:\n${results.join('\n')}` }];
            if (snapshotResult) content.push({ type: 'text', text: `\nPage state:\n${snapshotResult}` });
            if (screenshotData) content.push(screenshotData);
            return { content, isError: true };
          }
        }

        // Auto-capture final page state
        const lastAction = input.actions[input.actions.length - 1];
        if (lastAction?.action !== 'snapshot') {
          try {
            await waitForPageLoad(page, 2000);
            snapshotResult = await getAISnapshot(page, DEFAULT_SNAPSHOT_OPTIONS);
            results.push(`→ Auto-captured final page state`);
          } catch { /* empty */ }
        }

        const content: CallToolResult['content'] = [{ type: 'text', text: `Script completed (${input.actions.length} actions):\n${results.join('\n')}` }];
        if (snapshotResult) content.push({ type: 'text', text: `\nPage state:\n${snapshotResult}` });
        if (screenshotData) content.push(screenshotData);
        return { content };
      }

      // -----------------------------------------------------------------------
      // browser_batch_actions
      // -----------------------------------------------------------------------
      case 'browser_batch_actions': {
        const input = args as BrowserBatchActionsInput;

        if (!input.urls || input.urls.length === 0) {
          return { content: [{ type: 'text', text: 'Error: urls array is required' }], isError: true };
        }
        if (input.urls.length > 20) {
          return { content: [{ type: 'text', text: 'Error: Maximum 20 URLs per batch' }], isError: true };
        }
        if (!input.extractScript) {
          return { content: [{ type: 'text', text: 'Error: extractScript is required' }], isError: true };
        }

        const BATCH_TIMEOUT_MS = 120_000;
        const MAX_RESULT_SIZE_BYTES = 1_048_576;

        const page = await getPage(input.page_name);
        const batchResults: Array<{ url: string; status: 'success' | 'failed'; data?: Record<string, unknown>; error?: string }> = [];
        const batchStart = Date.now();

        for (const url of input.urls) {
          if (Date.now() - batchStart > BATCH_TIMEOUT_MS) {
            batchResults.push({ url, status: 'failed', error: 'Batch timeout exceeded' });
            continue;
          }

          let fullUrl = url;
          if (!fullUrl.startsWith('http://') && !fullUrl.startsWith('https://')) {
            fullUrl = 'https://' + fullUrl;
          }

          const remainingTime = BATCH_TIMEOUT_MS - (Date.now() - batchStart);
          const effectiveTimeout = Math.min(30000, remainingTime);

          try {
            await page.goto(fullUrl, { waitUntil: 'domcontentloaded', timeout: effectiveTimeout });

            if (input.waitForSelector) {
              await page.waitForSelector(input.waitForSelector, { timeout: Math.min(10000, remainingTime) }).catch(() => {});
            }

            const data = await page.evaluate((script: string) => {
              const fn = new Function(script);
              return fn();
            }, input.extractScript);

            const serialized = JSON.stringify(data);
            if (serialized.length > MAX_RESULT_SIZE_BYTES) {
              batchResults.push({ url: fullUrl, status: 'failed', error: `Result too large: ${serialized.length} bytes` });
              continue;
            }

            batchResults.push({ url: fullUrl, status: 'success', data });
          } catch (err) {
            const errMsg = err instanceof Error ? err.message : String(err);
            batchResults.push({ url: fullUrl, status: 'failed', error: errMsg });
          }
        }

        resetSnapshotManager();

        const succeeded = batchResults.filter((r) => r.status === 'success').length;
        const failed = batchResults.filter((r) => r.status === 'failed').length;

        const output = {
          results: batchResults,
          summary: { total: input.urls.length, succeeded, failed },
        };

        return { content: [{ type: 'text', text: JSON.stringify(output, null, 2) }] };
      }

      // -----------------------------------------------------------------------
      // browser_highlight
      // -----------------------------------------------------------------------
      case 'browser_highlight': {
        const input = args as BrowserHighlightInput;
        const page = await getPage(input.page_name);

        if (input.enabled) {
          await injectActiveTabGlow(page);
          return { content: [{ type: 'text', text: 'Highlight enabled - tab shows color-cycling glow' }] };
        } else {
          await removeActiveTabGlow(page);
          return { content: [{ type: 'text', text: 'Highlight disabled - glow removed' }] };
        }
      }

      default:
        return { content: [{ type: 'text', text: `Error: Unknown tool: ${name}` }], isError: true };
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`[browser-mcp] Error in ${name}:`, message);
    return { content: [{ type: 'text', text: `Error: ${message}` }], isError: true };
  }
}
