// utils/authPages.ts
// Result page for OAuth callbacks served by the local backend.

// Query values may arrive as arrays (`?error=a&error=b`): take the first, never throw.
const escapeHtml = (v: unknown): string =>
  String((Array.isArray(v) ? v[0] : v) ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));

// Self-contained page the local backend serves straight from an OAuth callback,
// so the browser never leaves the machine (no hosted /auth/callback).
export const authResultPage = (status: 'success' | 'error', message?: unknown): string => {
  const title = status === 'success' ? 'Connected' : 'Connection failed';
  const body = status === 'success'
    ? 'Connected. You can close this tab and return to Crux.'
    : `Something went wrong${message ? `: ${escapeHtml(message)}` : '.'} Close this tab and try again in Crux.`;
  return `<!doctype html><html><head><meta charset="utf-8"><title>${title}</title></head>`
    + `<body style="font-family:system-ui,sans-serif;max-width:32rem;margin:4rem auto;padding:0 1rem">`
    + `<h1>${title}</h1><p>${body}</p></body></html>`;
};
