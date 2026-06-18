// esbuild.local.cjs
// Builds `backend/dist-local/server.cjs` — the single-file bundle that
// ships in the Electron installer and is spawned by backend-spawner.js.
//
// Design goals:
//   1. Single-file output to simplify extraResources packaging.
//   2. Native modules (better-sqlite3, ffprobe-static) stay EXTERNAL —
//      they contain platform-specific .node
//      binaries that electron-builder's `asarUnpack: ["**/*.node"]` + the
//      postinstall electron-rebuild step deliver separately. Bundling them
//      would force an extract at runtime and defeat asarUnpack.
//   3. Forbidden-imports plugin fails the build if the import graph touches
//      anything hosted-only. This prevents silently shipping Prisma +
//      better-auth + Baileys (~30 MB of wire weight) into the local bundle.
//
// Run:  node esbuild.local.cjs
// Via:  npm run build:local

const esbuild = require('esbuild');
const path = require('path');
const fs = require('fs');

// Load the build-machine .env so HOSTED_JWT_SECRET (and any other build-time
// substitutions) are available to esbuild's `define`. Without this, building
// from a fresh shell that hasn't sourced .env would silently bake `undefined`
// into the bundle.
require('dotenv').config({ path: path.join(__dirname, '.env') });

// Read HOSTED_JWT_PUBLIC_KEY (base64 PEM, RS256) from the build environment.
// Hosted (Render) signs JWTs with the matching PRIVATE key; the local backend
// running inside Electron verifies with this PUBLIC key, so only the public key
// is baked into the shipped bundle. It can verify but never forge — safe to
// expose. Fail the build loud if it's missing rather than ship a broken
// installer. (The old HS256 HOSTED_JWT_SECRET is no longer baked in — extracting
// it could forge tokens for any user.)
const HOSTED_JWT_PUBLIC_KEY = process.env.HOSTED_JWT_PUBLIC_KEY;
if (!HOSTED_JWT_PUBLIC_KEY || HOSTED_JWT_PUBLIC_KEY.length < 100) {
  console.error(
    '[esbuild.local] HOSTED_JWT_PUBLIC_KEY is missing or too short.\n' +
    'Set it in backend/.env (base64-encoded RS256 public-key PEM) — must match the keypair whose\n' +
    'private key is set on your hosted backend (Render). See backend/jwt-keys.SECRET.local.txt.',
  );
  process.exit(1);
}
// Suppress unused-var lint for fs in case it's only used in future hooks.
void fs;

// Packages that must NEVER appear in the local bundle's import graph.
// Any transitive import triggers a build error with the offending chain.
const FORBIDDEN_PACKAGES = [
  '@prisma/client',
  '@prisma/adapter-neon',
  '@neondatabase/serverless',
  'better-auth',
  'baileys',
  'telegraf',
  'discord.js',
  'resend',
  'nodemailer',
];

// Relative path substrings that must never resolve in the local bundle.
// These are files that transitively include forbidden packages OR ship the
// user's OAuth client secrets / channel bot tokens.
//
// Note: items in SWAP_MAP below take precedence — those paths are silently
// rewritten to a local stub instead of failing the build.
const FORBIDDEN_PATHS = [
  '/routes/admin/',
  '/routes/auth/',
  '/routes/hosted.ts',
  '/routes/channels/bridge.ts',     // hosted-only — registers Postgres-backed bridge route handlers
  '/services/analytics/writer.ts',
  '/services/analytics/buffer.ts',
  '/services/analytics/client.ts',
  '/services/analytics/maintenance.ts',
  '/services/analytics/discordAlert.ts',
  '/services/analytics/eventSummarizer.ts',
  '/services/email/',
  '/auth/auth.ts',
  '/auth/authMiddleware.ts',
  // Bot adapters bring in baileys / discord.js / telegraf — must stay
  // hosted-only forever. The local backend talks to bots via the bridge.
  // File-level exclusions (not whole dirs) so safe siblings — like
  // whatsapp/pendingClaim.ts which channelRouter's auth strategy reads —
  // can ship in the local bundle.
  '/channels/telegram/telegramService.ts',
  '/channels/telegram/telegramConfig.ts',
  '/channels/discord/discordService.ts',
  '/channels/discord/discordConfig.ts',
  '/channels/whatsapp/whatsappService.ts',
  // Note: channelRouter.ts, channelProgress.ts, pairingStore.ts,
  // sessionHelpers.ts, commandHandlers.ts, commandParser.ts,
  // responseFormatter.ts, responseHelpers.ts USED to live here. They were
  // either prisma-optional-refactored (pairingStore, sessionHelpers) or
  // never actually imported Prisma — they got swept into FORBIDDEN_PATHS
  // alongside the bot adapters in the original hosted-only design. Now
  // that channels are processed locally via the bridge consumer, the
  // local bundle needs them — they're allowed through.
  // services/storage/channelLinks.ts is also reachable on the local side
  // (statically imported by channelRouter for hosted-only auth strategies);
  // it gets a swap-stub below rather than a hard block so the import
  // resolves but any accidental call throws.
];

