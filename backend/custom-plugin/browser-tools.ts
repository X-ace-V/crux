// opencode-plugin/browser-tools.ts
// Browser automation tools for the OpenCode agent
// These tools call the backend HTTP API (not direct service) because plugin runs in separate process

import { z } from 'zod';

const BACKEND_URL = 'http://localhost:3000';

// Helper to call backend browser API
async function callBrowserAPI(endpoint: string, method: 'GET' | 'POST' = 'GET', body?: any): Promise<any> {
  const url = `${BACKEND_URL}/api/browser${endpoint}`;
  const options: RequestInit = {
    method,
    headers: { 'Content-Type': 'application/json' },
  };
  if (body) {
    options.body = JSON.stringify(body);
  }

  const response = await fetch(url, options);
  const data = await response.json();

  if (!response.ok) {
    throw new Error(data.error || data.message || `HTTP ${response.status}`);
  }

  return data;
}

// Helper to execute browser commands via backend
async function browserCommand(action: string, params: Record<string, any> = {}): Promise<any> {
  return callBrowserAPI('/command', 'POST', { action, params });
}

/**
 * Browser tools for OpenCode plugin
 */
export const browserTools = {
  // --- Tab Management ---

  browser_list_tabs: {
    description: `List all open browser tabs with their IDs, URLs, and titles.
Use this to see what tabs are available before performing actions.`,
    args: {},
    async execute() {
      try {
        const data = await callBrowserAPI('/tabs');
        const tabs = data.tabs || [];
        if (tabs.length === 0) {
          return 'No tabs open in the browser.';
        }
        const formatted = tabs
          .map((t: any) => `${t.active ? '→ ' : '  '}[${t.id}] ${t.title}\n     ${t.url}`)
          .join('\n');
        return `Open Tabs (${tabs.length}):\n${formatted}`;
      } catch (error) {
        return `Error: ${error instanceof Error ? error.message : 'Unknown error'}`;
      }
    },
  },

  browser_new_tab: {
    description: `Open a new browser tab, optionally navigating to a URL.
Returns the new tab's ID.`,
    args: {
      url: z.string().optional().describe('URL to open in the new tab (optional)'),
    },
    async execute(args: { url?: string }) {
      try {
        const result = await browserCommand('createTab', { url: args.url });
        return `New tab created with ID: ${result.tabId}${args.url ? ` (navigated to ${args.url})` : ''}`;
      } catch (error) {
        return `Error: ${error instanceof Error ? error.message : 'Unknown error'}`;
      }
    },
  },

  browser_close_tab: {
    description: `Close a specific browser tab by its ID.`,
    args: {
      tabId: z.number().describe('The ID of the tab to close'),
    },
    async execute(args: { tabId: number }) {
      try {
        await browserCommand('closeTab', { tabId: args.tabId });
        return `Tab ${args.tabId} closed successfully.`;
      } catch (error) {
        return `Error: ${error instanceof Error ? error.message : 'Unknown error'}`;
      }
    },
  },

  browser_switch_tab: {
    description: `Switch focus to a specific browser tab.`,
    args: {
      tabId: z.number().describe('The ID of the tab to switch to'),
    },
    async execute(args: { tabId: number }) {
      try {
        await browserCommand('switchTab', { tabId: args.tabId });
        return `Switched to tab ${args.tabId}.`;
      } catch (error) {
        return `Error: ${error instanceof Error ? error.message : 'Unknown error'}`;
      }
    },
  },

  // --- Navigation ---

  browser_navigate: {
    description: `Navigate to a URL in the browser.
If no tabId is provided, uses the active tab.`,
    args: {
      url: z.string().describe('The URL to navigate to (include https://)'),
      tabId: z.number().optional().describe('Tab ID to navigate (optional, uses active tab)'),
    },
    async execute(args: { url: string; tabId?: number }) {
      try {
        let url = args.url;
        if (!url.startsWith('http://') && !url.startsWith('https://')) {
          url = 'https://' + url;
        }
        await browserCommand('navigate', { url, tabId: args.tabId });
        return `Navigated to ${url}`;
      } catch (error) {
        return `Error: ${error instanceof Error ? error.message : 'Unknown error'}`;
      }
    },
  },

  browser_go_back: {
    description: `Go back in browser history.`,
    args: {
      tabId: z.number().optional().describe('Tab ID (optional, uses active tab)'),
    },
    async execute(args: { tabId?: number }) {
      try {
        await browserCommand('goBack', { tabId: args.tabId });
        return 'Navigated back in history.';
      } catch (error) {
        return `Error: ${error instanceof Error ? error.message : 'Unknown error'}`;
      }
    },
  },

  browser_go_forward: {
    description: `Go forward in browser history.`,
    args: {
      tabId: z.number().optional().describe('Tab ID (optional, uses active tab)'),
    },
    async execute(args: { tabId?: number }) {
      try {
        await browserCommand('goForward', { tabId: args.tabId });
        return 'Navigated forward in history.';
      } catch (error) {
        return `Error: ${error instanceof Error ? error.message : 'Unknown error'}`;
      }
    },
  },

  browser_reload: {
    description: `Reload the current page.`,
    args: {
      tabId: z.number().optional().describe('Tab ID (optional, uses active tab)'),
    },
    async execute(args: { tabId?: number }) {
      try {
        await browserCommand('reload', { tabId: args.tabId });
        return 'Page reloaded.';
      } catch (error) {
        return `Error: ${error instanceof Error ? error.message : 'Unknown error'}`;
      }
    },
  },

  // --- Interaction ---

  browser_click: {
    description: `Click on an element identified by a CSS selector.
Examples: "button.submit", "#login-btn", "[data-testid='save']"`,
    args: {
      selector: z.string().describe('CSS selector of the element to click'),
      tabId: z.number().optional().describe('Tab ID (optional, uses active tab)'),
    },
    async execute(args: { selector: string; tabId?: number }) {
      try {
        await browserCommand('click', { selector: args.selector, tabId: args.tabId });
        return `Clicked element: ${args.selector}`;
      } catch (error) {
        return `Error: ${error instanceof Error ? error.message : 'Unknown error'}`;
      }
    },
  },

  browser_type: {
    description: `Type text using keyboard input.
Use browser_click first to focus an input field if needed.`,
    args: {
      text: z.string().describe('The text to type'),
      tabId: z.number().optional().describe('Tab ID (optional, uses active tab)'),
    },
    async execute(args: { text: string; tabId?: number }) {
      try {
        await browserCommand('type', { text: args.text, tabId: args.tabId });
        return `Typed: "${args.text}"`;
      } catch (error) {
        return `Error: ${error instanceof Error ? error.message : 'Unknown error'}`;
      }
    },
  },

  browser_fill: {
    description: `Fill an input field with text (clears existing content first).`,
    args: {
      selector: z.string().describe('CSS selector of the input field'),
      value: z.string().describe('The value to fill'),
      tabId: z.number().optional().describe('Tab ID (optional, uses active tab)'),
    },
    async execute(args: { selector: string; value: string; tabId?: number }) {
      try {
        await browserCommand('fill', { selector: args.selector, value: args.value, tabId: args.tabId });
        return `Filled "${args.selector}" with: "${args.value}"`;
      } catch (error) {
        return `Error: ${error instanceof Error ? error.message : 'Unknown error'}`;
      }
    },
  },

  browser_select: {
    description: `Select an option from a dropdown.`,
    args: {
      selector: z.string().describe('CSS selector of the select element'),
      value: z.string().describe('The value of the option to select'),
      tabId: z.number().optional().describe('Tab ID (optional, uses active tab)'),
    },
    async execute(args: { selector: string; value: string; tabId?: number }) {
      try {
        await browserCommand('select', { selector: args.selector, value: args.value, tabId: args.tabId });
        return `Selected "${args.value}" in ${args.selector}`;
      } catch (error) {
        return `Error: ${error instanceof Error ? error.message : 'Unknown error'}`;
      }
    },
  },

  browser_scroll: {
    description: `Scroll the page up or down.`,
    args: {
      direction: z.enum(['up', 'down']).describe('Scroll direction'),
      amount: z.number().optional().describe('Pixels to scroll (default: 500)'),
      tabId: z.number().optional().describe('Tab ID (optional, uses active tab)'),
    },
    async execute(args: { direction: 'up' | 'down'; amount?: number; tabId?: number }) {
      try {
        await browserCommand('scroll', { direction: args.direction, amount: args.amount || 500, tabId: args.tabId });
        return `Scrolled ${args.direction} by ${args.amount || 500}px`;
      } catch (error) {
        return `Error: ${error instanceof Error ? error.message : 'Unknown error'}`;
      }
    },
  },

  browser_hover: {
    description: `Hover over an element.`,
    args: {
      selector: z.string().describe('CSS selector of the element to hover'),
      tabId: z.number().optional().describe('Tab ID (optional, uses active tab)'),
    },
    async execute(args: { selector: string; tabId?: number }) {
      try {
        await browserCommand('hover', { selector: args.selector, tabId: args.tabId });
        return `Hovering over: ${args.selector}`;
      } catch (error) {
        return `Error: ${error instanceof Error ? error.message : 'Unknown error'}`;
      }
    },
  },

  browser_press_key: {
    description: `Press a keyboard key.
Common keys: Enter, Tab, Escape, Backspace, Delete, ArrowUp, ArrowDown`,
    args: {
      key: z.string().describe('Key to press (e.g., "Enter", "Tab", "Escape")'),
      tabId: z.number().optional().describe('Tab ID (optional, uses active tab)'),
    },
    async execute(args: { key: string; tabId?: number }) {
      try {
        await browserCommand('pressKey', { key: args.key, tabId: args.tabId });
        return `Pressed key: ${args.key}`;
      } catch (error) {
        return `Error: ${error instanceof Error ? error.message : 'Unknown error'}`;
      }
    },
  },

  // --- Content Extraction ---

  browser_get_content: {
    description: `Get the visible text content of the current page.`,
    args: {
      tabId: z.number().optional().describe('Tab ID (optional, uses active tab)'),
    },
    async execute(args: { tabId?: number }) {
      try {
        const result = await browserCommand('getPageContent', { tabId: args.tabId });
        const content = result.content || '';
        if (!content || content.trim() === '') {
          return 'Page has no visible text content.';
        }
        if (content.length > 50000) {
          return content.substring(0, 50000) + '\n\n... (content truncated)';
        }
        return content;
      } catch (error) {
        return `Error: ${error instanceof Error ? error.message : 'Unknown error'}`;
      }
    },
  },

  browser_get_html: {
    description: `Get the HTML source of the current page.`,
    args: {
      tabId: z.number().optional().describe('Tab ID (optional, uses active tab)'),
    },
    async execute(args: { tabId?: number }) {
      try {
        const result = await browserCommand('getPageHTML', { tabId: args.tabId });
        const html = result.html || '';
        if (html.length > 100000) {
          return html.substring(0, 100000) + '\n\n... (HTML truncated)';
        }
        return html;
      } catch (error) {
        return `Error: ${error instanceof Error ? error.message : 'Unknown error'}`;
      }
    },
  },

  browser_screenshot: {
    description: `Take a screenshot of the current page.
Returns base64-encoded image.`,
    args: {
      tabId: z.number().optional().describe('Tab ID (optional, uses active tab)'),
      fullPage: z.boolean().optional().describe('Capture full page (default: false)'),
    },
    async execute(args: { tabId?: number; fullPage?: boolean }) {
      try {
        const result = await browserCommand('screenshot', { tabId: args.tabId, fullPage: args.fullPage });
        return `Screenshot captured (base64, ${result.image?.length || 0} chars)`;
      } catch (error) {
        return `Error: ${error instanceof Error ? error.message : 'Unknown error'}`;
      }
    },
  },

  browser_get_element_text: {
    description: `Get the text content of a specific element.`,
    args: {
      selector: z.string().describe('CSS selector of the element'),
      tabId: z.number().optional().describe('Tab ID (optional, uses active tab)'),
    },
    async execute(args: { selector: string; tabId?: number }) {
      try {
        const result = await browserCommand('getElementText', { selector: args.selector, tabId: args.tabId });
        return result.text || '(element has no text content)';
      } catch (error) {
        return `Error: ${error instanceof Error ? error.message : 'Unknown error'}`;
      }
    },
  },

  browser_element_exists: {
    description: `Check if an element exists on the page.`,
    args: {
      selector: z.string().describe('CSS selector to check'),
      tabId: z.number().optional().describe('Tab ID (optional, uses active tab)'),
    },
    async execute(args: { selector: string; tabId?: number }) {
      try {
        const result = await browserCommand('elementExists', { selector: args.selector, tabId: args.tabId });
        return result.exists ? `Element "${args.selector}" exists.` : `Element "${args.selector}" not found.`;
      } catch (error) {
        return `Error: ${error instanceof Error ? error.message : 'Unknown error'}`;
      }
    },
  },

  browser_get_links: {
    description: `Get all links on the current page.`,
    args: {
      tabId: z.number().optional().describe('Tab ID (optional, uses active tab)'),
    },
    async execute(args: { tabId?: number }) {
      try {
        const result = await browserCommand('getLinks', { tabId: args.tabId });
        const links = result.links || [];
        if (links.length === 0) {
          return 'No links found on the page.';
        }
        const formatted = links
          .slice(0, 50)
          .map((l: any, i: number) => `${i + 1}. "${l.text || '(no text)'}" → ${l.href}`)
          .join('\n');
        return `Links on page (${links.length} total, showing first 50):\n${formatted}`;
      } catch (error) {
        return `Error: ${error instanceof Error ? error.message : 'Unknown error'}`;
      }
    },
  },

  browser_get_form_inputs: {
    description: `Get all form inputs on the current page.`,
    args: {
      tabId: z.number().optional().describe('Tab ID (optional, uses active tab)'),
    },
    async execute(args: { tabId?: number }) {
      try {
        const result = await browserCommand('getFormInputs', { tabId: args.tabId });
        const inputs = result.inputs || [];
        if (inputs.length === 0) {
          return 'No form inputs found on the page.';
        }
        const formatted = inputs
          .map((inp: any, i: number) => `${i + 1}. [${inp.type}] name="${inp.name}" selector="${inp.selector}"`)
          .join('\n');
        return `Form inputs on page (${inputs.length}):\n${formatted}`;
      } catch (error) {
        return `Error: ${error instanceof Error ? error.message : 'Unknown error'}`;
      }
    },
  },

  // --- Advanced ---

  browser_evaluate: {
    description: `Execute JavaScript code in the browser.`,
    args: {
      script: z.string().describe('JavaScript code to execute'),
      tabId: z.number().optional().describe('Tab ID (optional, uses active tab)'),
    },
    async execute(args: { script: string; tabId?: number }) {
      try {
        const result = await browserCommand('evaluate', { script: args.script, tabId: args.tabId });
        return `Result: ${JSON.stringify(result.result, null, 2)}`;
      } catch (error) {
        return `Error: ${error instanceof Error ? error.message : 'Unknown error'}`;
      }
    },
  },

  browser_wait_for: {
    description: `Wait for an element to appear on the page.`,
    args: {
      selector: z.string().describe('CSS selector to wait for'),
      timeout: z.number().optional().describe('Timeout in milliseconds (default: 30000)'),
      tabId: z.number().optional().describe('Tab ID (optional, uses active tab)'),
    },
    async execute(args: { selector: string; timeout?: number; tabId?: number }) {
      try {
        const result = await browserCommand('waitForSelector', { selector: args.selector, timeout: args.timeout, tabId: args.tabId });
        return result.found
          ? `Element "${args.selector}" is now present.`
          : `Timeout waiting for element "${args.selector}".`;
      } catch (error) {
        return `Error: ${error instanceof Error ? error.message : 'Unknown error'}`;
      }
    },
  },

  browser_get_url: {
    description: `Get the current URL of the page.`,
    args: {
      tabId: z.number().optional().describe('Tab ID (optional, uses active tab)'),
    },
    async execute(args: { tabId?: number }) {
      try {
        const result = await browserCommand('getPageURL', { tabId: args.tabId });
        return `Current URL: ${result.url}`;
      } catch (error) {
        return `Error: ${error instanceof Error ? error.message : 'Unknown error'}`;
      }
    },
  },

  browser_get_title: {
    description: `Get the title of the current page.`,
    args: {
      tabId: z.number().optional().describe('Tab ID (optional, uses active tab)'),
    },
    async execute(args: { tabId?: number }) {
      try {
        const result = await browserCommand('getPageTitle', { tabId: args.tabId });
        return `Page title: ${result.title}`;
      } catch (error) {
        return `Error: ${error instanceof Error ? error.message : 'Unknown error'}`;
      }
    },
  },

  // === NEW: Index-based interaction (browser-use style) ===

  browser_get_elements: {
    description: `Get all interactive elements on the page with numbered indices.
This is the RECOMMENDED way to interact with pages. Returns a list like:
[1] Button "Sign in"
[2] Link "Inbox"
[3] Input[email] "Search..."
[4] ListItem "Email from John - Meeting tomorrow"

After getting elements, use browser_click_element to click by index number.
Use this instead of trying to find CSS selectors manually.`,
    args: {
      tabId: z.number().optional().describe('Tab ID (optional, uses active tab)'),
    },
    async execute(args: { tabId?: number }) {
      try {
        const result = await browserCommand('getInteractiveElements', { tabId: args.tabId });
        const elements = result.elements || [];

        if (elements.length === 0) {
          return 'No interactive elements found on the page.';
        }

        // Format elements in a compact, readable way
        const formatted = elements.map((el: any) => {
          let line = `[${el.index}] ${el.type}`;
          if (el.text && el.text !== '(no label)') {
            line += ` "${el.text}"`;
          }
          if (el.href) {
            line += ` → ${el.href}`;
          }
          if (el.checked !== undefined) {
            line += el.checked ? ' ✓' : ' ○';
          }
          if (el.disabled) {
            line += ' (disabled)';
          }
          return line;
        }).join('\n');

        return `Interactive Elements (${elements.length}):\n${formatted}`;
      } catch (error) {
        return `Error: ${error instanceof Error ? error.message : 'Unknown error'}`;
      }
    },
  },

  browser_click_element: {
    description: `Click an element by its index number (from browser_get_elements).
This is more reliable than CSS selectors for complex pages like Gmail, Facebook, etc.

Example workflow:
1. Call browser_get_elements to see: [3] ListItem "Email from John..."
2. Call browser_click_element with index 3 to click that email`,
    args: {
      index: z.number().describe('The index number of the element to click (from browser_get_elements)'),
      tabId: z.number().optional().describe('Tab ID (optional, uses active tab)'),
    },
    async execute(args: { index: number; tabId?: number }) {
      try {
        const result = await browserCommand('clickByIndex', { index: args.index, tabId: args.tabId });
        if (result.clicked) {
          const info = result.tag ? ` (${result.tag}${result.text ? ': ' + result.text : ''})` : '';
          return `Clicked element [${args.index}]${info}`;
        }
        return `Failed to click element [${args.index}]`;
      } catch (error) {
        return `Error: ${error instanceof Error ? error.message : 'Unknown error'}`;
      }
    },
  },

  browser_page_summary: {
    description: `Get a summary of the current page including URL, title, and key interactive elements.
Useful for understanding what's on the page before taking actions.`,
    args: {
      tabId: z.number().optional().describe('Tab ID (optional, uses active tab)'),
    },
    async execute(args: { tabId?: number }) {
      try {
        // Get URL and title
        const [urlResult, titleResult, elementsResult] = await Promise.all([
          browserCommand('getPageURL', { tabId: args.tabId }),
          browserCommand('getPageTitle', { tabId: args.tabId }),
          browserCommand('getInteractiveElements', { tabId: args.tabId }),
        ]);

        const elements = elementsResult.elements || [];

        // Categorize elements
        const buttons = elements.filter((e: any) => e.type === 'Button' || e.type === 'Submit');
        const links = elements.filter((e: any) => e.type === 'Link');
        const inputs = elements.filter((e: any) => e.type.startsWith('Input') || e.type === 'Textarea' || e.type === 'Select');
        const listItems = elements.filter((e: any) => e.type === 'ListItem' || e.type === 'MenuItem');
        const other = elements.filter((e: any) =>
          !['Button', 'Submit', 'Link'].includes(e.type) &&
          !e.type.startsWith('Input') &&
          e.type !== 'Textarea' && e.type !== 'Select' &&
          e.type !== 'ListItem' && e.type !== 'MenuItem'
        );

        let summary = `Page Summary\n`;
        summary += `============\n`;
        summary += `URL: ${urlResult.url}\n`;
        summary += `Title: ${titleResult.title}\n\n`;
        summary += `Interactive Elements: ${elements.length} total\n`;
        summary += `  - ${buttons.length} buttons\n`;
        summary += `  - ${links.length} links\n`;
        summary += `  - ${inputs.length} input fields\n`;
        summary += `  - ${listItems.length} list items\n`;
        if (other.length > 0) {
          summary += `  - ${other.length} other clickable elements\n`;
        }

        // Show first few key elements
        if (elements.length > 0) {
          summary += `\nKey Elements (first 20):\n`;
          elements.slice(0, 20).forEach((el: any) => {
            let line = `[${el.index}] ${el.type}`;
            if (el.text && el.text !== '(no label)') {
              line += ` "${el.text}"`;
            }
            summary += line + '\n';
          });
          if (elements.length > 20) {
            summary += `\n... and ${elements.length - 20} more. Use browser_get_elements for full list.`;
          }
        }

        return summary;
      } catch (error) {
        return `Error: ${error instanceof Error ? error.message : 'Unknown error'}`;
      }
    },
  },
};
