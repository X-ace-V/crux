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
