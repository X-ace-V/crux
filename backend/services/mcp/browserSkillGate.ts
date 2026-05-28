// services/mcp/browserSkillGate.ts
// File-backed flag read by the OpenCode child plugin at tool-call time.

import fs from 'fs';
import os from 'os';
import path from 'path';

const gatePath = (spawnSessionId: string): string =>
  path.join(os.tmpdir(), `crux-browser-mcp-${spawnSessionId}.json`);

export const enableBrowserSkillsForSession = (spawnSessionId: string): void => {
  if (!spawnSessionId) return;
  fs.writeFileSync(gatePath(spawnSessionId), JSON.stringify({ enabled: true, updatedAt: Date.now() }), 'utf-8');
};

export const disableBrowserSkillsForSession = (spawnSessionId: string): void => {
  if (!spawnSessionId) return;
  try {
    fs.rmSync(gatePath(spawnSessionId), { force: true });
  } catch {
    // best effort
  }
};

export const browserSkillsEnabledForCurrentProcess = (): boolean => {
  const spawnSessionId = process.env.CRUX_SESSION_ID || '';
  if (!spawnSessionId) return false;
  return fs.existsSync(gatePath(spawnSessionId));
};
