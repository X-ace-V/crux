// scripts/bytecode-electron.cjs
// Bundles the Electron main-process sources (electron/main.js + the local
// modules it imports) into a single CJS file, compiles it to V8 bytecode
// (electron/main.jsc), and deletes the intermediate plain-text bundle.
//
// npm packages stay EXTERNAL — they ship in the asar's node_modules exactly
// as before; only OUR code is bundled + bytecoded. The compile runs under
// electron-as-node so the bytecode matches the main process's V8 (same
// rationale as scripts/bytecode-backend.cjs).
//
// Run:  node scripts/bytecode-electron.cjs
// Via:  npm run bytecode:electron (pulled in by electron:build)

const path = require('path');
const fs = require('fs');

const frontendDir = path.resolve(__dirname, '..');
const backendDir = process.env.CRUX_BACKEND_DEV_PATH
  || path.resolve(frontendDir, '..', '..', 'opencode-cowork', 'backend');
const entry = path.join(frontendDir, 'electron', 'main.js');
const tmpBundle = path.join(frontendDir, 'electron', 'main.bundle.cjs');
const outBytecode = path.join(frontendDir, 'electron', 'main.jsc');

// ── Inner mode: runs under electron-as-node, does the actual compile ──
if (process.argv.includes('--compile')) {
  const bytenode = require(require.resolve('bytenode', { paths: [frontendDir, backendDir] }));
  bytenode
    .compileFile({ filename: tmpBundle, output: outBytecode, compileAsModule: true })
    .then(() => {
      const stat = fs.statSync(outBytecode);
      console.log(`✓ bytecode: electron/main.jsc (${(stat.size / 1024).toFixed(0)} KB, V8 ${process.versions.v8})`);
    })
    .catch((err) => {
      console.error('electron main bytecode compile failed:', err);
      process.exit(1);
    });
  return;
}

// ── Outer mode: esbuild bundle, then spawn self under electron-as-node ──
const { spawnSync } = require('child_process');
// esbuild is resolved from the backend's node_modules (direct dep there);
// the frontend only has it transitively via vite.
const esbuild = require(require.resolve('esbuild', { paths: [backendDir, frontendDir] }));
const electronPath = require('electron');

esbuild.buildSync({
  entryPoints: [entry],
  bundle: true,
  platform: 'node',
  target: 'node22', // Electron 40 ships Node 22-class V8
  format: 'cjs',
  outfile: tmpBundle,
  sourcemap: false,
  minify: true,
  // Bundle ONLY our local electron/*.js modules. Every npm package stays
  // external and resolves from the asar's node_modules at runtime.
  packages: 'external',
  define: {
    // CJS has no import.meta — substitute with the banner-injected constant.
    'import.meta.url': '__crux_import_meta_url',
  },
  banner: {
    js: "const __crux_import_meta_url = require('url').pathToFileURL(__filename).href;",
  },
  logLevel: 'warning',
});

const result = spawnSync(electronPath, [__filename, '--compile'], {
  stdio: 'inherit',
  env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
});

// Never leave the plain-text bundle on disk — it would defeat the purpose
// if a files glob ever picked it up.
try { fs.unlinkSync(tmpBundle); } catch { /* already gone */ }

if (result.status !== 0) process.exit(result.status ?? 1);
