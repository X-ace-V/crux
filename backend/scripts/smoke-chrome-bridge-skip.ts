// Smoke: with CRUX_SKIP_CHROME_BRIDGE=1 a dev backend's boot step writes no native-host manifest
// and never looks for a bridge to kill. Scratch HOME, and lsof/ps are stubs on PATH that only log,
// so even a broken switch can't touch the real browsers or the real bridge on :12306.
import fs from 'fs';
import http from 'http';
import os from 'os';
import path from 'path';

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'crux-smoke-skip-'));
process.env.HOME = home;
process.env.CRUX_DATA_DIR = path.join(home, 'data');
process.env.CRUX_SKIP_CHROME_BRIDGE = '1';
const bin = path.join(home, 'bin');
const calls = path.join(home, 'calls.log');
fs.mkdirSync(bin);
for (const tool of ['lsof', 'ps']) fs.writeFileSync(path.join(bin, tool), `#!/bin/sh\necho ${tool} >> "${calls}"\n`, { mode: 0o755 });
process.env.PATH = `${bin}${path.delimiter}${process.env.PATH}`;

const main = async () => {
  if (os.homedir() !== home) throw new Error('scratch HOME not in effect; refusing to touch real browser dirs');
  if (process.platform === 'win32') { console.log('skip-switch smoke: posix only, skipped'); process.exit(0); }
  // Make the kill path reachable: something healthy on the bridge port (unless a real bridge already is).
  const { CHROME_BRIDGE_PORT } = await import('../config.js');
  const fake = http.createServer((_q, r) => r.end('ok'));
  await new Promise<void>((resolve) => fake.once('error', () => resolve()).listen(CHROME_BRIDGE_PORT, '127.0.0.1', () => resolve()));

  const bridge = await import('../services/mcp/chromeBridge.js');
  await bridge.startChromeBridge();
  fake.close();

  const written = fs.readdirSync(home, { recursive: true }).map(String).filter((p) => p.includes('NativeMessagingHosts'));
  const ok = [
    ['no native-host manifest written', written.length === 0],
    ['no bridge lookup/kill attempted', !fs.existsSync(calls)],
  ] as const;
  for (const [name, cond] of ok) console.log(`${cond ? '✓' : '✗ FAIL'} ${name}`);
  fs.rmSync(home, { recursive: true, force: true });
  if (ok.some(([, c]) => !c)) { console.error('chrome-bridge skip check(s) failed'); process.exit(1); }
  console.log('all chrome-bridge skip checks passed');
  process.exit(0);
};

main().catch((err) => { console.error(err); process.exit(1); });
