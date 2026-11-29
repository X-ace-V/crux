// Smoke: keys in backend/.env never reach child processes unless allowlisted.
// Runs config/env.ts from a temp copy (its own package.json = PROJECT_ROOT, its own .env)
// in a child with NODE_ENV=development, and inspects process.env / childProcessEnv().
import assert from 'node:assert';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'crux-env-'));
try {
  fs.mkdirSync(path.join(dir, 'config'));
  for (const f of ['env.ts', 'projectRoot.ts']) fs.copyFileSync(path.join(root, 'config', f), path.join(dir, 'config', f));
  fs.writeFileSync(path.join(dir, 'package.json'), '{"type":"module"}');
  fs.symlinkSync(path.join(root, 'node_modules'), path.join(dir, 'node_modules'));
  fs.writeFileSync(path.join(dir, '.env'), [
    'RANDOM_LEAKY_TOKEN=leak1', 'DATABASE_URL=leak2', 'ENCRYPTION_KEY=from-file',
    'GEMINI_API_KEY=gem', 'CRUX_LOCAL_LLM_HOSTS=h', 'CRUX_SESSION_ID=spoof', 'LOG_LEVEL=debug', 'CORS_ORIGIN=from-file',
  ].join('\n'));
  fs.writeFileSync(path.join(dir, 'probe.ts'), `
import { childProcessEnv, backendSecret } from './config/env.ts';
const c = childProcessEnv();
console.log(JSON.stringify({ c, p: { ...process.env }, enc: backendSecret('ENCRYPTION_KEY') }));
`);
  const out = execFileSync(path.join(root, 'node_modules/.bin/tsx'), ['probe.ts'], {
    cwd: dir,
    env: { PATH: process.env.PATH, HOME: process.env.HOME, NODE_ENV: 'development', CORS_ORIGIN: 'from-shell' },
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const r = JSON.parse(out.trim().split('\n').pop()!);
  for (const env of [r.c, r.p]) {
    assert.equal(env.RANDOM_LEAKY_TOKEN, undefined, 'unknown .env key must not reach process.env');
    assert.equal(env.DATABASE_URL, undefined, 'stale .env key must not reach process.env');
    assert.equal(env.ENCRYPTION_KEY, undefined, 'secret from .env must not reach process.env');
  }
  assert.equal(r.enc, 'from-file', 'secret from .env is readable via backendSecret');
  assert.equal(r.c.GEMINI_API_KEY, 'gem', 'provider key passes (dev fallback for the agent)');
  assert.equal(r.c.CRUX_LOCAL_LLM_HOSTS, 'h', 'listed CRUX_* override passes');
  assert.equal(r.c.CRUX_SESSION_ID, undefined, 'unlisted CRUX_* (per-spawn) is ignored');
  assert.equal(r.c.LOG_LEVEL, 'debug', 'LOG_LEVEL from .env is honoured');
  assert.equal(r.c.CORS_ORIGIN, 'from-shell', 'real env wins over .env');
  console.log('smoke-env-file: ok');
} finally {
  fs.rmSync(dir, { recursive: true, force: true });
}
