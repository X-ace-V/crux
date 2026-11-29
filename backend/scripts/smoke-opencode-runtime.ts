// scripts/smoke-opencode-runtime.ts
// The private opencode runtime imports the shared ~/.local/share/opencode logins only
// when upgrading an existing Crux install, never on a brand-new one:
//   npx tsx scripts/smoke-opencode-runtime.ts
// Runs against throwaway temp dirs; never touches the real Crux or opencode data.

import fs from 'fs';
import os from 'os';
import path from 'path';
import { execFileSync } from 'child_process';
import { fileURLToPath } from 'url';

const self = fileURLToPath(import.meta.url);

// Child: one boot of the runtime module against the dirs the parent set up.
if (process.env.SMOKE_RUNTIME_CHILD) {
  const { getOpencodeAuthJsonPath } = await import('../services/session/opencodeRuntime.js');
  console.log(fs.existsSync(getOpencodeAuthJsonPath()) ? 'copied' : 'absent');
  process.exit(0);
}

const tmp = (label: string) => fs.mkdtempSync(path.join(os.tmpdir(), `crux-smoke-${label}-`));
let failed = 0;
const check = (name: string, cond: boolean) => {
  console.log(`${cond ? '✓' : '✗ FAIL'} ${name}`);
  if (!cond) failed++;
};

const boot = (withCruxUser: boolean): string => {
  const dataDir = tmp('data');
  const xdgData = tmp('xdg');
  fs.mkdirSync(path.join(xdgData, 'opencode'));
  fs.writeFileSync(path.join(xdgData, 'opencode', 'auth.json'), '{"anthropic":{"type":"api","key":"global-cli-key"}}');
  if (withCruxUser) {
    fs.mkdirSync(path.join(dataDir, 'local'));
    fs.writeFileSync(path.join(dataDir, 'local', 'crux.db'), '');
  }
  return execFileSync(process.execPath, [...process.execArgv, self], {
    env: { ...process.env, SMOKE_RUNTIME_CHILD: '1', CRUX_DATA_DIR: dataDir, XDG_DATA_HOME: xdgData },
    encoding: 'utf8',
  }).trim().split('\n').pop() || '';
};

check('new install does not copy the global opencode auth.json', boot(false) === 'absent');
check('upgrade of an existing Crux install migrates auth.json', boot(true) === 'copied');

if (failed) {
  console.error(`${failed} check(s) failed`);
  process.exit(1);
}
console.log('opencode runtime smoke passed');
