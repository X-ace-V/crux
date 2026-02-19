// services/browserControl.ts
// WebSocket server for browser extension communication + CDP command execution

import { WebSocketServer, WebSocket } from 'ws';
import { EventEmitter } from 'events';

// --- Types ---

export interface BrowserTab {
  id: number;
  url: string;
  title: string;
  active: boolean;
  attached: boolean;
}

interface PendingCommand {
  resolve: (value: any) => void;
  reject: (error: Error) => void;
  timeout: NodeJS.Timeout;
}

interface ExtensionMessage {
  type: 'response' | 'event' | 'tabs' | 'connected' | 'error' | 'ping';
  id?: string;
  data?: any;
  error?: string;
}

interface CommandMessage {
  id: string;
  action: string;
  params?: Record<string, any>;
}

// --- Browser Control Service ---

class BrowserControlService extends EventEmitter {
  private wss: WebSocketServer | null = null;
  private extensionSocket: WebSocket | null = null;
  private pendingCommands: Map<string, PendingCommand> = new Map();
  private tabs: Map<number, BrowserTab> = new Map();
  private commandId = 0;
  private port: number = 9999;
  private reconnectAttempts = 0;
  private maxReconnectAttempts = 5;

  // --- Connection Management ---

  /**
   * Start the WebSocket server for extension connections
   */
  start(port: number = 9999): void {
    this.port = port;

    if (this.wss) {
      console.log('[BROWSER] WebSocket server already running');
      return;
    }

    this.wss = new WebSocketServer({ port });

    this.wss.on('connection', (ws: WebSocket) => {
      console.log('[BROWSER] Extension connected');

      // Only allow one extension connection
      if (this.extensionSocket) {
        console.log('[BROWSER] Closing previous extension connection');
        this.extensionSocket.close();
      }

      this.extensionSocket = ws;
      this.reconnectAttempts = 0;
      this.emit('connected');

      ws.on('message', (data: Buffer) => {
        try {
          const message: ExtensionMessage = JSON.parse(data.toString());
          this.handleExtensionMessage(message);
        } catch (err) {
          console.error('[BROWSER] Failed to parse message:', err);
        }
      });

      ws.on('close', () => {
        console.log('[BROWSER] Extension disconnected');
        this.extensionSocket = null;
        this.tabs.clear();
        this.emit('disconnected');

        // Reject all pending commands
        for (const [id, pending] of this.pendingCommands) {
          clearTimeout(pending.timeout);
          pending.reject(new Error('Extension disconnected'));
        }
        this.pendingCommands.clear();
      });

      ws.on('error', (err) => {
        console.error('[BROWSER] WebSocket error:', err);
      });

      // Request initial tab list
      this.sendToExtension({ id: this.nextId(), action: 'getTabs' });
    });

    this.wss.on('error', (err) => {
      console.error('[BROWSER] Server error:', err);
    });

    console.log(`[BROWSER] WebSocket server started on port ${port}`);
  }

  /**
   * Stop the WebSocket server
   */
  stop(): void {
    if (this.extensionSocket) {
      this.extensionSocket.close();
      this.extensionSocket = null;
    }

    if (this.wss) {
      this.wss.close();
      this.wss = null;
    }

    console.log('[BROWSER] WebSocket server stopped');
  }

  /**
   * Check if extension is connected
   */
  isConnected(): boolean {
    return this.extensionSocket !== null && this.extensionSocket.readyState === WebSocket.OPEN;
  }

  /**
   * Get connection status info
   */
  getStatus(): { connected: boolean; tabCount: number; port: number } {
    return {
      connected: this.isConnected(),
      tabCount: this.tabs.size,
      port: this.port,
    };
  }

  // --- Tab Operations ---

  /**
   * List all open browser tabs
   */
  async listTabs(): Promise<BrowserTab[]> {
    const response = await this.sendCommand('getTabs');
    return response.tabs || [];
  }

  /**
   * Create a new tab
   */
  async createTab(url?: string): Promise<number> {
    const response = await this.sendCommand('createTab', { url });
    return response.tabId;
  }

  /**
   * Close a tab
   */
  async closeTab(tabId: number): Promise<void> {
    await this.sendCommand('closeTab', { tabId });
  }

