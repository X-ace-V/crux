// websocket.ts
// HTTP client for browser extension communication via backend API
// The WebSocket server runs in the backend, this module calls its API

const BACKEND_URL = process.env.BROWSER_BACKEND_URL || 'http://localhost:3000';

// Default timeout for commands (30 seconds)
const DEFAULT_TIMEOUT_MS = 30000;

// ============================================================================
// Backend API Client
// ============================================================================

async function callBackendAPI(
  action: string,
  params: Record<string, any> = {},
  timeoutMs: number = DEFAULT_TIMEOUT_MS
): Promise<any> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs + 5000);

  try {
    const response = await fetch(`${BACKEND_URL}/api/browser/command`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action, params, timeout: timeoutMs }),
      signal: controller.signal,
    });

    clearTimeout(timeoutId);

    const result = await response.json();

    if (!result.success) {
      throw new Error(result.error || 'Command failed');
    }

    return result.data;
  } catch (error) {
    clearTimeout(timeoutId);
    if (error instanceof Error && error.name === 'AbortError') {
      throw new Error(`Command "${action}" timed out after ${timeoutMs}ms`);
    }
    throw error;
  }
}

async function checkConnection(): Promise<boolean> {
  try {
    const response = await fetch(`${BACKEND_URL}/api/browser/status`);
    const result = await response.json();
    return result.connected === true;
  } catch {
    return false;
  }
}

// ============================================================================
// Startup - No WebSocket server needed, backend handles it
// ============================================================================

export function startBrowserWebSocketServer(): Promise<void> {
  // No-op: The backend hosts the WebSocket server
  // browser-mcp connects via HTTP API
  console.error('[browser-mcp] Using backend API for browser commands');
  return Promise.resolve();
}

// ============================================================================
// Public API
// ============================================================================

export function isExtensionConnected(): boolean {
  // This is sync, so we can't check backend here
  // We'll check in sendCommand and throw if not connected
  return true; // Optimistically return true, actual check in sendCommand
}

export function getExtensionInfo(): { userAgent?: string } {
  return {}; // Backend tracks this
}

export async function sendCommand(
  action: string,
  params: Record<string, any> = {},
  timeoutMs: number = DEFAULT_TIMEOUT_MS
): Promise<any> {
  // Check connection first
  const connected = await checkConnection();
  if (!connected) {
    throw new Error(
      'Browser extension not connected. Please:\n' +
      '1. Install the OpenCode Browser Control extension\n' +
      '2. Load it in Chrome (chrome://extensions → Load unpacked)\n' +
      '3. Check the extension popup shows "Connected"'
    );
  }

  return callBackendAPI(action, params, timeoutMs);
}

// ============================================================================
// Typed command helpers
// ============================================================================

export async function sendNavigate(url: string): Promise<any> {
  return sendCommand('navigate', { url });
}

export async function sendSnapshot(options: {
  interactive_only?: boolean;
  max_elements?: number;
  viewport_only?: boolean;
} = {}): Promise<{ snapshot: string; url: string; title: string }> {
  return sendCommand('snapshot', options);
}

export async function sendClick(params: {
  ref?: string;
  selector?: string;
  x?: number;
  y?: number;
  position?: 'center' | 'center-lower';
  button?: 'left' | 'right' | 'middle';
  click_count?: number;
}): Promise<any> {
  return sendCommand('click', params);
}

export async function sendType(params: {
  ref?: string;
  selector?: string;
  text: string;
  press_enter?: boolean;
}): Promise<any> {
  return sendCommand('type', params);
}

export async function sendKeyboard(params: {
  action: 'press' | 'type' | 'down' | 'up';
  key?: string;
  text?: string;
  typing_delay?: number;
}): Promise<any> {
  return sendCommand('keyboard', params);
}

export async function sendScroll(params: {
  direction?: 'up' | 'down' | 'left' | 'right';
  amount?: number;
  ref?: string;
  selector?: string;
  position?: 'top' | 'bottom';
}): Promise<any> {
  return sendCommand('scroll', params);
}

export async function sendScreenshot(): Promise<{ screenshot: string; mimeType: string }> {
  return sendCommand('screenshot', {});
}

export async function sendEvaluate(script: string): Promise<{ result: string }> {
  return sendCommand('evaluate', { script });
}

export async function sendWait(params: {
  condition: 'selector' | 'hidden' | 'navigation' | 'network_idle' | 'timeout' | 'function';
  selector?: string;
  script?: string;
  timeout?: number;
}): Promise<any> {
  return sendCommand('wait', params, (params.timeout || 30000) + 5000);
}

export async function sendHover(params: {
  ref?: string;
  selector?: string;
  x?: number;
  y?: number;
}): Promise<any> {
  return sendCommand('hover', params);
}

export async function sendSelect(params: {
  ref?: string;
  selector?: string;
  value?: string;
  label?: string;
  index?: number;
}): Promise<any> {
  return sendCommand('select', params);
}

export async function sendGetText(params: {
  ref?: string;
  selector?: string;
}): Promise<{ target: string; type: string; text: string }> {
  return sendCommand('get_text', params);
}

export async function sendIsVisible(params: {
  ref?: string;
  selector?: string;
}): Promise<{ visible: boolean }> {
  return sendCommand('is_visible', params);
}

export async function sendIsEnabled(params: {
  ref?: string;
  selector?: string;
}): Promise<{ enabled: boolean }> {
  return sendCommand('is_enabled', params);
}

export async function sendIsChecked(params: {
  ref?: string;
  selector?: string;
}): Promise<{ checked: boolean }> {
  return sendCommand('is_checked', params);
}

export async function sendDrag(params: {
  source_ref?: string;
  source_selector?: string;
  source_x?: number;
  source_y?: number;
  target_ref?: string;
  target_selector?: string;
  target_x?: number;
  target_y?: number;
}): Promise<any> {
  return sendCommand('drag', params);
}

export async function sendIframe(params: {
  action: 'enter' | 'exit';
  ref?: string;
  selector?: string;
}): Promise<any> {
  return sendCommand('iframe', params);
}

export async function sendTabs(params: {
  tabAction: 'list' | 'switch' | 'close' | 'wait_for_new';
  index?: number;
  timeout?: number;
}): Promise<any> {
  const timeoutMs = params.tabAction === 'wait_for_new' ? (params.timeout || 5000) + 5000 : DEFAULT_TIMEOUT_MS;
  return sendCommand('tabs', params, timeoutMs);
}

export async function sendPages(params: {
  pageAction: 'list' | 'close';
  pageName?: string;
}): Promise<any> {
  return sendCommand('pages', params);
}

export async function sendCanvasType(params: {
  text: string;
  position?: 'start' | 'current';
}): Promise<any> {
  return sendCommand('canvas_type', params);
}

export async function sendHighlight(enabled: boolean): Promise<any> {
  return sendCommand('highlight', { enabled });
}

export async function sendSequence(actions: any[]): Promise<any> {
  return sendCommand('sequence', { actions }, 60000);
}

export async function sendScript(actions: any[]): Promise<any> {
  return sendCommand('script', { actions }, 120000);
}
