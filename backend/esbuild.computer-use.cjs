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
  // Bundle nut.js's ENTIRE pure-JS graph (nut-js, libnut wrapper, shared, jimp,
  // …) INTO the .mjs. The ONLY thing that can't be bundled is the prebuilt
  // native addon, which lives in the platform packages below — so packaging
  // ships just one of these (+ bindings/file-uri-to-path that load the .node).
  external: [
    '@nut-tree-fork/libnut-win32',
    '@nut-tree-fork/libnut-darwin',
    '@nut-tree-fork/libnut-linux',
  ],
  logLevel: 'info',
  banner: {
    js: [
      '// Crux computer-use MCP — bundled entry. Source: backend/computer-use/index.ts',
      "import { createRequire as __cruxCreateRequire } from 'module';",
      "import { fileURLToPath as __cruxFileURLToPath } from 'url';",
      "import { dirname as __cruxDirname } from 'path';",
      'const require = __cruxCreateRequire(import.meta.url);',
      // jimp (bundled via nut.js) references CJS __dirname/__filename at eval
      // time. Define them so the ESM bundle doesn't ReferenceError. We don't use
      // jimp's font/print features, so the exact path doesn't matter.
      'const __filename = __cruxFileURLToPath(import.meta.url);',
      'const __dirname = __cruxDirname(__filename);',
    ].join('\n'),
  },
}).catch((err) => {
  console.error(err);
  process.exit(1);
});
