// scripts/smoke-local-auth.ts
// Smoke test for the local install-token auth + slug adoption rule:
//   npx tsx scripts/smoke-local-auth.ts
// Runs against throwaway temp dirs; never touches the real Crux data dir.

import fs from 'fs';
import os from 'os';
import path from 'path';

const tmp = (label: string) => fs.mkdtempSync(path.join(os.tmpdir(), `crux-smoke-${label}-`));
process.env.CRUX_DATA_DIR = tmp('data');
process.env.CRUX_LOCAL_TOKEN = 'a'.repeat(64);
process.env.INTERNAL_API_SECRET = 'i'.repeat(64);
process.env.OAUTH_STATE_SECRET = 's'.repeat(64);
process.env.ENCRYPTION_KEY = 'e'.repeat(64);
process.env.OPENCODE_SERVER_PASSWORD = 'opencode-pw';

let failed = 0;
const check = (name: string, cond: boolean) => {
  console.log(`${cond ? '✓' : '✗ FAIL'} ${name}`);
  if (!cond) failed++;
};

const makeUserDir = (dataDir: string, slug: string) => {
  fs.mkdirSync(path.join(dataDir, slug), { recursive: true });
  fs.writeFileSync(path.join(dataDir, slug, 'crux.db'), '');
};

const fakeReply = () => {
  const reply = { statusCode: 200, sent: false, code(c: number) { reply.statusCode = c; return reply; }, send() { reply.sent = true; return reply; } };
  return reply;
};

const run = async (headers: Record<string, string>, query: Record<string, string> = {}, method = 'GET') => {
  const { validateLocalToken } = await import('../auth/localTokenValidator.js');
  const req: any = { headers, query, method };
  const reply = fakeReply();
  await validateLocalToken(req, reply as any);
  return { status: reply.statusCode, user: req.authUser };
};

const main = async () => {
  const { resolveLocalSlug } = await import('../auth/localTokenValidator.js');

  // Slug adoption
  const none = tmp('none');
  fs.mkdirSync(path.join(none, '.system'));
  makeUserDir(none, '.hidden');
  check('no user folders -> local', resolveLocalSlug(none) === 'local');
  makeUserDir(none, 'someone');
  check('persisted choice is reused', resolveLocalSlug(none) === 'local');

  const one = tmp('one');
  makeUserDir(one, 'old-hosted-slug');
  fs.mkdirSync(path.join(one, 'not-a-user')); // no crux.db
  check('one user folder -> adopted', resolveLocalSlug(one) === 'old-hosted-slug');
  check('choice persisted to .local-slug', fs.readFileSync(path.join(one, '.local-slug'), 'utf8').trim() === 'old-hosted-slug');
  check('data folder not moved', fs.existsSync(path.join(one, 'old-hosted-slug', 'crux.db')));

  const many = tmp('many');
  makeUserDir(many, 'older');
  makeUserDir(many, 'newer');
  const past = new Date(Date.now() - 60_000);
  for (const p of ['older', 'older/crux.db']) fs.utimesSync(path.join(many, p), past, past);
  check('several user folders -> most recent', resolveLocalSlug(many) === 'newer');

  // Token check
  const token = 'a'.repeat(64);
  check('install token scrubbed from env', process.env.CRUX_LOCAL_TOKEN === undefined);
  const ok = await run({ authorization: `Bearer ${token}` });
  check('correct bearer -> identity', ok.status === 200 && ok.user?.slug === 'local');
  check('correct ?token= on GET -> identity', (await run({}, { token })).status === 200);
  check('?token= on POST -> 401', (await run({}, { token }, 'POST')).status === 401);
  check('missing token -> 401', (await run({})).status === 401);
  check('wrong token (same length) -> 401', (await run({ authorization: `Bearer ${'b'.repeat(64)}` })).status === 401);
  check('different-length token -> 401', (await run({ authorization: 'Bearer short' })).status === 401);

  await guardChecks(token);
  await childEnvChecks();
  await axHelperChecks();
  await errorStatusChecks();

  if (failed > 0) {
    console.error(`\n${failed} check(s) failed`);
    process.exit(1);
  }
  console.log('\nall local-auth checks passed');
  process.exit(0); // route imports leave timers running
};

