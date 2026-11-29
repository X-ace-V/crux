// esbuild.plugin.cjs
// Bundles the opencode custom-plugin (`custom-plugin/custom-tools.ts`) into
// a single ESM file with all transitive backend-source imports inlined.
//
// Why: the plugin runs in opencode's Bun runtime as a separate process. In
// dev it loads the .ts source directly and Bun resolves relative imports
// against the backend tree. In packaged installs we only ship `custom-plugin/`
// — the imported `../utils/logger.js`, `../config.js`, `../services/skills/`
// don't exist on disk because they're inlined into `dist-local/server.mjs`
// (Node bundle). Plugin import fails → none of the custom tools register
// (generate_image, memory, analyze_media, etc).
//
// The bundle is written next to the source so the existing
// extraResources rule for `custom-plugin/` already ships it.

const esbuild = require('esbuild');
const path = require('path');
const fs = require('fs');

const OUTFILE = path.join(__dirname, 'custom-plugin/custom-tools.bundle.mjs');

// Post-build obfuscation pass. The plugin runs in opencode's Bun runtime
// (JavaScriptCore) where V8 bytecode is impossible, so this file ships as
// text — obfuscation with string-array encryption is the max protection
// available. Strings (tool descriptions, prompts) get base64-encoded into a
// shuffled array and decoded at runtime, so nothing readable survives a
// plain-text scan. Heavy transforms (control-flow flattening, dead code)
// stay OFF — they multiply size and slow Bun's plugin load.
const obfuscate = () => {
  const JavaScriptObfuscator = require('javascript-obfuscator');
  const source = fs.readFileSync(OUTFILE, 'utf8');
  const result = JavaScriptObfuscator.obfuscate(source, {
    target: 'node',
    compact: true,
    identifierNamesGenerator: 'hexadecimal',
    stringArray: true,
    stringArrayEncoding: ['base64'],
    stringArrayThreshold: 1,
    stringArrayRotate: true,
    stringArrayShuffle: true,
    transformObjectKeys: true, // hides tool names / schema keys ({description: …})
    splitStrings: false,
    controlFlowFlattening: false,
    deadCodeInjection: false,
    selfDefending: false,   // breaks under Bun's formatter-agnostic loader
    renameGlobals: false,   // keep exported plugin entry intact
    sourceMap: false,
  });
  fs.writeFileSync(OUTFILE, result.getObfuscatedCode());
};

esbuild.build({
  entryPoints: [path.join(__dirname, 'custom-plugin/custom-tools.ts')],
  bundle: true,
  // Bun is fully node-compatible for built-ins (fs, path, etc), so use the
  // node platform — esbuild marks node built-ins external automatically.
  platform: 'node',
  format: 'esm',
  outfile: path.join(__dirname, 'custom-plugin/custom-tools.bundle.mjs'),
  external: [
    // Resolved by opencode at plugin load time
    '@opencode-ai/plugin',
    // Plugin's HTTP fetch path uses no native deps; if anything pulls
    // better-sqlite3 we'd be in the wrong runtime — keep it external so
    // a stray import fails loud rather than ballooning the bundle.
    'better-sqlite3',
  ],
  // Prefer Bun/Node module conditions so the right export entries are picked.
  conditions: ['bun', 'node', 'default'],
  target: 'es2020',
  sourcemap: false,
  metafile: true,
  // NEVER add esbuild minify here — obfuscating minified output produces a
  // `new X()` that Bun/JavaScriptCore rejects ("function is not a constructor"),
  // crashing the whole plugin so every custom tool reads as "invalid". The
  // obfuscator's compact:true already minifies, so minify buys nothing.
}).then((result) => {
  if (result.errors.length > 0) process.exit(1);
  // config/env.ts loads backend/.env and scrubs backend secrets from process.env;
  // inside opencode that deletes INTERNAL_API_SECRET (connector tools then 401).
  const envModule = Object.keys(result.metafile.inputs).find((f) => f.endsWith('config/env.ts'));
  if (envModule) {
    console.error('plugin bundle must not import config/env.ts (use config/projectRoot.ts)');
    process.exit(1);
  }
  obfuscate();
  console.log(`✓ custom-plugin bundled + obfuscated → custom-plugin/custom-tools.bundle.mjs`);
}).catch((err) => {
  console.error('plugin bundle failed:', err);
  process.exit(1);
});
