// utils/screenshotCache.ts
// MCP proxy writes screenshots here, agentEventListener reads them on tool
// completion. Needed because the OpenCode SDK strips image content from
// part.state.output — the text half of the MCP response survives intact, so
// the proxy embeds the cache id there and the event listener looks it up by
// id instead of guessing at "latest" (which races when the agent fires two
// screenshots before the first completion event is processed).
const screenshotStore = new Map<string, { base64: string; mimeType: string; timestamp: number }>();

const MAX_AGE_MS = 2 * 60 * 1000;

const evictExpired = (now: number): void => {
  for (const [key, entry] of screenshotStore) {
    if (now - entry.timestamp > MAX_AGE_MS) screenshotStore.delete(key);
  }
};

export function cacheScreenshot(base64: string, mimeType: string = 'image/jpeg'): string {
  const now = Date.now();
  evictExpired(now);

  const id = `ss-${now}-${Math.random().toString(36).slice(2, 8)}`;
  screenshotStore.set(id, { base64, mimeType, timestamp: now });
  return id;
}

/** Look up + remove a screenshot by its cache id. Returns undefined if the
 *  id is missing or expired. Use this when the caller knows which screenshot
 *  belongs to the tool call being handled (correlation path). */
export function popScreenshotById(id: string): { base64: string; mimeType: string; id: string } | undefined {
  evictExpired(Date.now());
  const entry = screenshotStore.get(id);
  if (!entry) return undefined;
  screenshotStore.delete(id);
  return { base64: entry.base64, mimeType: entry.mimeType, id };
}

/** Legacy fallback — returns the most recently cached screenshot. Only call
 *  this after popScreenshotById has missed; correlation-by-id is safer when
 *  the agent fires multiple screenshots in quick succession. */
export function popLatestScreenshot(): { base64: string; mimeType: string; id: string } | undefined {
  evictExpired(Date.now());
  let latest: { key: string; entry: { base64: string; mimeType: string; timestamp: number } } | undefined;
  for (const [key, entry] of screenshotStore) {
    if (!latest || entry.timestamp > latest.entry.timestamp) {
      latest = { key, entry };
    }
  }
  if (latest) {
    screenshotStore.delete(latest.key);
    return { base64: latest.entry.base64, mimeType: latest.entry.mimeType, id: latest.key };
  }
  return undefined;
}

/** True when a tool call is a Chrome screenshot — the bare name, a prefixed
 *  variant (`chrome-browser_chrome_screenshot`, `mcp_…`), or `chrome_computer`
 *  with action='screenshot'. Keep in sync with chromeBridgeProxy's gate. */
export function isScreenshotTool(toolName: unknown, toolInput?: unknown): boolean {
  if (typeof toolName !== 'string') return false;
  const computerAction = toolName.includes('chrome_computer')
    ? (toolInput as any)?.action
    : undefined;
  return toolName.includes('chrome_screenshot') || computerAction === 'screenshot';
}

/** Pull the screenshot cache id the proxy embeds in the tool's text output.
 *  The proxy embeds `cacheId` in the text half of the MCP response because
 *  OpenCode strips image content but keeps text. Tolerates the shapes OpenCode
 *  hands us — a raw JSON string, a parsed object, or a content-array. */
export function extractScreenshotCacheId(toolOutput: unknown): string | null {
  if (!toolOutput) return null;

  if (typeof toolOutput === 'object') {
    const direct = (toolOutput as any).cacheId;
    if (typeof direct === 'string' && direct.length > 0) return direct;
    const content = (toolOutput as any).content;
    if (Array.isArray(content)) {
      for (const item of content) {
        if (item?.type === 'text' && typeof item.text === 'string') {
          try {
            const parsed = JSON.parse(item.text);
            if (typeof parsed?.cacheId === 'string') return parsed.cacheId;
          } catch { /* not JSON */ }
        }
      }
    }
  }

  if (typeof toolOutput === 'string' && toolOutput.length > 0) {
    try {
      const parsed = JSON.parse(toolOutput);
      if (typeof parsed?.cacheId === 'string') return parsed.cacheId;
      if (Array.isArray(parsed?.content)) {
        for (const item of parsed.content) {
          if (item?.type === 'text' && typeof item.text === 'string') {
            try {
              const inner = JSON.parse(item.text);
              if (typeof inner?.cacheId === 'string') return inner.cacheId;
            } catch { /* not JSON */ }
          }
        }
      }
    } catch { /* not JSON */ }
  }

  return null;
}

/** For a COMPLETED Chrome screenshot tool, return the cached image bytes —
 *  correlated by the embedded cacheId, falling back to the most recent. Null
 *  when the tool isn't a screenshot or nothing was cached. Both the desktop
 *  (messageHandlers) and extension (extensionEventListener) listeners use this. */
export function popScreenshotForCompletedTool(
  toolName: unknown,
  toolInput: unknown,
  toolOutput: unknown,
): { base64: string; mimeType: string } | null {
  if (!isScreenshotTool(toolName, toolInput)) return null;
  const cacheId = extractScreenshotCacheId(toolOutput);
  const cached = cacheId
    ? popScreenshotById(cacheId) ?? popLatestScreenshot()
    : popLatestScreenshot();
  return cached ? { base64: cached.base64, mimeType: cached.mimeType } : null;
}
