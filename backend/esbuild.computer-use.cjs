// esbuild.computer-use.cjs
// Builds `backend/computer-use/dist/index.mjs` — the self-contained computer-use
// MCP server (nut.js mouse/keyboard + sharp screenshots) that opencode spawns
// when a channel runs `/mcp computer-use`.
//
// Same bundling rationale as esbuild.google-workspace.cjs: inline the pure-JS
// deps (@modelcontextprotocol/sdk) so the spawned Electron-as-Node child needs
// no resolver work. UNLIKE google-workspace, this graph has NATIVE deps —
// nut.js (@nut-tree-fork/*) and sharp ship prebuilt .node addons that cannot be
// bundled — so they stay `external` and must exist in the runtime
// node_modules (dev: installed here; packaged: shipped + asarUnpack'd).
//
// Run:  node esbuild.computer-use.cjs
// Via:  npm run build:computer-use (pulled in by build:local)

const esbuild = require('esbuild');
const path = require('path');

esbuild.build({
  entryPoints: [path.join(__dirname, 'computer-use', 'index.ts')],
  bundle: true,
  platform: 'node',
  target: 'node20',
  format: 'esm',
  outfile: path.join(__dirname, 'computer-use', 'dist', 'index.mjs'),
  sourcemap: false,
  minify: false,
  // Native modules — leave external, resolve from node_modules at runtime.
  external: ['@nut-tree-fork/nut-js', 'sharp'],
  logLevel: 'info',
  banner: {
    js: [
      '// Crux computer-use MCP — bundled entry. Source: backend/computer-use/index.ts',
      "import { createRequire as __cruxCreateRequire } from 'module';",
      'const require = __cruxCreateRequire(import.meta.url);',
    ].join('\n'),
  },
}).catch((err) => {
  console.error(err);
  process.exit(1);
});