// The server-local error handler keeps the real status of thrown plain objects (rate limiter).
const errorStatusChecks = async () => {
  const { default: Fastify } = await import('fastify');
  const { default: rateLimit } = await import('@fastify/rate-limit');
  const { LOCAL_SERVER_OPTIONS, localErrorHandler } = await import('../auth/localRequestGuard.js');
  const app = Fastify(LOCAL_SERVER_OPTIONS);
  await app.register(rateLimit, { max: 1, timeWindow: '1 minute', errorResponseBuilder: () => ({ statusCode: 429, error: 'Too Many Requests' }) });
  app.setErrorHandler(localErrorHandler);
  app.get('/x', async () => ({ ok: true }));
  app.get('/boom', { config: { rateLimit: false } }, async () => { throw new Error('boom'); });
  app.get('/boom-secret', { config: { rateLimit: false } }, async () => { throw new Error('/Users/x/secret path'); });
  app.get('/bad', { config: { rateLimit: false } }, async () => { throw Object.assign(new Error('name is required'), { statusCode: 400 }); });
  app.get('/obj', { config: { rateLimit: false } }, async () => { throw { statusCode: 403, secret: 'leak', message: { nested: 1 } }; });
  check('first request -> 200', (await app.inject({ url: '/x' })).statusCode === 200);
  const limited = await app.inject({ url: '/x' });
  check('rate-limited request -> HTTP 429', limited.statusCode === 429 && limited.json().statusCode === 429);
  check('thrown Error -> 500', (await app.inject({ url: '/boom' })).statusCode === 500);
  const boom = await app.inject({ url: '/boom-secret' });
  check('500 body is generic', boom.json().message === 'Internal error' && !boom.body.includes('secret'));
  const bad = await app.inject({ url: '/bad' });
  check('4xx Error keeps its message', bad.statusCode === 400 && bad.json().message === 'name is required');
  const obj = await app.inject({ url: '/obj' });
  check('thrown plain object not sent verbatim', obj.statusCode === 403 && !obj.body.includes('leak') && obj.json().message === 'Forbidden');
  check('429 body keeps the rate-limit message', /Rate limit|Too Many|exceeded/i.test(limited.json().message ?? ''));
  await app.close();
};

