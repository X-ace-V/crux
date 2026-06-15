/**
 * Client-side mirror of the backend's loopback/private host detection
 * (services/mcp/mcpAuth.ts → isMachineBoundCustomMCP). Used only to drive a
 * live "this looks local" hint in the custom-MCP form — the backend remains the
 * authoritative classifier and will force local-only regardless of what the
 * user picks here.
 */

/** Extract a lowercased hostname from a possibly scheme-less URL string. */
const extractHost = (rawUrl: string): string | null => {
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  try {
    const hasScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed);
    const host = new URL(hasScheme ? trimmed : `http://${trimmed}`).hostname.toLowerCase();
    return host || null;
  } catch {
    return null;
  }
};

/** True for loopback, link-local, private-LAN, and *.local / *.localhost hosts. */
export const urlLooksLocal = (rawUrl: string): boolean => {
  const host = extractHost(rawUrl);
  if (!host) return false;
  if (host === 'localhost' || host.endsWith('.localhost')) return true;
  if (host.endsWith('.local')) return true;
  if (host === '0.0.0.0') return true;
  if (/^127\./.test(host)) return true;
  if (/^10\./.test(host)) return true;
  if (/^192\.168\./.test(host)) return true;
  if (/^172\.(1[6-9]|2\d|3[01])\./.test(host)) return true;
  if (/^169\.254\./.test(host)) return true;
  if (host === '::1' || host === '::') return true;
  if (/^f[cd][0-9a-f]{2}:/i.test(host)) return true;
  if (/^fe80:/i.test(host)) return true;
  return false;
};
