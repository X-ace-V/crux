// scripts/rebuild-native.cjs
// Rebuilds the top-level better-sqlite3 in the sibling backend repo so its
// .node binary matches Electron's Node ABI. We use prebuild-install (which
// downloads a prebuilt binary published by better-sqlite3's maintainers)
// instead of electron-rebuild + node-gyp because:
//
// 1. prebuild-install skips compilation entirely — far faster, no toolchain.
// 2. electron-rebuild traverses every node_modules in the tree and tries to
//    rebuild EVERY copy of better-sqlite3 it finds. The backend tree has a
//    nested copy under mcp-chrome-bridge/node_modules/better-sqlite3 that's
//    pinned to an older version using V8 APIs removed in Electron 40
//    (GetPrototype, Context::GetIsolate). That nested copy is never shipped
//    in extraResources, but electron-rebuild trying to compile it kills CI.
//
// We scope this script to JUST the top-level better-sqlite3, which is the
// only one bundled in the installer.

const path = require('path');
const fs = require('fs');
const { spawnSync } = require('child_process');

const target = path.resolve(
  __dirname,
  '..',
  '..',
  '..',
  'opencode-cowork',
  'backend',
  'node_modules',
  'better-sqlite3',
);

if (!fs.existsSync(target)) {
  console.error(`[rebuild-native] better-sqlite3 not found at ${target}`);
  process.exit(1);
}

const electronVersion = require('../package.json').devDependencies.electron.replace(/^[\^~]/, '');

console.log(`[rebuild-native] target: ${target}`);
console.log(`[rebuild-native] electron: ${electronVersion}`);

const result = spawnSync(
  'npx',
  [
    '--yes',
    '--package=prebuild-install',
    'prebuild-install',
    '--runtime=electron',
    `--target=${electronVersion}`,
  ],
  { cwd: target, stdio: 'inherit', shell: true },
);

process.exit(result.status || 0);
