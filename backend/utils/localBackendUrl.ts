// utils/localBackendUrl.ts
// Resolves this backend's loopback URL, used for OAuth redirect URIs.

export const getLocalBackendUrl = (): string => {
  const port =
    process.env.CRUX_BACKEND_PORT
    || process.env.PORT
    || '3000';
  return `http://localhost:${port}`;
};