// Real Fastify router + the server-local onRequest guard, driven with inject().
const guardChecks = async (token: string) => {
  const { default: Fastify } = await import('fastify');
  const { guardLocalRequest, isAllowedLocalHost, isAllowedCorsOrigin, LOCAL_SERVER_OPTIONS } = await import('../auth/localRequestGuard.js');
  const { isLoopback } = await import('../routes/internal.js');
  const { default: cors } = await import('@fastify/cors');
  const { opencodeOAuthCallbackRoute, mcpOAuthCallbackRoute, pendingOAuthFlows } = await import('../routes/mcp/oauthFlows.js');
  const { buildCustomOAuthState } = await import('../services/mcp/mcpAuth.js');
  const { chatRoute } = await import('../routes/sessions/chat.js');
  const port = 47561;
  const app = Fastify(LOCAL_SERVER_OPTIONS);
  await app.register(cors, { origin: (origin, cb) => cb(null, isAllowedCorsOrigin(origin)), credentials: true });
  app.get('/api/health/ip', async (req) => ({ ip: req.ip, loopback: isLoopback(req) }));
  app.addHook('onRequest', async (req, reply) => { await guardLocalRequest(req, reply, port); });
  const ok = async () => ({ ok: true });
  for (const r of ['/api/health', '/api/sessions', '/api/live-assist', '/api/internal/connectors', '/agent/sessions', '/api/mcp-proxy/:mcpId']) app.get(r, ok);
  app.post('/api/chat', chatRoute as any);
  for (const r of ['/api/chrome-mcp', '/api/internal/connectors/:id/activate']) app.post(r, ok);
  app.get('/api/mcp/opencode-oauth/local-callback', opencodeOAuthCallbackRoute as any);
  app.get('/api/mcp/google/oauth/callback', mcpOAuthCallbackRoute as any);

  const host = `127.0.0.1:${port}`;
  const bearer = { authorization: `Bearer ${token}` };
  const hit = async (url: string, headers: Record<string, string> = {}, method: 'GET' | 'POST' = 'GET') =>
    (await app.inject({ method, url, headers: { host, ...headers }, ...(method === 'POST' ? { payload: {} } : {}) })).statusCode;

  // Path tricks without a token: the router may decode them to a real route, but never 200.
  const tricks = ['/%61pi/sessions', '/api/%73essions', '/%41PI/sessions', '/api%2Fsessions', '/api%2fsessions', '//api/sessions',
    '/api//sessions', '/api/sessions.', '/api/./sessions', '/api/x/../sessions', '/%61gent/sessions', '/%61pi/live-assist',
    '/%61pi/internal/connectors', '/api/%69nternal/connectors', '/nope'];
  for (const url of tricks) {
    const status = await hit(url);
    check(`GET ${url} without token -> ${status} (401/404)`, status === 401 || status === 404);
  }
  for (const url of ['/%61pi/chat', '/api/%63hat', '/%61pi/chrome-mcp', '/%61pi/internal/connectors/x/activate']) {
    const status = await hit(url, {}, 'POST');
    check(`POST ${url} without auth -> ${status} (401/404)`, status === 401 || status === 404);
  }
  check('token + unknown path -> 404', (await hit('/api/nope', bearer)) === 404);
  check('token + encoded known path -> 200', (await hit('/%61pi/sessions', bearer)) === 200);
  check('token + /api/sessions -> 200', (await hit('/api/sessions', bearer)) === 200);
  check('?token= on GET -> 200', (await hit(`/api/live-assist?token=${token}`)) === 200);
  check('/agent/* needs token', (await hit('/agent/sessions')) === 401 && (await hit('/agent/sessions', bearer)) === 200);
  check('health open', (await hit('/api/health')) === 200);
  // Crux is free: no paywall in front of the real chat route (empty body -> 400 validation).
  check('token + POST /api/chat -> 400, not 402', (await hit('/api/chat', bearer, 'POST')) === 400);
  check('mcp-proxy without internal secret -> 401', (await hit('/api/mcp-proxy/x')) === 401);
  check('mcp-proxy with internal secret -> 200', (await hit('/api/mcp-proxy/x', { 'x-internal-secret': 'i'.repeat(64) })) === 200);
  check('mcp-proxy with the install token only -> 401', (await hit('/api/mcp-proxy/x', { authorization: `Bearer ${'a'.repeat(64)}` })) === 401);

  // Host allowlist (DNS rebinding)
  for (const bad of ['evil.example', `evil.example:${port}`, '127.0.0.1:1', `127.0.0.1.nip.io:${port}`, '127.0.0.1']) {
    check(`Host ${bad} -> 403`, (await hit('/api/sessions', { ...bearer, host: bad })) === 403);
  }
  check('bad Host on health -> 403', (await hit('/api/health', { host: 'evil.example' })) === 403);
  check('bad Host on chrome-mcp -> 403', (await hit('/api/chrome-mcp', { host: 'evil.example', 'x-internal-secret': 'i'.repeat(64) }, 'POST')) === 403);
  check('no Host -> rejected', !isAllowedLocalHost(undefined, port) && !isAllowedLocalHost('', port));
  check('localhost and [::1] Hosts allowed', (await hit('/api/sessions', { ...bearer, host: `localhost:${port}` })) === 200
    && (await hit('/api/sessions', { ...bearer, host: `[::1]:${port}` })) === 200);

  // Internal secret (opencode plugin tools + chrome MCP client)
  const secret = { 'x-internal-secret': 'i'.repeat(64) };
  check('internal without secret -> 401', (await hit('/api/internal/connectors')) === 401);
  check('internal with install token only -> 401', (await hit('/api/internal/connectors', bearer)) === 401);
  check('internal with wrong secret -> 401', (await hit('/api/internal/connectors', { 'x-internal-secret': 'j'.repeat(64) })) === 401);
  check('internal with secret -> 200', (await hit('/api/internal/connectors', secret)) === 200);
  check('chrome-mcp without secret -> 401', (await hit('/api/chrome-mcp', {}, 'POST')) === 401);
  check('chrome-mcp with secret -> 200', (await hit('/api/chrome-mcp', secret, 'POST')) === 200);

  // opencode OAuth callback trusts the stored flow, not the unsigned state's mcp
  pendingOAuthFlows.set('n1', { mcpId: 'canva', userId: 'local', codeVerifier: 'v', clientId: 'c', tokenEndpoint: 'http://127.0.0.1:1/token', redirectUri: 'r', createdAt: Date.now() });
  const forged = Buffer.from(JSON.stringify({ mcp: 'gmail', nonce: 'n1' })).toString('base64');
  check('opencode oauth callback with mismatched mcpId -> 400', (await hit(`/api/mcp/opencode-oauth/local-callback?code=x&state=${encodeURIComponent(forged)}`)) === 400);
  check('mismatched flow is consumed', !pendingOAuthFlows.has('n1'));

  // Google custom OAuth state is one-time (unknown mcp -> 404 after the state is accepted)
  const state = encodeURIComponent(buildCustomOAuthState('no-such-mcp', 'local'));
  check('custom oauth state accepted once', (await hit(`/api/mcp/google/oauth/callback?code=x&state=${state}`)) === 404);
  check('custom oauth state replay -> 400', (await hit(`/api/mcp/google/oauth/callback?code=x&state=${state}`)) === 400);
  // CORS: parsed origin, not a prefix match
  const preflight = async (origin: string) => (await app.inject({ method: 'OPTIONS', url: '/api/sessions',
    headers: { host, origin, 'access-control-request-method': 'GET' } })).headers['access-control-allow-origin'];
  check('CORS allows http://localhost:5173', (await preflight('http://localhost:5173')) === 'http://localhost:5173');
  check('CORS allows http://127.0.0.1:5173', (await preflight('http://127.0.0.1:5173')) === 'http://127.0.0.1:5173');
  for (const bad of ['http://localhost:5173.evil.com', 'http://127.0.0.1:80.evil.com', 'https://localhost:5173', 'http://localhost.evil.com',
    'http://user@localhost:5173', 'chrome-extension://someotherextensionid', 'null']) {
    check(`CORS rejects ${bad}`, (await preflight(bad)) === undefined && !isAllowedCorsOrigin(bad));
  }

  // Repeated query params arrive as arrays: the result page must not throw
  for (const cb of ['/api/mcp/google/oauth/callback', '/api/mcp/opencode-oauth/local-callback']) {
    const res = await app.inject({ method: 'GET', url: `${cb}?error=a%3Cb&error=c`, headers: { host } });
    check(`${cb} ?error=a&error=b -> 400 page`, res.statusCode === 400 && res.body.includes('a&lt;b') && !res.body.includes('a<b'));
  }

  // trustProxy off: X-Forwarded-For cannot fake a loopback peer (or hide one)
  const ip = async (remoteAddress: string, xff?: string) => JSON.parse((await app.inject({ method: 'GET', url: '/api/health/ip',
    remoteAddress, headers: { host, ...bearer, ...(xff ? { 'x-forwarded-for': xff } : {}) } })).body);
  const spoofed = await ip('10.0.0.5', '127.0.0.1');
  check('X-Forwarded-For 127.0.0.1 from remote peer -> not loopback', spoofed.ip === '10.0.0.5' && spoofed.loopback === false);
  const real = await ip('127.0.0.1', '10.0.0.5');
  check('X-Forwarded-For ignored for loopback peer', real.ip === '127.0.0.1' && real.loopback === true);
  await app.close();
};

