// esbuild.mcp-loader.cjs
// Shared helper: writes the dist/start.cjs loader next to a bundled local MCP
// server (google-workspace, computer-use). The backend always spawns
// dist/start.cjs; the loader picks the right artifact:
//   - dev: dist/index.cjs exists (plain CJS bundle, matches the dev node's V8)
//   - packaged: only dist/index.jsc ships (V8 bytecode compiled with Electron's
//     V8 by frontend/scripts/bytecode-backend.cjs) — index.cjs is filtered out
//     of extraResources, so the loader falls through to bytenode.
const fs = require('fs');
const path = require('path');

// The emitted loader carries NO comments — it ships to the user's PC and must
// not advertise the protection method. (This explanatory comment stays here in
// the build script, which never ships.)
const LOADER_SOURCE = [
  "const fs = require('fs');",
  "const path = require('path');",
  "const c = path.join(__dirname, 'index.cjs');",
  'if (fs.existsSync(c)) {',
  '  require(c);',
  '} else {',
  '  const t = (p) => { try { return require(p); } catch { return null; } };',
  "  const b = t('bytenode')",
  "    || t(path.join(__dirname, '..', '..', 'node_modules', 'bytenode'))",
  "    || t(path.join(__dirname, '..', '..', 'backend', 'node_modules', 'bytenode'));",
  "  if (!b) throw new Error('loader init failed');",
  "  require(path.join(__dirname, 'index.jsc'));",
  '}',
  '',
].join('\n');

const writeMcpLoader = (distDir) => {
  fs.writeFileSync(path.join(distDir, 'start.cjs'), LOADER_SOURCE);
  console.log(`✓ loader: ${path.join(path.basename(path.dirname(distDir)), 'dist', 'start.cjs')}`);
};

module.exports = { writeMcpLoader };
