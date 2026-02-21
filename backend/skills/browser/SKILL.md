---
name: browser
description: Browser automation via MCP tools. Use these tools for ANY web task - navigating sites, clicking, typing, filling forms, taking screenshots, or extracting data. This is the ONLY way to control the browser.
---

# Browser Automation

Browser automation using MCP tools. Use these tools directly for all web automation tasks.

## CRITICAL: No Shell Commands for Browser

**NEVER use bash/shell commands to open browsers or URLs.** This includes:

- `open` (macOS)
- `xdg-open` (Linux)
- `start` (Windows)
- Python `subprocess`, `webbrowser`, or similar

Shell commands open the user's **default browser** (Safari, Arc, Firefox, etc.), not the automation-controlled Chrome instance. You CANNOT interact with pages opened via shell commands.

**ALL browser automation MUST use the browser_* MCP tools.**

## Tools Available

**browser_navigate(url, page_name?)** - Navigate to a URL
- url: The URL to visit (e.g., "google.com" or "https://example.com")
- page_name: Optional name for the page (default: "main")
- **Returns a snapshot automatically** so you see the page content

**browser_snapshot(page_name?, interactive_only?, max_elements?)** - Get the page's accessibility tree
- Returns YAML with element refs like [ref=e5]
- Use these refs with browser_click and browser_type
- **interactive_only=true**: Show only clickable/typeable elements (recommended!)
- Default max_elements is 300

**browser_click(ref?, selector?, x?, y?, position?, button?, click_count?, page_name?)** - Click on the page
- ref: Element ref from browser_snapshot (e.g., "e5") - **PREFERRED**
- selector: CSS selector (e.g., "button.submit")
- x, y: Pixel coordinates
- position: "center" or "center-lower" for viewport clicks
- button: "left", "right", or "middle"
- click_count: 1 for single, 2 for double-click

**browser_type(ref?, selector?, text, press_enter?, page_name?)** - Type into an input
- ref: Element ref from browser_snapshot (preferred)
- selector: CSS selector as fallback
- text: The text to type
- press_enter: Set to true to press Enter after typing

**browser_keyboard(action, key?, text?, typing_delay?, page_name?)** - Send keyboard input
- action: "press" for key combo, "type" for text character by character
- key: Special key like "Enter", "Tab", "Escape", or combos like "Control+a", "Meta+v"
- text: Text to type (for action="type")
- **USE THIS for complex editors** like Google Docs, rich text editors, etc.

**browser_scroll(direction?, amount?, ref?, selector?, position?, page_name?)** - Scroll the page
- direction: "up", "down", "left", "right"
- amount: Pixels to scroll (default: 500)
- ref/selector: Scroll element into view
- position: "top" or "bottom" to scroll to extremes

**browser_screenshot(page_name?, full_page?)** - Take a screenshot
- Returns the image for visual inspection
- full_page: Set to true for full scrollable page

**browser_evaluate(script, page_name?)** - Run custom JavaScript
- script: Plain JavaScript code (no TypeScript)
- Returns the result of the script

**browser_pages(action, page_name?)** - Manage pages
- action: "list" to see all pages, "close" to close a page

**browser_wait(condition, selector?, timeout?, page_name?)** - Wait for conditions
- condition: "selector", "hidden", "navigation", "network_idle", "timeout", "function"
- selector: CSS selector (for selector/hidden conditions)
- script: JS expression that returns true when ready (for function condition)
- timeout: Milliseconds to wait (default: 30000)

**browser_hover(ref?, selector?, x?, y?, page_name?)** - Hover over element
- Triggers hover states, dropdowns, tooltips

**browser_select(ref?, selector?, value?, label?, index?, page_name?)** - Select dropdown option
- Native <select> elements require this - browser_click won't work

**browser_file_upload(ref?, selector?, files, page_name?)** - Upload files
- files: Array of absolute file paths

**browser_drag(source_ref?, source_x?, target_ref?, target_x?, ...)** - Drag and drop
- Specify source and target by ref, selector, or x/y coordinates

**browser_get_text(ref?, selector?, page_name?)** - Get element text/value
- Faster than snapshot when you just need one element's text

**browser_is_visible/browser_is_enabled/browser_is_checked** - Check element state
- Returns true/false for visibility, enabled state, or checkbox state

**browser_iframe(action, ref?, selector?, page_name?)** - Handle iframes
- action: "enter" to switch into iframe, "exit" to return to main page

**browser_tabs(action, index?, timeout?, page_name?)** - Manage tabs
- action: "list", "switch", "close", "wait_for_new"
- Handle popups and new windows

**browser_canvas_type(text, position?, page_name?)** - Type in canvas apps
- For Google Docs, Sheets, Figma - apps without standard inputs
- position: "start" (jumps to beginning) or "current"

**browser_script(actions, page_name?)** - Execute workflow in ONE call (5-10x faster!)
- Actions: goto, waitForLoad, waitForSelector, waitForNavigation, findAndFill, findAndClick, fillByRef, clickByRef, snapshot, screenshot, keyboard, evaluate
- Auto-returns snapshot at end

**browser_batch_actions(urls, extractScript, waitForSelector?, page_name?)** - Extract data from multiple URLs
- Max 20 URLs per call
- Returns structured JSON data

**browser_highlight(enabled, page_name?)** - Toggle visual highlight on tab
- Shows color-cycling glow border when automation is active

