// Smoke: packaged native-host registration covers installed Chromium-family browsers, and the
// boot-time bridge kill only kills a bridge process, never an unrelated program on the port.
// Runs under a scratch HOME so the real ~/Library manifests are never touched.
import { execFileSync, spawn, type ChildProcess } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'crux-smoke-home-'));
process.env.HOME = home;
process.env.CRUX_DATA_DIR = path.join(home, 'data');

let failed = 0;
const check = (name: string, cond: boolean) => {
  console.log(`${cond ? '✓' : '✗ FAIL'} ${name}`);
  if (!cond) failed++;
};

// Starts a node listener whose command line is `node <script>`; resolves with its port.
const listen = (script: string): Promise<{ child: ChildProcess; port: number }> => {
  fs.writeFileSync(script, "const s=require('net').createServer().listen(0,'127.0.0.1',()=>console.log(s.address().port));");
  const child = spawn(process.execPath, [script], { stdio: ['ignore', 'pipe', 'ignore'] });
  return new Promise((resolve) => child.stdout!.once('data', (d) => resolve({ child, port: Number(String(d).trim()) })));
};
const alive = (child: ChildProcess) => child.exitCode === null && child.signalCode === null;

const main = async () => {
  if (os.homedir() !== home) throw new Error('scratch HOME not in effect; refusing to touch real browser dirs');
  const bridge = await import('../services/mcp/chromeBridge.js');

  if (process.platform === 'darwin') {
    const support = path.join(home, 'Library', 'Application Support');
    fs.mkdirSync(path.join(support, 'BraveSoftware', 'Brave-Browser'), { recursive: true });
    await bridge.registerPackagedHost('/Applications/Crux.app/host.sh');
    const read = (dir: string) => JSON.parse(fs.readFileSync(path.join(support, dir, 'NativeMessagingHosts', 'com.chromemcp.nativehost.json'), 'utf8'));
    check('chrome manifest written', read('Google/Chrome').path === '/Applications/Crux.app/host.sh');
    check('brave (installed) manifest written', read('BraveSoftware/Brave-Browser').path === '/Applications/Crux.app/host.sh');
    check('edge (not installed) skipped', !fs.existsSync(path.join(support, 'Microsoft Edge')));
    check('manifest allows both extension ids', read('Google/Chrome').allowed_origins.length === 2);
  }

  check('bridge command lines recognised', bridge.isBridgeCommand('/x/Crux.app/Contents/MacOS/Crux /x/backend/chrome-native-host.cjs') && bridge.isBridgeCommand('node /x/node_modules/mcp-chrome-bridge/dist/index.js'));
  const other = await listen(path.join(home, 'some-other-server.cjs'));
  await bridge.killBridgeProcess(other.port);
  await new Promise((r) => setTimeout(r, 300));
  check('unrelated program on the port is not killed', alive(other.child));
  other.child.kill();
  const fake = await listen(path.join(home, 'chrome-native-host.cjs'));
  await bridge.killBridgeProcess(fake.port);
  await new Promise((r) => setTimeout(r, 300));
  check('bridge process on the port is killed', !alive(fake.child));

  // Packaged host bundle: the perf-trace tool fails with a clear message, not "Cannot find module".
  const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
  execFileSync(process.execPath, [path.join(root, 'esbuild.chrome-host.cjs')], { cwd: root, stdio: 'ignore' });
  const hostBundle = fs.readFileSync(path.join(root, 'dist-local', 'chrome-native-host.cjs'), 'utf8');
  check('host bundle: perf-trace stub with a clear error, no missing ./trace-analyzer.js', hostBundle.includes('Performance trace analysis is not available') && !hostBundle.includes('trace-analyzer.js'));

  fs.rmSync(home, { recursive: true, force: true });
  if (failed) { console.error(`${failed} chrome-bridge check(s) failed`); process.exit(1); }
  console.log('all chrome-bridge checks passed');
  process.exit(0);
};

main().catch((err) => { console.error(err); process.exit(1); });
