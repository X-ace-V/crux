# OpenCode Browser Control Extension

Chrome extension that allows the AI agent to control your browser with your existing logged-in sessions.

## Installation

1. Open Chrome and go to `chrome://extensions/`
2. Enable "Developer mode" (toggle in top-right)
3. Click "Load unpacked"
4. Select the `browser-extension` folder

## Usage

1. Start the backend server (`npm run dev` in the backend folder)
2. The extension will automatically connect to `ws://localhost:3001`
3. Click the extension icon to see connection status
4. The AI agent can now control your browser using the 25 browser tools

## Connection Status

- **Connected** (green dot): Ready to receive commands
- **Disconnected** (red dot): Backend not running or connection lost
- **Connecting** (yellow dot): Attempting to connect

## How It Works

```
AI Agent → browser-mcp tools → WebSocket (3001) → Extension → Your Browser
```

1. Agent calls browser tools (e.g., `browser_click(ref="e5")`)
2. Tool sends command via WebSocket to the extension
3. Extension executes the action in your browser
4. Result is sent back to the agent

## Files

- `manifest.json` - Extension configuration (Manifest V3)
- `background.js` - Service worker that maintains WebSocket connection
- `content.js` - Injected into pages to handle DOM manipulation
- `snapshot.js` - ARIA accessibility tree generator for element refs
- `popup.html` - Extension popup showing connection status

## Supported Tools

All 25 browser tools are supported:

| Tool | Description |
|------|-------------|
| browser_navigate | Navigate to URL |
| browser_snapshot | Get ARIA tree with refs |
| browser_click | Click element |
| browser_type | Type text into input |
| browser_keyboard | Send keyboard shortcuts |
| browser_scroll | Scroll page/element |
| browser_screenshot | Capture screenshot |
| browser_evaluate | Run JavaScript |
| browser_pages | List/close pages |
| browser_wait | Wait for conditions |
| browser_hover | Hover over element |
| browser_select | Select dropdown option |
| browser_drag | Drag and drop |
| browser_get_text | Get element text |
| browser_is_visible | Check visibility |
| browser_is_enabled | Check if enabled |
| browser_is_checked | Check checkbox state |
| browser_iframe | Enter/exit iframe |
| browser_tabs | Manage tabs |
| browser_canvas_type | Type in canvas apps |
| browser_highlight | Toggle highlight glow |
| browser_sequence | Execute action sequence |
| browser_script | Execute workflow script |
| browser_batch_actions | (Limited in extension mode) |
| browser_file_upload | (Not supported in extension mode) |

## Troubleshooting

### Extension shows "Disconnected"
- Make sure the backend server is running
- Check that port 3001 is not blocked
- Click "Connect" button in the popup

### Actions not working
- Make sure you're on an HTTP/HTTPS page (not chrome:// pages)
- Run `browser_snapshot` first to get element refs
- Check the browser console for errors

### Cross-origin issues
- Some iframes block cross-origin access
- Some pages have strict CSP that may block the snapshot script
