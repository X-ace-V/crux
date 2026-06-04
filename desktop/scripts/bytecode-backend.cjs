// scripts/bytecode-backend.cjs
// Compiles the backend's CJS bundle (dist-local/server.cjs) to V8 bytecode
// (dist-local/server.jsc) and emits the tiny loader (dist-local/start.cjs)
// that packaged installs spawn instead of plain-text JS.
//
// CRITICAL: bytecode only runs on the exact V8 it was compiled with. Packaged
// installs run the backend via Electron-as-Node (ELECTRON_RUN_AS_NODE=1, see
// electron/backend-spawner.js), so the compile step must ALSO run under the
// same Electron binary — NOT the dev machine's plain node. This script
// re-invokes itself with --compile under electron-as-node to guarantee that.
//
// Run:  node scripts/bytecode-backend.cjs
// Via:  npm run bytecode:backend (pulled in by electron:build)

const path = require('path');
const fs = require('fs');

const resolveBackendDir = () => {
  if (process.env.CRUX_BACKEND_DEV_PATH && fs.existsSync(process.env.CRUX_BACKEND_DEV_PATH)) {
    return process.env.CRUX_BACKEND_DEV_PATH;
  }
  // frontend/scripts -> frontend -> crux-frontend-rebrand -> <root>
  const candidate = path.resolve(__dirname, '..', '..', '..', 'opencode-cowork', 'backend');
  if (fs.existsSync(candidate)) return candidate;
  throw new Error(`backend dir not found at ${candidate} — set CRUX_BACKEND_DEV_PATH`);
};

const backendDir = resolveBackendDir();
const distDir = path.join(backendDir, 'dist-local');
const srcBundle = path.join(distDir, 'server.cjs');
const outBytecode = path.join(distDir, 'server.jsc');
const outLoader = path.join(distDir, 'start.cjs');

// Local MCP servers (spawned with ELECTRON_RUN_AS_NODE in packaged installs —
// same V8 as the backend, so the same compile applies). Their dist/start.cjs
// loaders are emitted by the backend's esbuild configs.
const MCP_BUNDLES = [
  path.join(backendDir, 'google-workspace', 'dist', 'index.cjs'),
  path.join(backendDir, 'computer-use', 'dist', 'index.cjs'),
];

// ── Inner mode: runs under electron-as-node, does the actual compile ──
if (process.argv.includes('--compile')) {
  // Resolve bytenode from the backend's node_modules — same copy that ships
  // in resources/backend/node_modules and registers the .jsc loader at runtime.
  const bytenode = require(require.resolve('bytenode', { paths: [backendDir] }));
  const jobs = [
    { filename: srcBundle, output: outBytecode },
    ...MCP_BUNDLES.filter((f) => fs.existsSync(f)).map((f) => ({
      filename: f,
      output: f.replace(/\.cjs$/, '.jsc'),
    })),
  ];
  Promise.all(jobs.map((job) => bytenode
    .compileFile({ ...job, compileAsModule: true })
    .then(() => {
      const stat = fs.statSync(job.output);
      console.log(`✓ bytecode: ${path.relative(backendDir, job.output)} (${(stat.size / 1024 / 1024).toFixed(1)} MB, V8 ${process.versions.v8})`);
    })))
    .catch((err) => {
      console.error('bytecode compile failed:', err);
      process.exit(1);
    });
  return;
}

// ── Outer mode: spawn self under electron-as-node ──
const { spawnSync } = require('child_process');
const electronPath = require('electron'); // path string when required from plain node

if (!fs.existsSync(srcBundle)) {
  console.error(`missing ${srcBundle} — run the backend's build:local first`);
  process.exit(1);
}

console.log(`compiling with electron-as-node: ${electronPath}`);
const result = spawnSync(electronPath, [__filename, '--compile'], {
  stdio: 'inherit',
  env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
});
if (result.status !== 0) process.exit(result.status ?? 1);

// Emit the loader the spawner runs in packaged installs. require('bytenode')
// registers the .jsc extension handler; the second require executes the
// bytecode. bytenode resolves from resources/backend/node_modules (shipped
// via extraResources).
// No comments in the shipped loader — don't advertise the protection method.
fs.writeFileSync(
  outLoader,
  ["require('bytenode');", "require('./server.jsc');", ''].join('\n'),
);
console.log(`✓ loader: ${path.basename(outLoader)}`);
