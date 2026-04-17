// lib/backendHealth.ts
// Non-throwing health probe used by BackendStatusContext. Wraps
// discoverLocalPort so the whole "is the desktop app running" question
// resolves to a boolean the UI can render against, instead of forcing
// every call site to catch "Crux desktop app is not running" throws.

import { discoverLocalPort } from './constants';

export const probeBackendHealth = async (): Promise<boolean> => {
  const port = await discoverLocalPort();
  return port !== null;
};
