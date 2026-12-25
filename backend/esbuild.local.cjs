// esbuild.local.cjs
// Builds `backend/dist-local/server.cjs` — the single-file bundle that
// ships in the Electron installer and is spawned by backend-spawner.js.
//
// Design goals:
//   1. Single-file output to simplify extraResources packaging.
//   2. Native modules (better-sqlite3) stay EXTERNAL —
//      they contain platform-specific .node binaries (better-sqlite3 13 is
//      N-API with prebuilds in the npm package) that electron-builder
//      extraResources ships next to the bundle.
//   3. Forbidden-imports plugin fails the build if the import graph touches
//      a package or file that must not ship (hosted-era DB/auth/payments
//      packages, analytics).
//
// Run:  node esbuild.local.cjs
// Via:  npm run build:local

const esbuild = require('esbuild');
const path = require('path');

// Packages that must NEVER appear in the local bundle's import graph.
// Any transitive import triggers a build error with the offending chain.
// They guard against re-adding the deleted hosted stack.
const FORBIDDEN_PACKAGES = [
  '@prisma/client',
  '@prisma/adapter-neon',
  '@neondatabase/serverless',
  'better-auth',
  'resend',
];

// Relative path substrings that must never resolve in the local bundle.
const FORBIDDEN_PATHS = [
  // No analytics, telemetry or version-policy code may ship: nothing about
  // usage or errors leaves the machine.
  '/services/analytics/',
  '/routes/analytics.ts',
  '/routes/versionPolicy.ts',
];

const forbiddenImportsPlugin = {
  name: 'forbidden-imports',
  setup(build) {
    build.onResolve({ filter: /.*/ }, (args) => {
      // Skip the entry point itself — no importer, nothing to check.
      if (args.kind === 'entry-point') return null;

      // Bare imports (npm packages) — block by exact name or prefix.
      // A bare import starts with a letter, digit, or '@'. Relative imports
      // start with '.', absolute with '/' or a drive letter.
      const isBareImport =
        !args.path.startsWith('.') &&
        !args.path.startsWith('/') &&
        !args.path.startsWith('\\') &&
        !path.isAbsolute(args.path);

      if (isBareImport) {
        for (const pkg of FORBIDDEN_PACKAGES) {
          if (args.path === pkg || args.path.startsWith(`${pkg}/`)) {
            return {
              errors: [{
                text: `Forbidden import in local bundle: "${args.path}"`,
                notes: [{ text: `Imported from ${args.importer}. This package must not ship in the local bundle. If it genuinely needs to, update the plan — do not silently whitelist.` }],
              }],
            };
          }
        }
        return null; // allow
      }

      // Relative or absolute file paths — resolve against the importer's
      // directory. Append .ts to bare paths since esbuild gives us the
      // pre-resolution string (which often ends in .js per ESM convention).
      const importerDir = args.importer
        ? path.dirname(args.importer)
        : (build.initialOptions.absWorkingDir || process.cwd());
      const resolved = path.resolve(importerDir, args.path).replace(/\\/g, '/');
      const resolvedAsTs = resolved.replace(/\.js$/, '.ts');

      // Hard-block forbidden paths.
      for (const forbiddenPath of FORBIDDEN_PATHS) {
        if (resolvedAsTs.includes(forbiddenPath)) {
          return {
            errors: [{
              text: `Forbidden local import: "${args.path}"`,
              notes: [{ text: `Resolves to ${resolvedAsTs}, imported from ${args.importer}. This file must not ship in the local bundle.` }],
            }],
          };
        }
      }
      return null;
    });
  },
};

esbuild.build({
  entryPoints: [path.join(__dirname, 'server-local.ts')],
  bundle: true,
  platform: 'node',
  target: 'node20',
  // CJS output: server-local.ts wraps its imperative body in main() so there is
  // no top-level await; `import.meta.url` is substituted via `define` below.
  // Output extension .cjs so Node always treats it as CJS regardless of any
  // sibling package.json in the installed resources dir.
  format: 'cjs',
  outfile: path.join(__dirname, 'dist-local', 'server.cjs'),
  sourcemap: false,
  minify: true, // smaller shipped bundle
  external: [
    // Native modules — ship as-is via electron-builder extraResources/asarUnpack
    'better-sqlite3',
    'sharp', // transitive from some image lib if pulled
    // esbuild spawns its own native binary (@esbuild/<platform>) located by a
    // relative path from esbuild's own files. Bundling esbuild into server.cjs
    // breaks that path → the Remotion local compiler (services/mcp/remotionProxy.ts)
    // fails at runtime with "esbuild JavaScript API cannot be bundled". Keep it
    // external and ship esbuild + @esbuild/<platform> via extraResources.
    'esbuild',
    // Optional Baileys peer for WhatsApp link previews, which we turn off (linkPreview: null);
    // not installed, so leave Baileys' dynamic import unresolved instead of failing the build.
    'link-preview-js',
  ],
  define: {
    // CJS has no import.meta — substitute every `import.meta.url` with a
    // banner-injected constant that points at the bundle file itself. This
    // preserves the ESM-bundle semantics (fileURLToPath(import.meta.url)
    // resolved to the bundle path there too).
    'import.meta.url': '__crux_import_meta_url',
  },
  logLevel: 'info',
  plugins: [forbiddenImportsPlugin],
  banner: {
    // CJS output: `require` exists natively. Inject the import.meta.url
    // substitute used by the `define` mapping above.
    js: [
      '// Crux local backend — bundled entry.',
      "const __crux_import_meta_url = require('url').pathToFileURL(__filename).href;",
    ].join('\n'),
  },
})
  // Baileys' baileys-core reads its WASM from `<bundle dir>/wasm/` (new URL('./wasm/..', import.meta.url)).
  .then(() => require('fs').cpSync(path.join(__dirname, 'node_modules', 'baileys-core', 'dist', 'wasm'), path.join(__dirname, 'dist-local', 'wasm'), { recursive: true }))
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
