// scripts/smoke-extension-pairing.ts
// Chrome extension pairing against a real Fastify + the local guard + the real pairing routes:
//   npx tsx scripts/smoke-extension-pairing.ts
// Runs against a throwaway data dir; never touches the real Crux data dir.

import fs from 'fs';
import os from 'os';
import path from 'path';

process.env.CRUX_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'crux-smoke-pair-'));
process.env.CRUX_LOCAL_TOKEN = 'a'.repeat(64);
process.env.INTERNAL_API_SECRET = 'i'.repeat(64);
process.env.OAUTH_STATE_SECRET = 's'.repeat(64);
process.env.ENCRYPTION_KEY = 'e'.repeat(64);
// A corrupt token-hash file left on disk must not count as paired.
fs.mkdirSync(path.join(process.env.CRUX_DATA_DIR, '.system'));
fs.writeFileSync(path.join(process.env.CRUX_DATA_DIR, '.system', 'extension-token.sha256'), 'not-a-hash\n');

let failed = 0;
const check = (name: string, cond: boolean) => {
  console.log(`${cond ? '✓' : '✗ FAIL'} ${name}`);
  if (!cond) failed++;
};

const main = async () => {
  const { default: Fastify } = await import('fastify');
  const { default: cors } = await import('@fastify/cors');
  const { guardLocalRequest, isAllowedCorsOrigin, LOCAL_SERVER_OPTIONS } = await import('../auth/localRequestGuard.js');
  const { registerExtensionPairingRoutes } = await import('../routes/extensionPairing.js');
  const port = 47561;
  const app = Fastify(LOCAL_SERVER_OPTIONS);
  await app.register(cors, { origin: (origin, cb) => cb(null, isAllowedCorsOrigin(origin)), credentials: true });
  await app.register(import('@fastify/rate-limit'), { global: false });
  app.addHook('onRequest', async (req, reply) => { await guardLocalRequest(req, reply, port); });
  const ok = async () => ({ ok: true });
  for (const r of ['/agent/sessions', '/api/sessions', '/api/mcp/image-proxy', '/api/settings/profile']) app.get(r, ok);
  registerExtensionPairingRoutes(app);

  const host = `127.0.0.1:${port}`;
  const extOrigin = 'chrome-extension://hbdgbgagpkpjffpklnamcljpakneikee';
  const install = { authorization: `Bearer ${'a'.repeat(64)}` };
  const req = async (method: 'GET' | 'POST' | 'DELETE', url: string, headers: Record<string, string> = {}, payload?: unknown) => {
    const res = await app.inject({ method, url, headers: { host, ...headers }, ...(payload ? { payload: payload as any } : {}) });
    return { status: res.statusCode, body: res.body ? JSON.parse(res.body) : {} };
  };
  const claim = (id: string, headers: Record<string, string> = { origin: extOrigin }) => req('POST', '/api/extension/pair/claim', headers, { id });
  const approve = (id: string, headers: Record<string, string> = install) => req('POST', '/api/extension/pair/approve', headers, { id });

  const id = 'f'.repeat(64);
  check('not paired at start (corrupt hash file)', (await req('GET', '/api/extension/pair', install)).body.paired === false);
  check('claim before approval -> 404, no token', (await claim(id)).status === 404);
  check('approve without install token -> 401', (await approve(id, {})).status === 401);
  check('approve with short id -> 400', (await approve('short')).status === 400);
  check('approve -> 200', (await approve(id)).status === 200);
  check('claim from web origin -> 403', (await claim(id, { origin: 'https://evil.example' })).status === 403);
  check('claim from other extension -> 403', (await claim(id, { origin: 'chrome-extension://someotherextensionid' })).status === 403);
  check('claim without Origin -> 403', (await claim(id, {})).status === 403);
  check('claim with bad Host -> 403', (await claim(id, { origin: extOrigin, host: 'evil.example' })).status === 403);
  const first = await claim(id);
  const token: string = first.body.token;
  check('claim after approval -> token', first.status === 200 && typeof token === 'string' && token.length === 64);
  check('second claim -> 404', (await claim(id)).status === 404);
  check('token stored hashed, not plain', !fs.readFileSync(path.join(process.env.CRUX_DATA_DIR!, '.system', 'extension-token.sha256'), 'utf8').includes(token));

  const ext = { authorization: `Bearer ${token}` };
  check('extension token on /agent/* -> 200', (await req('GET', '/agent/sessions', ext)).status === 200);
  check('extension ?token= on image proxy -> 200', (await req('GET', `/api/mcp/image-proxy?token=${token}`)).status === 200);
  check('extension token on /api/sessions -> 401', (await req('GET', '/api/sessions', ext)).status === 401);
  check('extension token on settings -> 401', (await req('GET', '/api/settings/profile', ext)).status === 401);
  check('extension token cannot approve pairings', (await approve('g'.repeat(64), ext)).status === 401);
  check('extension token cannot revoke', (await req('DELETE', '/api/extension/pair', ext)).status === 401);
  check('install token still works on /agent/*', (await req('GET', '/agent/sessions', install)).status === 200);
  check('paired status', (await req('GET', '/api/extension/pair', install)).body.paired === true);

  // Expired approval
  const late = 'e'.repeat(64);
  await approve(late);
  const realNow = Date.now;
  Date.now = () => realNow() + 3 * 60_000;
  check('claim after TTL -> 404', (await claim(late)).status === 404);
  Date.now = realNow;
  check('expired id stays dead', (await claim(late)).status === 404);

  // Revoke
  check('revoke -> 200', (await req('DELETE', '/api/extension/pair', install)).status === 200);
  check('revoked token -> 401', (await req('GET', '/agent/sessions', ext)).status === 401);
  check('not paired after revoke', (await req('GET', '/api/extension/pair', install)).body.paired === false);

  // Re-pair replaces the old token
  const a = 'a1'.repeat(32), b = 'b2'.repeat(32);
  await approve(a); const t1 = (await claim(a)).body.token;
  await approve(b); const t2 = (await claim(b)).body.token;
  check('re-pair: old token -> 401, new -> 200',
    (await req('GET', '/agent/sessions', { authorization: `Bearer ${t1}` })).status === 401
    && (await req('GET', '/agent/sessions', { authorization: `Bearer ${t2}` })).status === 200);

  await app.close();
  if (failed) {
    console.error(`${failed} check(s) failed`);
    process.exit(1);
  }
  console.log('all extension pairing checks passed');
};

void main();
