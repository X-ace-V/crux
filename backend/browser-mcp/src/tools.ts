// tools.ts
// Browser MCP Tool Definitions and Handlers
// Using WebSocket connection to Chrome Extension instead of Playwright

import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import {
  ensureConnected,
  waitForPageLoad,
  waitForPageStable,
} from './connection.js';
import {
  sendNavigate,
  sendSnapshot,
  sendClick,
  sendType,
  sendKeyboard,
  sendScroll,
  sendScreenshot,
  sendEvaluate,
  sendWait,
  sendHover,
  sendSelect,
  sendGetText,
  sendIsVisible,
  sendIsEnabled,
  sendIsChecked,
  sendDrag,
  sendIframe,
  sendTabs,
  sendPages,
  sendCanvasType,
  sendHighlight,
  sendSequence,
  sendScript,
} from './websocket.js';

// ---------------------------------------------------------------------------
// Helper Functions
// ---------------------------------------------------------------------------

function toAIFriendlyError(error: unknown, context: string): Error {
  const message = error instanceof Error ? error.message : String(error);

  if (message.includes('not connected')) {
    return new Error(
      'Browser extension not connected. Please install the OpenCode Browser Control extension and ensure it shows "Connected" in the popup.'
    );
  }

  if (message.includes('not found') || message.includes('No snapshot refs')) {
    return new Error(
      `Element "${context}" not found. Run browser_snapshot() to get updated refs.`
    );
  }

  if (message.includes('timed out')) {
    return new Error(
      `Action "${context}" timed out. The page may be slow or unresponsive. Try taking a new browser_snapshot() to see current page state.`
    );
  }

  return new Error(`${message}. Try taking a new browser_snapshot() to see current page state.`);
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
// Tool Definitions (All 25 Tools) - UNCHANGED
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
// Tool Handler - Using WebSocket Commands
// ---------------------------------------------------------------------------

export async function handleToolCall(name: string, args: unknown): Promise<CallToolResult> {
  try {
    // Ensure extension is connected for all browser tools
    await ensureConnected();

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

        // Navigate via extension
        await sendNavigate(url);

        // Wait for page to stabilize
        await waitForPageStable(10000);

        // Get snapshot
        const result = await sendSnapshot({
          interactive_only: true,
          max_elements: 300,
        });

        return { content: [{ type: 'text', text: result.snapshot }] };
      }

      // -----------------------------------------------------------------------
      // browser_snapshot
      // -----------------------------------------------------------------------
      case 'browser_snapshot': {
        const input = args as BrowserSnapshotInput;
        const result = await sendSnapshot({
          interactive_only: input.interactive_only ?? true,
          max_elements: input.max_elements ?? 300,
          viewport_only: input.viewport_only,
        });
        return { content: [{ type: 'text', text: result.snapshot }] };
      }

      // -----------------------------------------------------------------------
      // browser_click
      // -----------------------------------------------------------------------
      case 'browser_click': {
        const input = args as BrowserClickInput;

        try {
          const result = await sendClick({
            ref: input.ref,
            selector: input.selector,
            x: input.x,
            y: input.y,
            position: input.position,
            button: input.button,
            click_count: input.click_count,
          });

          await waitForPageLoad();
          return { content: [{ type: 'text', text: `Clicked ${result.target || 'element'}` }] };
        } catch (error) {
          throw toAIFriendlyError(error, input.ref || input.selector || 'click target');
        }
      }

      // -----------------------------------------------------------------------
      // browser_type
      // -----------------------------------------------------------------------
      case 'browser_type': {
        const input = args as BrowserTypeInput;

        try {
          const result = await sendType({
            ref: input.ref,
            selector: input.selector,
            text: input.text,
            press_enter: input.press_enter,
          });

          if (input.press_enter) {
            await waitForPageLoad();
          }

          return { content: [{ type: 'text', text: `Typed "${input.text}" into ${result.target || 'element'}` }] };
        } catch (error) {
          throw toAIFriendlyError(error, input.ref || input.selector || 'input');
        }
      }

      // -----------------------------------------------------------------------
      // browser_keyboard
      // -----------------------------------------------------------------------
      case 'browser_keyboard': {
        const input = args as BrowserKeyboardInput;

        const result = await sendKeyboard({
          action: input.action,
          key: input.key,
          text: input.text,
          typing_delay: input.typing_delay,
        });

        if (input.action === 'press' && input.key) {
          return { content: [{ type: 'text', text: `Pressed key: ${input.key}` }] };
        } else if (input.action === 'type' && input.text) {
          return { content: [{ type: 'text', text: `Typed: "${input.text}"` }] };
        } else {
          return { content: [{ type: 'text', text: `Keyboard action: ${input.action}` }] };
        }
      }

      // -----------------------------------------------------------------------
      // browser_scroll
      // -----------------------------------------------------------------------
      case 'browser_scroll': {
        const input = args as BrowserScrollInput;

        const result = await sendScroll({
          direction: input.direction,
          amount: input.amount,
          ref: input.ref,
          selector: input.selector,
          position: input.position,
        });

        if (input.ref || input.selector) {
          const target = input.ref ? `[ref=${input.ref}]` : `"${input.selector}"`;
          return { content: [{ type: 'text', text: `Scrolled ${target} into view` }] };
        } else if (input.position) {
          return { content: [{ type: 'text', text: `Scrolled to ${input.position} of page` }] };
        } else if (input.direction) {
          return { content: [{ type: 'text', text: `Scrolled ${input.direction} by ${input.amount || 500}px` }] };
        }

        return { content: [{ type: 'text', text: 'Scrolled' }] };
      }

      // -----------------------------------------------------------------------
      // browser_screenshot
      // -----------------------------------------------------------------------
      case 'browser_screenshot': {
        const result = await sendScreenshot();
        return {
          content: [{ type: 'image', data: result.screenshot, mimeType: result.mimeType }],
        };
      }

      // -----------------------------------------------------------------------
      // browser_evaluate
      // -----------------------------------------------------------------------
      case 'browser_evaluate': {
        const input = args as BrowserEvaluateInput;
        const result = await sendEvaluate(input.script);
        return { content: [{ type: 'text', text: `Result: ${result.result}` }] };
      }

      // -----------------------------------------------------------------------
      // browser_pages
      // -----------------------------------------------------------------------
      case 'browser_pages': {
        const input = args as BrowserPagesInput;

        if (input.action === 'list') {
          const result = await sendPages({ pageAction: 'list' });
          return { content: [{ type: 'text', text: `Open pages: ${result.pages?.join(', ') || '(none)'}` }] };
        }

        if (input.action === 'close') {
          if (!input.page_name) {
            return { content: [{ type: 'text', text: 'Error: page_name is required for close action' }], isError: true };
          }
          const result = await sendPages({ pageAction: 'close', pageName: input.page_name });
          return { content: [{ type: 'text', text: result.closed ? `Closed page: ${input.page_name}` : `Page not found: ${input.page_name}` }] };
        }

        return { content: [{ type: 'text', text: `Unknown action: ${input.action}` }], isError: true };
      }

      // -----------------------------------------------------------------------
      // browser_wait
      // -----------------------------------------------------------------------
      case 'browser_wait': {
        const input = args as BrowserWaitInput;

        const result = await sendWait({
          condition: input.condition,
          selector: input.selector,
          script: input.script,
          timeout: input.timeout,
        });

        switch (input.condition) {
          case 'selector':
            return { content: [{ type: 'text', text: `Element "${input.selector}" appeared` }] };
          case 'hidden':
            return { content: [{ type: 'text', text: `Element "${input.selector}" is now hidden` }] };
          case 'navigation':
            return { content: [{ type: 'text', text: `Navigation completed. Now at: ${result.url || 'unknown'}` }] };
          case 'network_idle':
            return { content: [{ type: 'text', text: 'Network is idle' }] };
          case 'timeout':
            return { content: [{ type: 'text', text: `Waited ${input.timeout || 1000}ms` }] };
          case 'function':
            return { content: [{ type: 'text', text: 'Custom condition met' }] };
          default:
            return { content: [{ type: 'text', text: 'Wait completed' }] };
        }
      }

      // -----------------------------------------------------------------------
      // browser_hover
      // -----------------------------------------------------------------------
      case 'browser_hover': {
        const input = args as BrowserHoverInput;

        const result = await sendHover({
          ref: input.ref,
          selector: input.selector,
          x: input.x,
          y: input.y,
        });

        return { content: [{ type: 'text', text: `Hovered over ${result.target || 'element'}` }] };
      }

      // -----------------------------------------------------------------------
      // browser_select
      // -----------------------------------------------------------------------
      case 'browser_select': {
        const input = args as BrowserSelectInput;

        const result = await sendSelect({
          ref: input.ref,
          selector: input.selector,
          value: input.value,
          label: input.label,
          index: input.index,
        });

        const target = input.ref ? `[ref=${input.ref}]` : `"${input.selector}"`;
        return { content: [{ type: 'text', text: `Selected option in ${target}` }] };
      }

      // -----------------------------------------------------------------------
      // browser_file_upload
      // -----------------------------------------------------------------------
      case 'browser_file_upload': {
        return {
          content: [{
            type: 'text',
            text: 'Error: File upload is not supported in extension mode. Please use the browser\'s native file picker.',
          }],
          isError: true,
        };
      }

      // -----------------------------------------------------------------------
      // browser_drag
      // -----------------------------------------------------------------------
      case 'browser_drag': {
        const input = args as BrowserDragInput;

        const result = await sendDrag({
          source_ref: input.source_ref,
          source_selector: input.source_selector,
          source_x: input.source_x,
          source_y: input.source_y,
          target_ref: input.target_ref,
          target_selector: input.target_selector,
          target_x: input.target_x,
          target_y: input.target_y,
        });

        return { content: [{ type: 'text', text: `Dragged from (${result.from?.x}, ${result.from?.y}) to (${result.to?.x}, ${result.to?.y})` }] };
      }

      // -----------------------------------------------------------------------
      // browser_get_text
      // -----------------------------------------------------------------------
      case 'browser_get_text': {
        const input = args as BrowserGetTextInput;

        const result = await sendGetText({
          ref: input.ref,
          selector: input.selector,
        });

        return { content: [{ type: 'text', text: `${result.target} ${result.type}: "${result.text}"` }] };
      }

      // -----------------------------------------------------------------------
      // browser_is_visible
      // -----------------------------------------------------------------------
      case 'browser_is_visible': {
        const input = args as BrowserIsVisibleInput;

        try {
          const result = await sendIsVisible({
            ref: input.ref,
            selector: input.selector,
          });
          return { content: [{ type: 'text', text: `${result.visible}` }] };
        } catch {
          return { content: [{ type: 'text', text: 'false (element not found)' }] };
        }
      }

      // -----------------------------------------------------------------------
      // browser_is_enabled
      // -----------------------------------------------------------------------
      case 'browser_is_enabled': {
        const input = args as BrowserIsEnabledInput;

        try {
          const result = await sendIsEnabled({
            ref: input.ref,
            selector: input.selector,
          });
          return { content: [{ type: 'text', text: `${result.enabled}` }] };
        } catch {
          return { content: [{ type: 'text', text: 'false (element not found)' }] };
        }
      }

      // -----------------------------------------------------------------------
      // browser_is_checked
      // -----------------------------------------------------------------------
      case 'browser_is_checked': {
        const input = args as BrowserIsCheckedInput;

        try {
          const result = await sendIsChecked({
            ref: input.ref,
            selector: input.selector,
          });
          return { content: [{ type: 'text', text: `${result.checked}` }] };
        } catch {
          return { content: [{ type: 'text', text: 'false (element not found)' }] };
        }
      }

      // -----------------------------------------------------------------------
      // browser_iframe
      // -----------------------------------------------------------------------
      case 'browser_iframe': {
        const input = args as BrowserIframeInput;

        const result = await sendIframe({
          action: input.action,
          ref: input.ref,
          selector: input.selector,
        });

        if (input.action === 'enter') {
          return { content: [{ type: 'text', text: `Entered iframe. Frame URL: ${result.url || 'unknown'}` }] };
        } else {
          return { content: [{ type: 'text', text: 'Exited iframe. Now working with main page.' }] };
        }
      }

      // -----------------------------------------------------------------------
      // browser_tabs
      // -----------------------------------------------------------------------
      case 'browser_tabs': {
        const input = args as BrowserTabsInput;

        const result = await sendTabs({
          tabAction: input.action,
          index: input.index,
          timeout: input.timeout,
        });

        switch (input.action) {
          case 'list': {
            const tabs = result.tabs || [];
            const tabList = tabs.map((t: any) => `${t.index}: ${t.url}`).join('\n');
            let output = `Open tabs (${tabs.length}):\n${tabList}`;
            if (tabs.length > 1) {
              output += '\n\nMultiple tabs detected! Use browser_tabs(action="switch", index=N) to switch.';
            }
            return { content: [{ type: 'text', text: output }] };
          }
          case 'switch':
            return { content: [{ type: 'text', text: `Switched to tab ${input.index}: ${result.url}` }] };
          case 'close':
            return { content: [{ type: 'text', text: `Closed tab ${input.index}: ${result.url}` }] };
          case 'wait_for_new':
            return { content: [{ type: 'text', text: `New tab opened at index ${result.index}: ${result.url}` }] };
          default:
            return { content: [{ type: 'text', text: `Tabs action completed` }] };
        }
      }

      // -----------------------------------------------------------------------
      // browser_canvas_type
      // -----------------------------------------------------------------------
      case 'browser_canvas_type': {
        const input = args as BrowserCanvasTypeInput;

        const result = await sendCanvasType({
          text: input.text,
          position: input.position,
        });

        const positionDesc = input.position === 'current' ? 'at current position' : 'at document start';
        const textPreview = input.text.length > 50 ? input.text.slice(0, 50) + '...' : input.text;
        return { content: [{ type: 'text', text: `Typed "${textPreview}" ${positionDesc}` }] };
      }

      // -----------------------------------------------------------------------
      // browser_sequence
      // -----------------------------------------------------------------------
      case 'browser_sequence': {
        const input = args as BrowserSequenceInput;

        const result = await sendSequence(input.actions);

        if (result.completed) {
          return { content: [{ type: 'text', text: `Sequence completed (${input.actions.length} actions):\n${result.results.join('\n')}` }] };
        } else {
          return {
            content: [{ type: 'text', text: `Sequence stopped at step ${result.failedAt}:\n${result.results.join('\n')}` }],
            isError: true,
          };
        }
      }

      // -----------------------------------------------------------------------
      // browser_script
      // -----------------------------------------------------------------------
      case 'browser_script': {
        const input = args as BrowserScriptInput;

        const result = await sendScript(input.actions);

        const content: CallToolResult['content'] = [
          { type: 'text', text: `Script ${result.completed ? 'completed' : 'stopped'} (${input.actions.length} actions):\n${result.results.join('\n')}` },
        ];

        if (result.snapshot) {
          content.push({ type: 'text', text: `\nPage state:\n${result.snapshot}` });
        }

        return { content, isError: !result.completed };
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

        // Note: Batch actions require navigation which resets the content script
        // This is a limitation of the extension approach
        return {
          content: [{
            type: 'text',
            text: 'Error: Batch actions with multiple URLs are limited in extension mode because each navigation resets the page context. Use browser_script with individual goto actions, or call browser_navigate separately for each URL.',
          }],
          isError: true,
        };
      }

      // -----------------------------------------------------------------------
      // browser_highlight
      // -----------------------------------------------------------------------
      case 'browser_highlight': {
        const input = args as BrowserHighlightInput;

        await sendHighlight(input.enabled);

        if (input.enabled) {
          return { content: [{ type: 'text', text: 'Highlight enabled - tab shows color-cycling glow' }] };
        } else {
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
