// scripts/rebuild-native.cjs
// Fetches better-sqlite3 prebuilt binaries for every platform we ship,
// matched to Electron's Node ABI, using prebuild-install (no electron-rebuild,
// see commit history). better-sqlite3 12.x publishes no prebuilds past
// Electron 42 (ABI 146), so when none exists we compile with node-gyp against
// Electron's headers. That needs a native toolchain and only works for the
// host platform: the release workflow builds each OS on its own runner.
//
// Two outputs:
//   1. Host platform — installed in-place in the backend's node_modules so
//      `mac.extraResources` (and dev runs) pick up the correct binary.
//   2. win32-x64 — staged into `desktop/native-staging/win32-x64/better-sqlite3/`
//      and wired into `win.extraResources`. This lets us cut a Windows
//      installer from a macOS build host without shipping a darwin .node.
//
// If you add another target (e.g. darwin-x64 for Intel Macs), add a
// `installNative(stage(...), platform, arch)` call below and a matching
// `extraResources` entry under the platform key in package.json.

const path = require('path');
const fs = require('fs');
const { spawnSync } = require('child_process');

const sourceDir = path.resolve(
  __dirname,
  '..',
  '..',
  'backend',
  'node_modules',
  'better-sqlite3',
);

if (!fs.existsSync(sourceDir)) {
  console.error(`[rebuild-native] better-sqlite3 not found at ${sourceDir}`);
  process.exit(1);
}

const electronVersion = require('electron/package.json').version;

function installNative(cwd, platform, arch) {
  const label = platform && arch ? `${platform}-${arch}` : `host (${process.platform}-${process.arch})`;
  console.log(`[rebuild-native] fetching ${label} binary into ${cwd}`);

  const args = [
    '--yes',
    '--package=prebuild-install',
    'prebuild-install',
    '--runtime=electron',
    `--target=${electronVersion}`,
  ];
  if (platform) args.push(`--platform=${platform}`);
  if (arch) args.push(`--arch=${arch}`);

  if (spawnSync('npx', args, { cwd, stdio: 'inherit', shell: true }).status === 0) return;

  const targetPlatform = platform || process.platform;
  const targetArch = arch || process.arch;
  if (targetPlatform !== process.platform || targetArch !== process.arch) {
    // Can't cross-compile; this platform's package must be built on its own OS.
    console.warn(`[rebuild-native] WARNING: no prebuilt ${label} binary and can't cross-compile it; build that platform on its own OS`);
    fs.rmSync(cwd, { recursive: true, force: true });
    return;
  }
  console.log(`[rebuild-native] no prebuilt ${label} binary, compiling against electron ${electronVersion} headers`);
  const gyp = spawnSync('npx', [
    '--yes', 'node-gyp@11', 'rebuild', '--release',
    `--target=${electronVersion}`, '--dist-url=https://electronjs.org/headers', `--arch=${targetArch}`,
  ], { cwd, stdio: 'inherit', shell: true });
  if (gyp.status !== 0) {
    console.error(`[rebuild-native] node-gyp build failed for ${label}`);
    process.exit(gyp.status || 1);
  }
}

function stagePackageCopy(targetDir) {
  fs.rmSync(targetDir, { recursive: true, force: true });
  fs.mkdirSync(path.dirname(targetDir), { recursive: true });
  fs.cpSync(sourceDir, targetDir, { recursive: true });
  // Wipe any host-arch binary that came along in the copy so prebuild-install
  // doesn't short-circuit thinking the binary is already present.
  fs.rmSync(path.join(targetDir, 'build', 'Release'), { recursive: true, force: true });
  fs.rmSync(path.join(targetDir, 'prebuilds'), { recursive: true, force: true });
}

console.log(`[rebuild-native] electron: ${electronVersion}`);

// 1. Host build — drives mac.extraResources and any dev `electron .` run.
installNative(sourceDir, null, null);

// 2. Windows staging — wired into win.extraResources in package.json.
const winStaging = path.resolve(__dirname, '..', 'native-staging', 'win32-x64', 'better-sqlite3');
stagePackageCopy(winStaging);
installNative(winStaging, 'win32', 'x64');

console.log('[rebuild-native] done');
