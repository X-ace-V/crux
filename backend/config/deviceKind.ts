// config/deviceKind.ts
// Which physical device a LOCAL-runtime backend is running on. Orthogonal to
// CRUX_RUNTIME: both the Electron desktop backend and the self-hosted cloud
// container run with CRUX_RUNTIME=local (same SQLite, same opencode, same
// bridge consumer) — the device kind only changes:
//
//   'desktop' — Electron-spawned on the user's PC. Has the Chrome-extension
//               browser bridge, tray/IPC, safeStorage-provided ENCRYPTION_KEY.
//               This is the default so every existing install keeps behaving
//               exactly as before.
//
//   'cloud'   — headless container on the user's own Linux VPS (Docker image).
//               No browser bridge, no Electron. Pairs with hosted via a
//               one-time code (services/cloud/cloudBootstrap.ts) and stays
//               subscribed to the channels bridge 24/7 so Telegram/Discord/
//               WhatsApp keep working when the PC is off.
//
// Hosted never reads this — it learns a subscriber's kind from the `device`
// claim in the JWT (auth/jwtKeys.ts), which is authoritative.

export type DeviceKind = 'desktop' | 'cloud';

export const getDeviceKind = (): DeviceKind => {
  return process.env.CRUX_DEVICE_KIND === 'cloud' ? 'cloud' : 'desktop';
};

export const isCloudDevice = (): boolean => getDeviceKind() === 'cloud';

// Display labels used anywhere a device kind is shown to the user in a chat
// channel (merged /projects and /sessions menus, /agent confirmations, the
// failover + back-online notices). Single source so the emoji stay consistent.
export const DEVICE_LABELS: Record<DeviceKind, string> = {
  desktop: '🖥 Desktop',
  cloud: '☁️ Cloud',
};
