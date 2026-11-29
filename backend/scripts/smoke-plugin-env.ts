// Smoke: loading the opencode custom-plugin bundle must not touch opencode's env.
// Regression guard for D1: the plugin once pulled in config/env.ts, which re-loaded
// backend/.env and scrubbed INTERNAL_API_SECRET inside opencode (connector tools 401).
import assert from 'node:assert';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
execFileSync(process.execPath, [path.join(root, 'esbuild.plugin.cjs')], { cwd: root, stdio: 'ignore' });

const bundle = pathToFileURL(path.join(root, 'custom-plugin/custom-tools.bundle.mjs')).href;
// Bun (opencode's runtime) provides require() inside ESM; Node needs it on globalThis
// for the bundle's CJS deps.
const probe = `
import { createRequire } from 'node:module';
globalThis.require = createRequire(${JSON.stringify(bundle)});
const before = Object.keys(process.env).sort();
await import(${JSON.stringify(bundle)});
const after = Object.keys(process.env).sort();
console.log(JSON.stringify({ before, after, secret: process.env.INTERNAL_API_SECRET, pw: process.env.OPENCODE_SERVER_PASSWORD }));
process.exit(0);
`;
const out = execFileSync(process.execPath, ['--input-type=module', '-e', probe], {
  cwd: root,
  env: { PATH: process.env.PATH, HOME: process.env.HOME, INTERNAL_API_SECRET: 'x', OPENCODE_SERVER_PASSWORD: 'y' },
  encoding: 'utf8',
});
const r = JSON.parse(out.trim().split('\n').pop()!);
assert.equal(r.secret, 'x', 'INTERNAL_API_SECRET must survive plugin load');
assert.equal(r.pw, 'y', 'OPENCODE_SERVER_PASSWORD must survive plugin load');
assert.deepEqual(r.after, r.before, 'plugin load must not add env keys (no .env loading)');
console.log('smoke-plugin-env: ok');
