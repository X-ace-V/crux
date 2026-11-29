// esbuild.chrome-host.cjs
// Builds the Chrome native messaging host for packaged installs:
//   dist-local/chrome-native-host.cjs  mcp-chrome-bridge's host, all pure-JS deps inlined
//   dist-local/chrome-native-host.sh   macOS launcher (manifest `path` points here)
//   dist-local/chrome-native-host.bat  Windows launcher
// They ship next to server.cjs in Resources/backend/. The launchers run the
// host with Crux's own binary in node mode, so users need no Node install and
// `require('better-sqlite3')` resolves the copy the backend already ships
// (N-API prebuild, loads under any Node/Electron). Dev keeps using the npm package's own CLI
// (services/mcp/chromeBridge.ts).
//
// Run:  node esbuild.chrome-host.cjs   (part of build:local)

const esbuild = require('esbuild');
const fs = require('fs');
const path = require('path');

const outDir = path.join(__dirname, 'dist-local');
const TRACE_UNAVAILABLE = 'Performance trace analysis is not available in the Crux app. Open the trace file in Chrome DevTools (Performance panel) instead.';

esbuild.build({
  entryPoints: [require.resolve('mcp-chrome-bridge/dist/index.js')],
  bundle: true,
  platform: 'node',
  target: 'node20',
  format: 'cjs',
  outfile: path.join(outDir, 'chrome-native-host.cjs'),
  minify: true,
  logLevel: 'warning',
  external: [
    'better-sqlite3', // native, shipped in Resources/backend/node_modules
    // Lazy-loaded performance-trace analyzer: pulls all of chrome-devtools-frontend
    // (top-level await, can't go into a cjs bundle). That one tool errors in packaged builds.
  ],
  plugins: [{
    // The performance-trace analyzer needs chrome-devtools-frontend (huge, not shipped).
    // Swap it for a stub so the tool fails with a clear message instead of "Cannot find module".
    name: 'trace-analyzer-stub',
    setup(build) {
      build.onResolve({ filter: /^\.\/trace-analyzer\.js$/ }, () => ({ path: 'trace-analyzer', namespace: 'crux-stub' }));
      build.onLoad({ filter: /.*/, namespace: 'crux-stub' }, () => ({
        loader: 'js',
        contents: `exports.analyzeTraceFile = async () => { throw new Error(${JSON.stringify(TRACE_UNAVAILABLE)}); };`,
      }));
    },
  }],
}).then(() => {
  fs.writeFileSync(path.join(outDir, 'chrome-native-host.sh'), [
    '#!/bin/sh',
    '# Crux Chrome native messaging host: Resources/backend -> Contents/MacOS/Crux',
    'DIR="$(cd "$(dirname "$0")" && pwd)"',
    'ELECTRON_RUN_AS_NODE=1 exec "$DIR/../../MacOS/Crux" "$DIR/chrome-native-host.cjs" "$@"',
    '',
  ].join('\n'), { mode: 0o755 });
  fs.chmodSync(path.join(outDir, 'chrome-native-host.sh'), 0o755);
  fs.writeFileSync(path.join(outDir, 'chrome-native-host.bat'), [
    '@echo off',
    'rem Crux Chrome native messaging host: resources\\backend -> Crux.exe',
    'set ELECTRON_RUN_AS_NODE=1',
    '"%~dp0..\\..\\Crux.exe" "%~dp0chrome-native-host.cjs" %*',
    '',
  ].join('\r\n'));
}).catch((err) => {
  console.error(err);
  process.exit(1);
});
