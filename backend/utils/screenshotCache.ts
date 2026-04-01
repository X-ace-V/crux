// utils/screenshotCache.ts
// MCP proxy writes screenshots here, agentEventListener reads them on tool completion.
// Needed because the OpenCode SDK strips image content from part.state.output.
const screenshotStore = new Map<string, { base64: string; mimeType: string; timestamp: number }>();

const MAX_AGE_MS = 2 * 60 * 1000;

export function cacheScreenshot(base64: string, mimeType: string = 'image/jpeg'): string {
  const now = Date.now();
  for (const [key, entry] of screenshotStore) {
    if (now - entry.timestamp > MAX_AGE_MS) screenshotStore.delete(key);
  }

  const id = `ss-${now}-${Math.random().toString(36).slice(2, 8)}`;
  screenshotStore.set(id, { base64, mimeType, timestamp: now });
  return id;
}

export function popLatestScreenshot(): { base64: string; mimeType: string; id: string } | undefined {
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