// Backend-only secrets are scrubbed from process.env at boot, so no child (opencode,
// agent shells, plugin loaders, helper CLIs) can inherit them, even without an explicit env.
const childEnvChecks = async () => {
  const { BACKEND_ONLY_SECRETS, backendSecret, childProcessEnv } = await import('../config/env.js');
  const left = BACKEND_ONLY_SECRETS.filter((key) => key in process.env);
  check(`process.env has no backend-only secrets after boot${left.length ? ` (left: ${left.join(', ')})` : ''}`, left.length === 0);
  check('backend still reads them via backendSecret', backendSecret('INTERNAL_API_SECRET') === 'i'.repeat(64)
    && backendSecret('OPENCODE_SERVER_PASSWORD') === 'opencode-pw');
  process.env.ENCRYPTION_KEY = 'set-again-later';
  check('childProcessEnv still drops a re-set secret', !('ENCRYPTION_KEY' in childProcessEnv()) && childProcessEnv().PATH === process.env.PATH);
  delete process.env.ENCRYPTION_KEY;
};

// Dev AX helper lives under the data dir and is rebuilt when its source is newer.
// Packaged: the bundled helper is used as-is and nothing is ever compiled.
const axHelperChecks = async () => {
  const { HELPER_BINARY, isHelperFresh, prepareHelper } = await import('../services/liveAssist/ax/axGrounding.js');
  if (!process.env.CRUX_AX_HELPER_PATH) {
    check('ax helper path is under CRUX_DATA_DIR/.system', HELPER_BINARY.startsWith(path.join(process.env.CRUX_DATA_DIR!, '.system') + path.sep));
  }
  let compiled = 0;
  const compile = async () => { compiled++; };
  const pdir = tmp('ax-packaged');
  const bundled = path.join(pdir, 'crux-ax-snapshot');
  const noSource = path.join(pdir, 'missing.swift');
  const devBin = path.join(pdir, 'dev-bin');
  check('packaged: missing bundled helper -> unavailable', !(await prepareHelper({ bundled, source: noSource, binary: devBin, compile })));
  fs.writeFileSync(bundled, 'bin');
  check('packaged: bundled helper present -> ready', await prepareHelper({ bundled, source: noSource, binary: devBin, compile }));
  check('no source (packaged without CRUX_AX_HELPER_PATH) -> unavailable', !(await prepareHelper({ bundled: '', source: noSource, binary: devBin, compile })));
  check('packaged paths never compile', compiled === 0);
  const devSrc = path.join(pdir, 'dev.swift');
  fs.writeFileSync(devSrc, 'print(1)');
  check('dev: source present + no binary -> compiles', (await prepareHelper({ bundled: '', source: devSrc, binary: devBin, compile })) && compiled === 1);
  const dir = tmp('ax');
  const bin = path.join(dir, 'helper');
  const src = path.join(dir, 'helper.swift');
  fs.writeFileSync(src, 'print(1)');
  check('missing helper is not fresh', !isHelperFresh(bin, src));
  fs.writeFileSync(bin, 'built-binary');
  fs.utimesSync(src, new Date(Date.now() - 60_000), new Date(Date.now() - 60_000));
  check('helper newer than source is fresh', isHelperFresh(bin, src));
  fs.utimesSync(src, new Date(Date.now() + 60_000), new Date(Date.now() + 60_000));
  check('changed source makes helper stale', !isHelperFresh(bin, src));
};

void main();
