// utils/localBackendUrl.ts
// Resolves the LOCAL backend URL — used only when the callback target must
// be the user's own machine (e.g. BYOK Google OAuth, where the token
// exchange needs the user-supplied client_secret that lives in local SQLite).
//
// This is intentionally separate from getPublicBackendUrl(): on local
// runtime that one returns the *hosted* Render URL because most webhook-
// style endpoints (channel webhooks, hosted OAuth callbacks) terminate on
// hosted. BYOK is the exception — the callback can't go to hosted because
// hosted doesn't know the user's OAuth client_secret.

export const getLocalBackendUrl = (): string => {
  const port =
    process.env.CRUX_BACKEND_PORT
    || process.env.PORT
    || '3000';
  return `http://localhost:${port}`;
};
