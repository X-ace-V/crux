// docker/compile-bytecode.cjs
// Build-stage helper for the cloud Docker image: compiles every shipped CJS
// bundle to V8 bytecode (.jsc) and deletes the readable source bundle, so no
// image layer ever contains readable JS. The Linux-Node analogue of
// frontend/scripts/bytecode-backend.cjs (which uses Electron's V8 for the
// desktop installer) — here compile-node and runtime-node are the SAME image
// tag, so the V8 versions match by construction.
//
// Run AFTER `npm run build:local`:  node docker/compile-bytecode.cjs

const fs = require('fs');
const path = require('path');
const bytenode = require('bytenode');

const ROOT = path.resolve(__dirname, '..');

// computer-use is intentionally absent — it drives a desktop display the
// container doesn't have. Browser control ships later via a headless MCP.
const TARGETS = [
  'dist-local/server.cjs',
  'google-workspace/dist/index.cjs',
];

for (const rel of TARGETS) {
  const src = path.join(ROOT, rel);
  if (!fs.existsSync(src)) {
    console.error(`✗ missing bundle: ${rel} — run \`npm run build:local\` first`);
    process.exit(1);
  }
  const out = src.replace(/\.cjs$/, '.jsc');
  bytenode.compileFile({ filename: src, output: out, compileAsModule: true });
  fs.unlinkSync(src);
  console.log(`✓ bytecode: ${rel} → ${path.basename(out)} (source removed)`);
}