// Path-substring → replacement path. When a resolved file path ends with the
// key, the resolver returns the absolute path of the replacement instead.
// Used to swap hosted-only modules with local-safe stubs when the call site
// MUST keep working in the local bundle (just with reduced behavior).
const SWAP_MAP = {
  '/lib/prisma.ts': path.resolve(__dirname, 'lib/prisma.local-stub.ts'),
  // channelLinks is the Postgres master record of who-is-linked. The local
  // bundle's channelRouter statically imports its hosted-only auth helpers
  // (getLinkedTelegramUser / getLinkedDiscordUser) — these are never called
  // on the local side because handleBridgedMessage skips CHANNEL_AUTH, but
  // the import has to resolve. The stub throws if any export is actually
  // invoked so a routing bug surfaces fast instead of pretending to work.
  '/services/storage/channelLinks.ts': path.resolve(__dirname, 'services/storage/channelLinks.local-stub.ts'),
  // channelRouter.ts and channelProgress.ts USED to be swapped to no-op
  // stubs here. Now that the local bundle runs the real channel pipeline
  // (driven by the bridge consumer), the real modules are bundled in.
  // connectors.ts and pairingStore.ts self-dispatch by runtime — no swap needed.
};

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
                notes: [{ text: `Imported from ${args.importer}. This package is hosted-only. If the local backend genuinely needs it, update the plan — do not silently whitelist.` }],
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

      // Swap hosted-only modules with local-safe stubs.
      for (const [needle, replacement] of Object.entries(SWAP_MAP)) {
        if (resolvedAsTs.endsWith(needle)) {
          return { path: replacement };
        }
      }

      // Hard-block remaining forbidden paths.
      for (const forbiddenPath of FORBIDDEN_PATHS) {
        if (resolvedAsTs.includes(forbiddenPath)) {
          return {
            errors: [{
              text: `Forbidden local import: "${args.path}"`,
              notes: [{ text: `Resolves to ${resolvedAsTs}, imported from ${args.importer}. This file is hosted-only or contains secrets that must not ship.` }],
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
  // CJS output: required by bytenode (V8 bytecode compiler only supports
  // CommonJS). server-local.ts wraps its imperative body in main() so there is
  // no top-level await; `import.meta.url` is substituted via `define` below.
  // Output extension .cjs so Node always treats it as CJS regardless of any
  // sibling package.json in the installed resources dir.
  format: 'cjs',
  outfile: path.join(__dirname, 'dist-local', 'server.cjs'),
  sourcemap: false,
  minify: true, // code protection: strip names/structure from the shipped bundle
  external: [
    // Native modules — ship as-is via electron-builder extraResources/asarUnpack
    'better-sqlite3',
    'ffprobe-static',
    'sharp', // transitive from some image lib if pulled
    // esbuild spawns its own native binary (@esbuild/<platform>) located by a
    // relative path from esbuild's own files. Bundling esbuild into server.cjs
    // breaks that path → the Remotion local compiler (services/mcp/remotionProxy.ts)
    // fails at runtime with "esbuild JavaScript API cannot be bundled". Keep it
    // external and ship esbuild + @esbuild/<platform> via extraResources.
    'esbuild',
  ],
  // Bake the RS256 PUBLIC key into the bundle so the shipped local backend can
  // verify hosted-signed JWTs without requiring an env var on the user's PC.
  // Only the public key ships — it cannot forge tokens. (CRUX_RUNTIME is set at
  // runtime by the Electron spawner — no define needed, and defining it would
  // conflict with server-local.ts's belt-and-suspenders assignment of the var.)
  define: {
    'process.env.HOSTED_JWT_PUBLIC_KEY': JSON.stringify(HOSTED_JWT_PUBLIC_KEY),
    // CJS has no import.meta — substitute every `import.meta.url` with a
    // banner-injected constant that points at the bundle file itself. This
    // preserves the ESM-bundle semantics (fileURLToPath(import.meta.url)
    // resolved to the bundle path there too).
    'import.meta.url': '__crux_import_meta_url',
  },
  // Physically delete every console.* and debugger statement from the bundled
  // local backend. Errors still flow to the analytics dashboard via the
  // forwarder; no log strings ship to the user's PC.
  //
  // Exception: the cloud Docker image (CRUX_BUNDLE_KEEP_LOGS=1, set in the
  // Dockerfile build stage). `docker logs` is the ONLY diagnostic surface a
  // headless VPS user has — pairing failures, bridge status, key-sync results
  // all have to be visible there. Logic stays bytecode-protected either way;
  // this only keeps the log strings.
  drop: process.env.CRUX_BUNDLE_KEEP_LOGS === '1' ? ['debugger'] : ['console', 'debugger'],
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
}).catch((err) => {
  console.error(err);
  process.exit(1);
});
