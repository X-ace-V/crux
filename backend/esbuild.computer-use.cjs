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
const { writeMcpLoader } = require('./esbuild.mcp-loader.cjs');

esbuild.build({
  entryPoints: [path.join(__dirname, 'computer-use', 'index.ts')],
  bundle: true,
  platform: 'node',
  target: 'node20',
  // CJS for bytenode — see esbuild.google-workspace.cjs for the rationale.
  format: 'cjs',
  outfile: path.join(__dirname, 'computer-use', 'dist', 'index.cjs'),
  sourcemap: false,
  minify: true, // code protection: strip names/structure from the shipped bundle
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
  define: {
    'import.meta.url': '__crux_import_meta_url',
  },
  banner: {
    // CJS output: require/__filename/__dirname exist natively (jimp needs the
    // latter two). Inject only the import.meta.url substitute.
    js: [
      '// Crux computer-use MCP — bundled entry.',
      "const __crux_import_meta_url = require('url').pathToFileURL(__filename).href;",
    ].join('\n'),
  },
}).then(() => {
  writeMcpLoader(path.join(__dirname, 'computer-use', 'dist'));
}).catch((err) => {
  console.error(err);
  process.exit(1);
});
