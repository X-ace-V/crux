// utils/publicBackendUrl.ts
// Resolves the public-internet URL where this backend's OAuth callbacks
// (and other webhook-style endpoints) can be reached. Used wherever we
// build a redirect_uri / callback_url that has to be reachable by an
// external OAuth provider's user-agent.
//
// Two runtimes set this differently:
//
//   • Hosted (Render) — sets BACKEND_URL=https://api.crux.org.in directly.
//   • Local Electron-bundled — Electron's spawner passes CRUX_HOSTED_URL
//     (see frontend/electron/backend-spawner.js); BACKEND_URL is intentionally
//     left unset because the local backend's *own* port is dynamic and not
//     publicly reachable. OAuth callbacks must still resolve to the hosted
//     backend's URL since that's the only process registering the callback
//     routes.
//
// Falling back to http://localhost:3000 as a last resort matches the
// historical default and keeps single-process dev mode working.

export const getPublicBackendUrl = (): string =>
  process.env.BACKEND_URL || process.env.CRUX_HOSTED_URL || 'http://localhost:3000';