  /**
   * Switch to a specific tab
   */
  async switchToTab(tabId: number): Promise<void> {
    await this.sendCommand('switchTab', { tabId });
  }

  /**
   * Get the active tab ID
   */
  async getActiveTab(): Promise<number | null> {
    const response = await this.sendCommand('getActiveTab');
    return response.tabId || null;
  }

  // --- Navigation ---

  /**
   * Navigate to a URL
   */
  async navigate(url: string, tabId?: number): Promise<void> {
    await this.sendCommand('navigate', { url, tabId });
  }

  /**
   * Go back in browser history
   */
  async goBack(tabId?: number): Promise<void> {
    await this.sendCommand('goBack', { tabId });
  }

  /**
   * Go forward in browser history
   */
  async goForward(tabId?: number): Promise<void> {
    await this.sendCommand('goForward', { tabId });
  }

  /**
   * Reload the current page
   */
  async reload(tabId?: number): Promise<void> {
    await this.sendCommand('reload', { tabId });
  }

  // --- Interaction ---

  /**
   * Click on an element by selector
   */
  async click(selector: string, tabId?: number): Promise<void> {
    await this.sendCommand('click', { selector, tabId });
  }

  /**
   * Click at specific coordinates
   */
  async clickAtPosition(x: number, y: number, tabId?: number): Promise<void> {
    await this.sendCommand('clickAtPosition', { x, y, tabId });
  }

  /**
   * Type text (simulates keyboard input)
   */
  async type(text: string, tabId?: number): Promise<void> {
    await this.sendCommand('type', { text, tabId });
  }

  /**
   * Fill an input field
   */
  async fill(selector: string, value: string, tabId?: number): Promise<void> {
    await this.sendCommand('fill', { selector, value, tabId });
  }

  /**
   * Select an option from a dropdown
   */
  async select(selector: string, value: string, tabId?: number): Promise<void> {
    await this.sendCommand('select', { selector, value, tabId });
  }

  /**
   * Scroll the page
   */
  async scroll(direction: 'up' | 'down', amount: number = 500, tabId?: number): Promise<void> {
    await this.sendCommand('scroll', { direction, amount, tabId });
  }

  /**
   * Hover over an element
   */
  async hover(selector: string, tabId?: number): Promise<void> {
    await this.sendCommand('hover', { selector, tabId });
  }

  /**
   * Press a keyboard key
   */
  async pressKey(key: string, tabId?: number): Promise<void> {
    await this.sendCommand('pressKey', { key, tabId });
  }

  // --- Content Extraction ---

  /**
   * Get the text content of the page
   */
  async getPageContent(tabId?: number): Promise<string> {
    const response = await this.sendCommand('getPageContent', { tabId });
    return response.content || '';
  }

  /**
   * Get the HTML of the page
   */
  async getPageHTML(tabId?: number): Promise<string> {
    const response = await this.sendCommand('getPageHTML', { tabId });
    return response.html || '';
  }

  /**
   * Get the current page URL
   */
  async getPageURL(tabId?: number): Promise<string> {
    const response = await this.sendCommand('getPageURL', { tabId });
    return response.url || '';
  }

  /**
   * Get the current page title
   */
  async getPageTitle(tabId?: number): Promise<string> {
    const response = await this.sendCommand('getPageTitle', { tabId });
    return response.title || '';
  }

  /**
   * Take a screenshot
   */
  async screenshot(tabId?: number, fullPage: boolean = false): Promise<string> {
    const response = await this.sendCommand('screenshot', { tabId, fullPage });
    return response.image || '';
  }

  /**
   * Get text content of a specific element
   */
  async getElementText(selector: string, tabId?: number): Promise<string> {
    const response = await this.sendCommand('getElementText', { selector, tabId });
    return response.text || '';
  }

  /**
   * Get attribute of an element
   */
  async getElementAttribute(selector: string, attribute: string, tabId?: number): Promise<string> {
    const response = await this.sendCommand('getElementAttribute', { selector, attribute, tabId });
    return response.value || '';
  }

  /**
   * Check if an element exists
   */
  async elementExists(selector: string, tabId?: number): Promise<boolean> {
    const response = await this.sendCommand('elementExists', { selector, tabId });
    return response.exists || false;
  }

  // --- Advanced ---

