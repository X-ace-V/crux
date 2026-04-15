// server.ts
// Compatibility shim for any deploy script still pointing at the original
// entry path (Render/Railway start commands, scripts that reference
// `dist/server.js`). Forwards to the renamed `server-hosted.ts`.
//
// New deployments should reference `server-hosted.ts` directly. This shim
// can be deleted once nothing external still calls into it.

import './server-hosted.js';
