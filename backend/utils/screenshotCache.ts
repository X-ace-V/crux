// utils/screenshotCache.ts
// Temporary in-memory cache for screenshot base64 data.
// The MCP proxy stores screenshots here after intercepting the bridge response.
// The agentEventListener reads from here when the tool completes, since
// the OpenCode SDK strips image content from part.state.output.

const cache = new Map<string, { base64: string; mimeType: string; timestamp: number }>();

// Auto-cleanup entries older than 2 minutes
const MAX_AGE_MS = 2 * 60 * 1000;

export function cacheScreenshot(base64: string, mimeType: string = 'image/jpeg'): string {
  // Clean up old entries
  const now = Date.now();
  for (const [key, entry] of cache) {
    if (now - entry.timestamp > MAX_AGE_MS) cache.delete(key);
  }

  // Use a simple incrementing key (proxy and listener run in same process)
  const id = `ss-${now}-${Math.random().toString(36).slice(2, 8)}`;
  cache.set(id, { base64, mimeType, timestamp: now });
  return id;
}

/** Pop the most recent screenshot from cache */
export function popLatestScreenshot(): { base64: string; mimeType: string; id: string } | undefined {
  let latest: { key: string; entry: { base64: string; mimeType: string; timestamp: number } } | undefined;
  for (const [key, entry] of cache) {
    if (!latest || entry.timestamp > latest.entry.timestamp) {
      latest = { key, entry };
    }
  }
  if (latest) {
    cache.delete(latest.key);
    return { base64: latest.entry.base64, mimeType: latest.entry.mimeType, id: latest.key };
  }
  return undefined;
}