  /**
   * Execute JavaScript in the browser
   */
  async evaluate(script: string, tabId?: number): Promise<any> {
    const response = await this.sendCommand('evaluate', { script, tabId });
    return response.result;
  }

  /**
   * Wait for an element to appear
   */
  async waitForSelector(selector: string, timeout: number = 30000, tabId?: number): Promise<boolean> {
    const response = await this.sendCommand('waitForSelector', { selector, timeout, tabId });
    return response.found || false;
  }

  /**
   * Wait for navigation to complete
   */
  async waitForNavigation(tabId?: number): Promise<void> {
    await this.sendCommand('waitForNavigation', { tabId });
  }

  /**
   * Get all links on the page
   */
  async getLinks(tabId?: number): Promise<{ text: string; href: string }[]> {
    const response = await this.sendCommand('getLinks', { tabId });
    return response.links || [];
  }

  /**
   * Get all form inputs on the page
   */
  async getFormInputs(tabId?: number): Promise<{ selector: string; type: string; name: string; value: string }[]> {
    const response = await this.sendCommand('getFormInputs', { tabId });
    return response.inputs || [];
  }

  /**
   * Get all interactive elements on the page with numbered indices
   * This is the KEY feature for LLM agents - instead of raw HTML, returns a structured list
   */
  async getInteractiveElements(tabId?: number): Promise<{
    index: number;
    type: string;
    text: string;
    href?: string;
    checked?: boolean;
    disabled?: boolean;
  }[]> {
    const response = await this.sendCommand('getInteractiveElements', { tabId });
    return response.elements || [];
  }

  /**
   * Click an element by its index number (from getInteractiveElements)
   */
  async clickByIndex(index: number, tabId?: number): Promise<{ clicked: boolean; tag?: string; text?: string }> {
    const response = await this.sendCommand('clickByIndex', { index, tabId });
    return response;
  }

  // --- Internal Methods ---

  private nextId(): string {
    return `cmd_${++this.commandId}_${Date.now()}`;
  }

  private sendToExtension(message: CommandMessage): void {
    if (!this.extensionSocket || this.extensionSocket.readyState !== WebSocket.OPEN) {
      throw new Error('Extension not connected');
    }
    this.extensionSocket.send(JSON.stringify(message));
  }

  private async sendCommand(action: string, params?: Record<string, any>): Promise<any> {
    if (!this.isConnected()) {
      throw new Error('Browser extension not connected. Please install and enable the Crux Browser Agent extension.');
    }

    const id = this.nextId();
    const message: CommandMessage = { id, action, params };

    return new Promise((resolve, reject) => {
      // Set timeout for command
      const timeout = setTimeout(() => {
        this.pendingCommands.delete(id);
        reject(new Error(`Command timeout: ${action}`));
      }, 30000); // 30 second timeout

      this.pendingCommands.set(id, { resolve, reject, timeout });
      this.sendToExtension(message);
    });
  }

  private handleExtensionMessage(message: ExtensionMessage): void {
    switch (message.type) {
      case 'response':
        if (message.id && this.pendingCommands.has(message.id)) {
          const pending = this.pendingCommands.get(message.id)!;
          clearTimeout(pending.timeout);
          this.pendingCommands.delete(message.id);

          if (message.error) {
            pending.reject(new Error(message.error));
          } else {
            pending.resolve(message.data || {});
          }
        }
        break;

      case 'tabs':
        // Update tabs cache
        this.tabs.clear();
        if (message.data?.tabs) {
          for (const tab of message.data.tabs) {
            this.tabs.set(tab.id, tab);
          }
        }
        this.emit('tabsUpdated', Array.from(this.tabs.values()));
        break;

      case 'event':
        // Handle browser events (navigation, tab changes, etc.)
        this.emit('browserEvent', message.data);
        break;

      case 'connected':
        console.log('[BROWSER] Extension handshake complete');
        break;

      case 'ping':
        // Respond with pong to keep connection alive
        this.extensionSocket?.send(JSON.stringify({ type: 'pong' }));
        break;

      case 'error':
        console.error('[BROWSER] Extension error:', message.error);
        this.emit('error', new Error(message.error));
        break;
    }
  }
}

// Export singleton instance
export const browserService = new BrowserControlService();
