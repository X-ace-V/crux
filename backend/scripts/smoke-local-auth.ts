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
process.env.BETTER_AUTH_SECRET = 's'.repeat(64);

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
  check('correct bearer -> identity', ok.status === 200 && ok.user?.slug === 'local' && ok.user?.device === 'desktop');
  check('correct ?token= on GET -> identity', (await run({}, { token })).status === 200);
  check('?token= on POST -> 401', (await run({}, { token }, 'POST')).status === 401);
  check('missing token -> 401', (await run({})).status === 401);
  check('wrong token (same length) -> 401', (await run({ authorization: `Bearer ${'b'.repeat(64)}` })).status === 401);
  check('different-length token -> 401', (await run({ authorization: 'Bearer short' })).status === 401);

  await guardChecks(token);

  if (failed > 0) {
    console.error(`\n${failed} check(s) failed`);
    process.exit(1);
  }
  console.log('\nall local-auth checks passed');
  process.exit(0); // route imports leave timers running
};

// Real Fastify router + the server-local onRequest guard, driven with inject().
const guardChecks = async (token: string) => {
  const { default: Fastify } = await import('fastify');
  const { guardLocalRequest, isAllowedLocalHost } = await import('../auth/localRequestGuard.js');
  const { opencodeOAuthCallbackRoute, mcpOAuthCallbackRoute, pendingOAuthFlows } = await import('../routes/mcp/oauthFlows.js');
  const { buildCustomOAuthState } = await import('../services/mcp/mcpAuth.js');
  const port = 47561;
  const app = Fastify();
  app.addHook('onRequest', async (req, reply) => { await guardLocalRequest(req, reply, port); });
  const ok = async () => ({ ok: true });
  for (const r of ['/api/health', '/api/sessions', '/api/live-assist', '/api/internal/connectors', '/agent/sessions', '/api/mcp-proxy/:mcpId']) app.get(r, ok);
  for (const r of ['/api/chat', '/api/chrome-mcp', '/api/internal/connectors/:id/activate']) app.post(r, ok);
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
  check('mcp-proxy open (forwards upstream auth)', (await hit('/api/mcp-proxy/x')) === 200);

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
  await app.close();
};

void main();