## Standard Workflow

1. **Navigate** to the target URL
2. **Snapshot** to see interactive elements with refs
3. **Interact** using refs (click, type)
4. **Snapshot again** to verify changes
5. **Repeat** as needed

### Example: Google Search

```
# Step 1: Navigate
browser_navigate(url="google.com")
# Returns snapshot automatically

# Step 2: Look at the snapshot to find the search box ref
# Example snapshot shows: searchbox "Search" [ref=e3]

# Step 3: Type into search box
browser_type(ref="e3", text="cute cats", press_enter=true)

# Step 4: Wait for results and snapshot
browser_wait(condition="navigation")
browser_snapshot()
```

### Example: Login Flow

```
# Step 1: Navigate to login page
browser_navigate(url="example.com/login")

# Step 2: Find email and password fields from snapshot
# textbox "Email" [ref=e5]
# textbox "Password" [ref=e8]
# button "Sign In" [ref=e12]

# Step 3: Fill in credentials
browser_type(ref="e5", text="user@example.com")
browser_type(ref="e8", text="mypassword")
browser_click(ref="e12")

# Step 4: Verify login succeeded
browser_wait(condition="navigation")
browser_snapshot()
```

### Example: Google Docs (Complex Editor)

For Google Docs/Sheets/Slides, use browser_keyboard:

```
# Navigate directly to create new doc
browser_navigate(url="docs.google.com/document/create")

# Click to focus the editor area
browser_click(position="center-lower")

# Type using keyboard (NOT browser_type)
browser_keyboard(action="type", text="Hello, this is my document")
browser_keyboard(action="press", key="Enter")
browser_keyboard(action="type", text="Second paragraph")

# Take screenshot to verify
browser_screenshot()
```

### Example: Fast Workflow with browser_script

```
# Complete login in ONE call - 5-10x faster!
browser_script(actions=[
  {"action": "goto", "url": "example.com/login"},
  {"action": "waitForLoad"},
  {"action": "findAndFill", "selector": "input[type='email']", "text": "user@example.com"},
  {"action": "findAndFill", "selector": "input[type='password']", "text": "secret"},
  {"action": "findAndClick", "selector": "button[type='submit']"},
  {"action": "waitForNavigation"}
])
# Auto-returns snapshot at end
```

## CRITICAL: Verification After Every Action

**After EVERY action, verify it succeeded before proceeding:**

1. **After Navigate** → Check the returned snapshot for expected content
2. **After Click** → Take snapshot to confirm expected change
3. **After Type** → Take snapshot to verify text was entered
4. **After Form Submit** → Wait for navigation, then snapshot

**Why this matters:**
- Pages change dynamically - refs become stale
- Actions can fail silently (overlays, loading states)
- Verification tells you WHEN to proceed vs retry

## Error Recovery

When actions fail, the error message will tell you what to do:

| Error | What it means | What to do |
|-------|--------------|------------|
| "Element blocked by overlay" | Modal/popup covering element | Find close button, press Escape, or click outside |
| "Element not found" | Page changed, ref is stale | Run browser_snapshot() to get updated refs |
| "Multiple elements match" | Selector too broad | Use more specific ref from snapshot |
| "Element not visible" | Element exists but hidden | Scroll into view or wait for it to appear |
| "Page closed" | Tab was closed | Use browser_pages(action="list") to find pages |

**Never give up on first failure.** Take a snapshot, understand what happened, then adapt.

## Understanding Refs

Refs like [ref=e5] are temporary identifiers assigned to elements in a snapshot.

**Important:**
- Refs are ONLY valid for the most recent snapshot
- After any interaction (click, type, navigation), refs may become stale
- Always take a fresh snapshot if your action changes the page
- Use refs over selectors when possible - they're more reliable

**Reading the snapshot:**

```yaml
- button "Submit" [ref=e5] [cursor=pointer]
- textbox "Email" [ref=e8]
  - "user@example.com"
- link "Forgot Password?" [ref=e12]
  - /url: "https://example.com/forgot"
```

- `button`, `textbox`, `link` = element role
- `"Submit"`, `"Email"` = accessible name
- `[ref=e5]` = ref to use with browser_click/type
- `[cursor=pointer]` = clickable indicator
- `[offscreen]` = element not visible in viewport

## Login Pages

When you encounter a login page (Google Sign-In, OAuth screens, etc.):

1. **Do NOT say you cannot log in**
2. **Take a screenshot** to show the user the login page
3. **Ask the user to log in manually**: "I've reached a login page. Please log in to your account in the browser window, then let me know when you're done."
4. **Wait for user confirmation**
5. **Take another snapshot** to verify you're past the login
6. **Continue with the original task**

This is essential because:
- Users expect to authenticate themselves for security
- Many services require human verification (CAPTCHAs, 2FA)
- The browser maintains their logged-in session for future use

## Tips for Efficiency

1. **Navigate returns snapshot** - no need to call browser_snapshot immediately after
2. **Use press_enter=true** for search boxes to submit without finding the button
3. **Use interactive_only=true** (default) to reduce snapshot size
4. **Use browser_keyboard for complex editors** that don't have simple input refs
5. **Check for overlays first** if clicks aren't working - dismiss modals/popups
6. **Use browser_script for multi-step workflows** - it's 5-10x faster than individual tools
7. **Use browser_batch_actions to scrape multiple pages** in one call
