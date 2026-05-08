// esbuild.google-workspace.cjs
// Builds `backend/google-workspace/dist/index.mjs` — the self-contained
// Gmail/Drive/Calendar/Docs/Sheets/Slides MCP server that opencode spawns
// when a channel runs `/mcp gmail`.
//
// Why bundle:
//   The Electron-packaged Crux ships only a tiny `Resources/backend/node_modules/`
//   (native binaries — better-sqlite3, sharp, ffprobe-static). All pure-JS deps
//   get inlined into the backend's `server.mjs` bundle. That means a child
//   process spawned at `Resources/google-workspace/index.ts` cannot resolve
//   `googleapis` or `@modelcontextprotocol/sdk` — module-not-found, MCP child
//   crashes immediately, opencode silently registers no tools, AI in WhatsApp
//   says "I don't have any MCP tools."
//   Bundling here inlines every dep into a single .mjs the spawned Electron-as-
//   Node process can load with no resolver work.
//
// Run:  node esbuild.google-workspace.cjs
// Via:  npm run build:google-workspace (pulled in by build:local)

const esbuild = require('esbuild');
const path = require('path');

esbuild.build({
  entryPoints: [path.join(__dirname, 'google-workspace', 'index.ts')],
  bundle: true,
  platform: 'node',
  target: 'node20',
  format: 'esm',
  outfile: path.join(__dirname, 'google-workspace', 'dist', 'index.mjs'),
  sourcemap: false,
  minify: false,
  // googleapis + @modelcontextprotocol/sdk are pure JS; bundle them in. No
  // native deps in this graph, so `external` stays empty.
  logLevel: 'info',
  banner: {
    js: [
      '// Crux Google Workspace MCP — bundled entry. Source: backend/google-workspace/index.ts',
      "import { createRequire as __cruxCreateRequire } from 'module';",
      'const require = __cruxCreateRequire(import.meta.url);',
    ].join('\n'),
  },
}).catch((err) => {
  console.error(err);
  process.exit(1);
});
