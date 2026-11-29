// scripts/smoke-connectors.ts
// Connectors run on the user's own credentials, fully locally:
//   npx tsx scripts/smoke-connectors.ts
// Real Fastify + local guard + the real connector routes, throwaway data dir,
// a fake OAuth server on loopback (no network).

import fs from 'fs';
import http from 'http';
import os from 'os';
import path from 'path';
import crypto from 'crypto';
import type { AddressInfo } from 'net';

const port = 47561;
process.env.CRUX_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'crux-smoke-conn-'));
process.env.CRUX_BACKEND_PORT = String(port);
process.env.CRUX_LOCAL_TOKEN = 'a'.repeat(64);
process.env.INTERNAL_API_SECRET = 'i'.repeat(64);
process.env.OAUTH_STATE_SECRET = 's'.repeat(64);
process.env.ENCRYPTION_KEY = 'e'.repeat(64);
// A leftover platform client in the env must never be used as a fallback.
process.env.GOOGLE_CLIENT_ID = 'platform-id.apps.googleusercontent.com';

// A legacy install: world-readable dirs/files and plaintext custom MCP secrets.
const dataDir = process.env.CRUX_DATA_DIR;
const legacyDir = path.join(dataDir, 'local');
const legacyFile = path.join(legacyDir, 'custom-mcps.json');
fs.mkdirSync(legacyDir, { mode: 0o755 });
fs.chmodSync(dataDir, 0o755);
const legacyEnvValue = 'legacy-env-secret-value';
const legacyClientSecret = 'legacy-client-secret-value';
fs.writeFileSync(legacyFile, JSON.stringify({
  legacy: { id: 'legacy', name: 'Legacy', type: 'local', authType: 'custom_oauth', command: ['node', 'x.js'], env: { API_KEY: legacyEnvValue }, clientId: 'cid', clientSecret: legacyClientSecret, isCustom: true, addedAt: '2026-01-01T00:00:00.000Z' },
}), { mode: 0o644 });
fs.chmodSync(legacyFile, 0o644);
// Deeper legacy entries: nested dirs/files, an executable, a symlink out of the data dir, node_modules.
const deepFile = path.join(legacyDir, 'deep', 'a', 'note.md');
fs.mkdirSync(path.dirname(deepFile), { recursive: true, mode: 0o755 });
fs.writeFileSync(deepFile, 'x', { mode: 0o644 });
const legacyBin = path.join(dataDir, '.system', 'bin', 'tool');
fs.mkdirSync(path.dirname(legacyBin), { recursive: true, mode: 0o755 });
fs.writeFileSync(legacyBin, '#!/bin/sh', { mode: 0o755 });
const outsideFile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'crux-smoke-outside-')), 'shared.txt');
fs.writeFileSync(outsideFile, 'x', { mode: 0o644 });
fs.symlinkSync(outsideFile, path.join(legacyDir, 'link'));
const nmFile = path.join(legacyDir, 'node_modules', 'pkg', 'x.js');
fs.mkdirSync(path.dirname(nmFile), { recursive: true, mode: 0o755 });
fs.writeFileSync(nmFile, 'x', { mode: 0o644 });
// Leftovers of removed features, deleted at boot.
const legacyQueue = path.join(dataDir, 'analytics-queue.jsonl');
const legacySig = path.join(dataDir, '.system', 'bin', 'crux-ax-snapshot.sig');
fs.writeFileSync(legacyQueue, '{}\n');
fs.writeFileSync(legacySig, 'x');
for (const p of [deepFile, legacyBin, outsideFile, nmFile]) fs.chmodSync(p, fs.statSync(p).mode & 0o777);
const mode = (p: string) => fs.statSync(p).mode & 0o777;

let failed = 0;
const check = (name: string, cond: boolean) => {
  console.log(`${cond ? '✓' : '✗ FAIL'} ${name}`);
  if (!cond) failed++;
};

const filesContain = (dir: string, needle: string): boolean =>
  fs.readdirSync(dir, { withFileTypes: true }).some((e) => {
    const p = path.join(dir, e.name);
    return e.isDirectory() ? filesContain(p, needle) : fs.readFileSync(p).includes(needle);
  });

const main = async () => {
  const { default: Fastify } = await import('fastify');
  const { guardLocalRequest, LOCAL_SERVER_OPTIONS } = await import('../auth/localRequestGuard.js');
  const { loadMCPAuthConfigs, MCP_AUTH_CONFIGS, getMCPAuthConfig, generateCustomOAuthUrl, initCustomMCPs, addCustomMCP } = await import('../services/mcp/mcpAuth.js');
  const { saveGoogleByokRoute, googleOauthStartRoute } = await import('../routes/mcp/googleByok.js');
  const { connectMCPRoute } = await import('../routes/mcp/connectorLifecycle.js');
  const { addCustomMCPRoute, getCustomMCPsRoute } = await import('../routes/mcp/customConnectors.js');
  const { getAllMCPsRoute, getAvailableMCPsRoute } = await import('../routes/mcp/connectorStatus.js');
  const { mcpOAuthCallbackRoute, opencodeOAuthCallbackRoute } = await import('../routes/mcp/oauthFlows.js');
  const { saveConnectorAuthData, markConnectorConnected } = await import('../services/mcp/connectors.js');
  const { ensureCruxRootDir } = await import('../services/storage/storage.js');
  const { connectMcpIfNeeded } = await import('../services/mcp/sessionMcp.js');
  const { getLocalIdentity } = await import('../auth/localTokenValidator.js');
  const { initDatabase, runDbContextSync, runWithUserDb } = await import('../services/storage/database.js');
  const { restrictUmask, withLaunchUmask } = await import('../config/env.js');
  const launchUmask = process.umask(0o022); process.umask(launchUmask);
  restrictUmask(); // boot, as server-local.ts
  ensureCruxRootDir();
  check('boot deletes analytics-queue.jsonl and .sig leftovers', !fs.existsSync(legacyQueue) && !fs.existsSync(legacySig) && fs.existsSync(legacyBin));
  loadMCPAuthConfigs();
  const { id: userId, slug } = getLocalIdentity();
  await initDatabase(slug);

  // ── Boot: owner-only perms, legacy plaintext secrets encrypted ──
  check('boot: data root 0700', mode(dataDir) === 0o700);
  check('boot: user dir 0700', mode(legacyDir) === 0o700);
  check('boot: legacy custom-mcps.json 0600', mode(legacyFile) === 0o600);
  check('crux.db 0600', mode(path.join(legacyDir, 'crux.db')) === 0o600);
  check('boot: nested legacy dirs 0700 / file 0600', mode(path.join(legacyDir, 'deep')) === 0o700 && mode(path.dirname(deepFile)) === 0o700 && mode(deepFile) === 0o600);
  check('boot: executable keeps owner exec (0700)', mode(legacyBin) === 0o700);
  check('boot: symlink target outside the data dir untouched', mode(outsideFile) === 0o644);
  check('boot: node_modules dir 0700, its contents skipped', mode(path.join(legacyDir, 'node_modules')) === 0o700 && mode(nmFile) === 0o644);
  const { ensureMarkdownMemoryFiles, getSoulPath } = await import('../services/memory/markdownMemory.js');
  ensureMarkdownMemoryFiles(slug);
  check('memory files created after boot 0600 in a 0700 dir', mode(getSoulPath(slug)) === 0o600 && mode(path.dirname(getSoulPath(slug))) === 0o700);
  const { addCustomSkill } = await import('../services/skills/customSkills.js');
  addCustomSkill({ scope: 'global', userId: slug, files: { 'SKILL.md': Buffer.from('---\nname: perm-test\ndescription: d\n---\nbody') } });
  const skillMd = (function find(dir: string): string | null {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) { const f = find(p); if (f) return f; } else if (e.name === 'SKILL.md' && p.includes('perm-test')) return p;
    }
    return null;
  })(dataDir);
  check('skill file created after boot 0600 in a 0700 dir', !!skillMd && mode(skillMd) === 0o600 && mode(path.dirname(skillMd)) === 0o700);
  const { execSync } = await import('child_process');
  const childFile = path.join(path.dirname(outsideFile), 'from-child.txt');
  withLaunchUmask(() => execSync(`touch ${JSON.stringify(childFile)}`));
  check('agent children get the launch umask', mode(childFile) === (0o666 & ~launchUmask));
  check('backend umask restored after a child spawn', (() => { const f = path.join(dataDir, 'after-child'); fs.writeFileSync(f, ''); return mode(f) === 0o600; })());
  initCustomMCPs(slug);
  const legacyRaw = fs.readFileSync(legacyFile, 'utf-8');
  check('legacy env + clientSecret no longer plaintext on disk', !legacyRaw.includes(legacyEnvValue) && !legacyRaw.includes(legacyClientSecret) && !legacyRaw.includes('clientId'));
  check('legacy env still decrypts for the runtime', getMCPAuthConfig('legacy')?.env?.API_KEY === legacyEnvValue && getMCPAuthConfig('legacy')?.authType === 'none');
  check('rewritten custom-mcps.json still 0600', mode(legacyFile) === 0o600);

  // Fake MCP authorization server for the DCR flow.
  const fake = http.createServer((req, res) => {
    const base = `http://127.0.0.1:${(fake.address() as AddressInfo).port}`;
    res.setHeader('content-type', 'application/json');
    if (req.url === '/.well-known/oauth-authorization-server') {
      res.end(JSON.stringify({ authorization_endpoint: `${base}/authorize`, token_endpoint: `${base}/token`, registration_endpoint: `${base}/register` }));
    } else if (req.url === '/register') {
      let body = '';
      req.on('data', (c) => { body += c; });
      req.on('end', () => { (fake as any).lastRegistration = JSON.parse(body); res.end(JSON.stringify({ client_id: 'dcr-client' })); });
    } else if (req.url === '/token' || req.url === '/gtoken') {
      let body = '';
      req.on('data', (c) => { body += c; });
      req.on('end', () => {
        (fake as any).tokenBodies = [...((fake as any).tokenBodies || []), { url: req.url, body: new URLSearchParams(body) }];
        // Google token exchange fails on purpose (a success would start preflight against real Google).
        res.end(JSON.stringify(req.url === '/token' ? { access_token: 'oauth-access-token', token_type: 'Bearer' } : { error: 'invalid_grant', error_description: 'bad code' }));
      });
    } else { res.statusCode = 404; res.end('{}'); }
  });
  await new Promise<void>((r) => fake.listen(0, '127.0.0.1', r));
  const fakeBase = `http://127.0.0.1:${(fake.address() as AddressInfo).port}`;
  MCP_AUTH_CONFIGS['fake-dcr'] = { id: 'fake-dcr', name: 'Fake DCR', url: `${fakeBase}/mcp`, authType: 'opencode_oauth' };

  const app = Fastify(LOCAL_SERVER_OPTIONS);
  await app.register(import('@fastify/rate-limit'), { global: false });
  app.addHook('onRequest', async (req, reply) => { await guardLocalRequest(req, reply, port); });
  app.addHook('onRequest', (_req, _reply, done) => runDbContextSync(slug, () => done()));
  app.post('/api/mcp/google/credentials', saveGoogleByokRoute);
  app.get('/api/mcp/google/oauth/start', googleOauthStartRoute);
  app.post('/api/mcp/:id/connect', connectMCPRoute as any);
  app.get('/api/mcp/custom', getCustomMCPsRoute);
  app.post('/api/mcp/custom', addCustomMCPRoute as any);
  app.get('/api/mcp/all', getAllMCPsRoute);
  app.get('/api/connectors/:service/status', (await import('../routes/oauth.js')).getStatusRoute as any);
  app.get('/api/connectors', (await import('../routes/oauth.js')).getConnectorsRoute as any);
  app.get('/api/mcp/available', getAvailableMCPsRoute);
  app.get('/api/mcp/google/oauth/callback', mcpOAuthCallbackRoute as any);
  app.get('/api/mcp/opencode-oauth/local-callback', opencodeOAuthCallbackRoute as any);
  (await import('../routes/mcp/remoteMcpProxy.js')).registerRemoteMcpProxy(app);

  const headers = { host: `127.0.0.1:${port}`, authorization: `Bearer ${'a'.repeat(64)}` };
  const req = async (method: 'GET' | 'POST', url: string, payload?: unknown) => {
    const res = await app.inject({ method, url, headers, ...(payload ? { payload: payload as any } : {}) });
    let body: any = {};
    try { body = res.body ? JSON.parse(res.body) : {}; } catch { body = { raw: res.body }; }
    return { status: res.statusCode, body, raw: res.body };
  };
  // Callbacks come from the system browser: no token.
  const browserGet = async (url: string) => (await app.inject({ method: 'GET', url, headers: { host: `localhost:${port}` } })).statusCode;
  const listed = async (id: string) => (await req('GET', '/api/mcp/all')).body.mcps.find((m: any) => m.id === id);
  const localCallback = `http://localhost:${port}/api/mcp/google/oauth/callback`;

  // ── Google: no user creds -> clear error, no platform fallback ──
  const noByokStart = await req('GET', '/api/mcp/google/oauth/start');
  check('google start without BYOK -> 400 byok_required', noByokStart.status === 400 && noByokStart.body.error === 'byok_required');
  const noByokConnect = await req('POST', '/api/mcp/gmail/connect', {});
  check('gmail connect without BYOK -> 400 byok_required', noByokConnect.status === 400 && noByokConnect.body.error === 'byok_required');
  check('no env client_id fallback for gmail', (await runWithUserDb(slug, () => generateCustomOAuthUrl('gmail', localCallback, userId))) === null);

  // ── Google BYOK: user's client_id + local redirect ──
  const userClientId = 'user-123.apps.googleusercontent.com';
  check('save BYOK -> 200', (await req('POST', '/api/mcp/google/credentials', { clientId: userClientId, clientSecret: 'user-secret' })).status === 200);
  const start = await req('GET', '/api/mcp/google/oauth/start');
  const authUrl = new URL(start.body.authUrl);
  check('google start -> accounts.google.com', authUrl.origin === 'https://accounts.google.com');
  check('google start uses the user client_id', authUrl.searchParams.get('client_id') === userClientId);
  check('google start uses the local redirect_uri', authUrl.searchParams.get('redirect_uri') === localCallback && start.body.redirectUri === localCallback);
  check('google start carries a signed state', !!authUrl.searchParams.get('state'));
  const challenge = authUrl.searchParams.get('code_challenge');
  check('google start has S256 PKCE challenge', authUrl.searchParams.get('code_challenge_method') === 'S256' && /^[A-Za-z0-9_-]{43}$/.test(challenge || ''));
  (getMCPAuthConfig('gmail') as any).tokenUrl = `${fakeBase}/gtoken`;
  const gState = encodeURIComponent(authUrl.searchParams.get('state')!);
  check('google callback with a bad code -> 400', (await browserGet(`/api/mcp/google/oauth/callback?code=c0de&state=${gState}`)) === 400);
  const gBody = (fake as any).tokenBodies?.find((t: any) => t.url === '/gtoken')?.body as URLSearchParams | undefined;
  const verifier = gBody?.get('code_verifier') || '';
  check('google token exchange sends the PKCE verifier', !!verifier && crypto.createHash('sha256').update(verifier).digest('base64url') === challenge);
  check('google token failure surfaces as authError', (await listed('gmail'))?.authError === 'bad code');
  const start2 = new URL((await req('GET', '/api/mcp/google/oauth/start')).body.authUrl);
  check('a new google sign-in clears the error', !(await listed('gmail'))?.authError);
  check('google ?error= with its state -> authError', (await browserGet(`/api/mcp/google/oauth/callback?error=access_denied&state=${encodeURIComponent(start2.searchParams.get('state')!)}`)) === 400
    && (await listed('gmail'))?.authError === 'access_denied');

  // ── Legacy GitHub OAuth row: shows disconnected, Connect asks for a PAT ──
  await runWithUserDb(slug, async () => {
    await saveConnectorAuthData(userId, 'github', { credentials: { accessToken: 'gho_legacyOAuthToken' } });
    await markConnectorConnected(userId, 'github');
  });
  check('legacy github OAuth row lists as disconnected', (await listed('github'))?.connected === false);
  check('legacy github row not in the plus menu', !(await req('GET', '/api/mcp/available')).body.mcps.some((m: any) => m.id === 'github'));
  check('legacy github row: /api/connectors/github/status not connected', (await req('GET', '/api/connectors/github/status')).body.connected === false);
  check('legacy github row: /api/connectors lists it disconnected', (await req('GET', '/api/connectors')).body.connectors?.find((c: any) => c.id === 'github')?.connected === false);

  // ── GitHub: PAT via api_key ──
  check('github is api_key (no OAuth client)', getMCPAuthConfig('github')?.authType === 'api_key' && !(getMCPAuthConfig('github') as any)?.clientId);
  const noPat = await req('POST', '/api/mcp/github/connect', {});
  check('github connect without PAT -> 400 api_key_required', noPat.status === 400 && noPat.body.error === 'api_key_required');
  const pat = 'ghp_smokeTestToken1234567890';
  const withPat = await req('POST', '/api/mcp/github/connect', { apiKey: `  ${pat} ` });
  check('github connect with PAT -> success (pending, no session)', withPat.status === 200 && withPat.body.success === true);
  check('PAT not stored in plaintext anywhere in the data dir', !filesContain(process.env.CRUX_DATA_DIR!, pat));

  const added: any[] = [];
  const fakeSession: any = {
    userId,
    connectedMcpIds: new Set(),
    activeMcpIds: new Set(),
    client: {
      mcp: { add: async ({ body }: any) => { added.push(body); return { data: {} }; }, connect: async () => ({ data: {} }) },
    },
  };
  await runWithUserDb(slug, () => connectMcpIfNeeded(fakeSession, 'github'));
  const gh = added.find((b) => b.name === 'github')?.config;
  check('opencode MCP config for github sends Authorization: Bearer <PAT>', gh?.type === 'remote' && gh?.oauth === false && gh?.headers?.Authorization === `Bearer ${pat}`);

  // ── DCR (opencode_oauth): local callback ──
  const dcr = await req('POST', '/api/mcp/fake-dcr/connect', {});
  const dcrUrl = dcr.body.authUrl ? new URL(dcr.body.authUrl) : null;
  const dcrCallback = `http://localhost:${port}/api/mcp/opencode-oauth/local-callback`;
  check('DCR connect -> auth_required with authorize URL', dcr.status === 400 && dcr.body.error === 'auth_required' && dcrUrl?.origin + dcrUrl!.pathname === `${fakeBase}/authorize`);
  check('DCR authorize URL uses the local callback', dcrUrl?.searchParams.get('redirect_uri') === dcrCallback);
  check('DCR registration uses the local callback', JSON.stringify((fake as any).lastRegistration?.redirect_uris) === JSON.stringify([dcrCallback]));
  check('DCR ?error= with its state -> authError', (await browserGet(`/api/mcp/opencode-oauth/local-callback?error=access_denied&state=${encodeURIComponent(dcrUrl!.searchParams.get('state')!)}`)) === 400
    && (await listed('fake-dcr'))?.authError === 'access_denied');
  const forged = Buffer.from(JSON.stringify({ mcp: 'notion', nonce: 'x' })).toString('base64');
  check('?error= with an unknown state flags nothing', (await browserGet(`/api/mcp/opencode-oauth/local-callback?error=boom&state=${encodeURIComponent(forged)}`)) === 400
    && !(await listed('notion'))?.authError);

  // ── Custom MCP with a header: encrypted at rest, never returned, sent on registration ──
  const headerValue = 'Bearer custom-header-secret-1234';
  const addHdr = await req('POST', '/api/mcp/custom', { name: 'Hdr MCP', url: `${fakeBase}/hdr`, headers: { Authorization: headerValue } });
  check('add custom MCP with header -> 200, no auth step', addHdr.status === 200 && addHdr.body.authRequired === false);
  check('header value not in the add response', !addHdr.raw.includes(headerValue));
  const customList = await req('GET', '/api/mcp/custom');
  const hdrRow = customList.body.mcps.find((m: any) => m.id === 'hdr-mcp');
  check('GET custom MCPs: header name + set flag, no value', !customList.raw.includes(headerValue) && JSON.stringify(hdrRow?.headers) === JSON.stringify([{ name: 'Authorization', set: true }]));
  check('GET custom MCPs: legacy env value not returned', !customList.raw.includes(legacyEnvValue));
  check('header value not in /mcp/all', !(await req('GET', '/api/mcp/all')).raw.includes(headerValue));
  check('header value not plaintext anywhere in the data dir', !filesContain(dataDir, headerValue) && !filesContain(dataDir, 'custom-header-secret'));
  check('header-only custom MCP is connected', (await listed('hdr-mcp'))?.connected === true);
  check('bad header name -> 400', (await req('POST', '/api/mcp/custom', { name: 'Bad', url: `${fakeBase}/b`, headers: { 'Bad Name': 'v' } })).status === 400);
  check('name that slugs to nothing -> 400', (await req('POST', '/api/mcp/custom', { name: '!!!', command: 'node' })).status === 400);
  for (const [what, env] of [['NUL in value', { A: 'x\u0000y' }], ['non-string value', { A: 1 }], ['bad name', { 'A-B': 'x' }], ['huge value', { A: 'v'.repeat(9000) }]] as const) {
    check(`env ${what} -> 400`, (await req('POST', '/api/mcp/custom', { name: `Env ${what}`, command: 'node', env })).status === 400);
  }
  check('header value with CRLF -> 400', (await req('POST', '/api/mcp/custom', { name: 'Bad', url: `${fakeBase}/b`, headers: { X: 'a\r\nb' } })).status === 400);
  await runWithUserDb(slug, () => connectMcpIfNeeded(fakeSession, 'hdr-mcp'));
  const hdrCfg = added.find((b) => b.name === 'hdr-mcp')?.config;
  check('custom header reaches the opencode MCP registration', hdrCfg?.type === 'remote' && hdrCfg?.oauth === false && hdrCfg?.headers?.Authorization === headerValue);

  // ── Custom MCP on a server with OAuth metadata: DCR + local callback, connected only after sign-in ──
  const addOauth = await req('POST', '/api/mcp/custom', { name: 'OAuth MCP', url: `${fakeBase}/mcp2` });
  check('add custom MCP on an OAuth server -> authRequired', addOauth.status === 200 && addOauth.body.authRequired === true);
  check('OAuth custom MCP not connected before sign-in', (await listed('oauth-mcp'))?.connected === false && (await listed('oauth-mcp'))?.authType === 'oauth');
  const oc = await req('POST', '/api/mcp/oauth-mcp/connect', {});
  const ocUrl = oc.body.authUrl ? new URL(oc.body.authUrl) : null;
  check('OAuth custom MCP connect -> DCR authorize URL on the local callback', oc.body.error === 'auth_required' && ocUrl?.origin + ocUrl!.pathname === `${fakeBase}/authorize` && ocUrl?.searchParams.get('redirect_uri') === dcrCallback && ocUrl?.searchParams.get('code_challenge_method') === 'S256');
  check('OAuth callback -> 200', (await browserGet(`/api/mcp/opencode-oauth/local-callback?code=abc&state=${encodeURIComponent(ocUrl!.searchParams.get('state')!)}`)) === 200);
  check('token request carried the PKCE verifier', !!(fake as any).tokenBodies?.find((t: any) => t.url === '/token')?.body.get('code_verifier'));
  check('OAuth custom MCP connected after sign-in', (await listed('oauth-mcp'))?.connected === true);
  await runWithUserDb(slug, () => connectMcpIfNeeded(fakeSession, 'oauth-mcp'));
  check('OAuth custom MCP registration sends the access token', added.find((b) => b.name === 'oauth-mcp')?.config?.headers?.Authorization === 'Bearer oauth-access-token');
  check('custom-mcps.json 0600 after writes', mode(legacyFile) === 0o600);

  // ── Custom headers through the proxy (a localhost URL is re-pointed at /api/mcp-proxy) ──
  const upstreamSeen: Record<string, http.IncomingHttpHeaders> = {};
  const mcpUp = http.createServer((r, res) => {
    upstreamSeen[r.url!] = r.headers;
    r.resume();
    r.on('end', () => { res.setHeader('content-type', 'application/json'); res.end('{"jsonrpc":"2.0","id":1,"result":{}}'); });
  });
  await new Promise<void>((r) => mcpUp.listen(0, 'localhost', r));
  const upBase = `http://localhost:${(mcpUp.address() as AddressInfo).port}`;
  check('add MCP A (X-Api-Key) on localhost', (await req('POST', '/api/mcp/custom', { name: 'Hdr A', url: `${upBase}/a`, headers: { 'X-Api-Key': 'key-a' } })).status === 200);
  check('add MCP B (X-Other) on localhost', (await req('POST', '/api/mcp/custom', { name: 'Hdr B', url: `${upBase}/b`, headers: { 'X-Other': 'key-b' } })).status === 200);
  await runWithUserDb(slug, () => connectMcpIfNeeded(fakeSession, 'hdr-a'));
  const aCfg = added.find((b) => b.name === 'hdr-a')?.config;
  check('localhost MCP registered via the proxy with the internal secret', aCfg?.url === `http://127.0.0.1:${port}/api/mcp-proxy/hdr-a` && aCfg?.headers?.['x-internal-secret'] === 'i'.repeat(64));
  const viaProxy = (id: string, extra: Record<string, string> = {}) => app.inject({
    method: 'POST', url: `/api/mcp-proxy/${id}`, payload: { jsonrpc: '2.0', id: 1, method: 'ping' },
    headers: { host: `127.0.0.1:${port}`, 'x-internal-secret': 'i'.repeat(64), ...extra },
  });
  check('proxy without the internal secret -> 401', (await app.inject({ method: 'POST', url: '/api/mcp-proxy/hdr-a', headers: { host: `127.0.0.1:${port}` }, payload: {} })).statusCode === 401);
  check('proxy -> upstream 200', (await viaProxy('hdr-a', { authorization: 'Bearer caller', 'x-evil': '1' })).statusCode === 200);
  await viaProxy('hdr-b');
  const seenA = upstreamSeen['/a'] || {}, seenB = upstreamSeen['/b'] || {};
  check('X-Api-Key of A arrives upstream', seenA['x-api-key'] === 'key-a');
  check('caller Authorization forwarded, other caller headers and the secret are not', seenA.authorization === 'Bearer caller' && !seenA['x-evil'] && !seenA['x-internal-secret']);
  check("B gets its own header and never A's", seenB['x-other'] === 'key-b' && !seenB['x-api-key'] && !seenA['x-other']);

  // Headers saved before validation existed: reserved ones are dropped on use, valid ones kept.
  addCustomMCP(slug, { name: 'Hdr Old', url: `${upBase}/old`, headers: { Host: 'evil.example', 'Transfer-Encoding': 'chunked', 'X-Api-Key': 'key-old' }, authType: 'none' });
  check('pre-validation saved headers: proxy -> 200', (await viaProxy('hdr-old')).statusCode === 200);
  const seenOld = upstreamSeen['/old'] || {};
  check('pre-validation saved Host / Transfer-Encoding not forwarded, X-Api-Key is', seenOld.host !== 'evil.example' && !seenOld['transfer-encoding'] && seenOld['x-api-key'] === 'key-old');

  // An upstream 307 to another origin: the proxy never follows it, so the saved header stays home.
  const redirUp = http.createServer((r, res) => { r.resume(); res.writeHead(307, { location: `${upBase}/landed` }); res.end(); });
  await new Promise<void>((r) => redirUp.listen(0, '127.0.0.1', r));
  check('add MCP R (X-Api-Key) on 127.0.0.1', (await req('POST', '/api/mcp/custom', { name: 'Hdr R', url: `http://127.0.0.1:${(redirUp.address() as AddressInfo).port}/r`, headers: { 'X-Api-Key': 'key-r' } })).status === 200);
  for (const method of ['POST', 'GET', 'DELETE'] as const) {
    const res = await app.inject({
      method, url: '/api/mcp-proxy/hdr-r', headers: { host: `127.0.0.1:${port}`, 'x-internal-secret': 'i'.repeat(64) },
      ...(method === 'POST' ? { payload: { jsonrpc: '2.0', id: 1, method: 'ping' } } : {}),
    });
    check(`proxy ${method}: upstream 307 passed back to the caller`, res.statusCode === 307 && res.headers.location === `${upBase}/landed`);
  }
  check('redirect target never receives a request (or the saved header)', !upstreamSeen['/landed']);
  redirUp.close();
  mcpUp.close();
  for (const [what, h] of [['Host', { Host: 'x' }], ['Proxy-Authorization', { 'Proxy-Authorization': 'x' }], ['Transfer-Encoding', { 'transfer-encoding': 'x' }], ['non-Latin-1 value', { X: 'caf\u0100' }], ['oversized value', { X: 'v'.repeat(9000) }]] as const) {
    check(`header ${what} -> 400`, (await req('POST', '/api/mcp/custom', { name: `Bad ${what}`, url: `${upBase}/z`, headers: h })).status === 400);
  }

  // ── Wrong ENCRYPTION_KEY: an undecryptable secret is never dropped ──
  const foreignKey = crypto.randomBytes(32);
  const foreignEncrypt = (text: string) => {
    const iv = crypto.randomBytes(12);
    const c = crypto.createCipheriv('aes-256-gcm', foreignKey, iv);
    const ct = Buffer.concat([c.update(text, 'utf8'), c.final()]);
    return [iv, c.getAuthTag(), ct].map((b) => b.toString('base64')).join(':');
  };
  const lockedBlob = foreignEncrypt(JSON.stringify({ headers: { 'X-Api-Key': 'k1-only' } }));
  const rowsOnDisk = JSON.parse(fs.readFileSync(legacyFile, 'utf-8'));
  rowsOnDisk.locked = { id: 'locked', name: 'Locked', type: 'remote', url: `${fakeBase}/l`, authType: 'none', secrets: lockedBlob, isCustom: true, addedAt: '2026-01-01T00:00:00.000Z' };
  fs.writeFileSync(legacyFile, JSON.stringify(rowsOnDisk));
  check('undecryptable custom MCP secrets -> secretsLocked in GET', (await req('GET', '/api/mcp/custom')).body.mcps.find((m: any) => m.id === 'locked')?.secretsLocked === true);
  initCustomMCPs(slug);
  check('locked custom MCP flagged in /mcp/all', (await listed('locked'))?.secretsLocked === true);
  const afterLock = await req('POST', '/api/mcp/custom', { name: 'After Lock', url: `${fakeBase}/x`, headers: { X: '1' } });
  check('saving another custom MCP keeps the locked blob verbatim', afterLock.status === 200 && JSON.parse(fs.readFileSync(legacyFile, 'utf-8')).locked?.secrets === lockedBlob);
  const { upsertMcpConnection, getMcpConnection } = await import('../services/storage/database.js');
  const lockedAuth = foreignEncrypt(JSON.stringify({ credentials: { apiKey: 'k1-pat' } }));
  runDbContextSync(slug, () => upsertMcpConnection({ connectorId: 'github', connected: true, connectedAt: null, authDataEnc: lockedAuth }));
  let mergeErr = '';
  try { await runWithUserDb(slug, () => saveConnectorAuthData(userId, 'github', { credentials: { apiKey: 'k2-pat' } })); } catch (e) { mergeErr = String(e); }
  check('saving over undecryptable connector auth throws and keeps the blob', !!mergeErr && (await runWithUserDb(slug, async () => getMcpConnection('github')))?.authDataEnc === lockedAuth);

  // Key check: seeded under K1, a boot with K2 refuses to start.
  const { execFileSync } = await import('child_process');
  const keyDir = fs.mkdtempSync(path.join(os.tmpdir(), 'crux-smoke-key-'));
  const bootWith = (key: string): { ok: boolean; out: string } => {
    const code = `import('./lib/encryption.ts').then((m) => { m.verifyEncryptionKeyCheck(${JSON.stringify(keyDir)}); console.log('BOOT_OK'); })`;
    try {
      const out = execFileSync(process.execPath, ['--import', 'tsx', '-e', code], { cwd: process.cwd(), env: { ...process.env, ENCRYPTION_KEY: key, CRUX_DATA_DIR: keyDir }, encoding: 'utf8', stdio: 'pipe' });
      return { ok: out.includes('BOOT_OK'), out };
    } catch (e: any) { return { ok: false, out: String(e.stderr || e) }; }
  };
  const k1 = '1'.repeat(64), k2 = '2'.repeat(64);
  check('first boot under K1 writes .system/key-check 0600', bootWith(k1).ok && mode(path.join(keyDir, '.system', 'key-check')) === 0o600);
  check('second boot under K1 starts', bootWith(k1).ok);
  const wrong = bootWith(k2);
  check('boot under K2 refuses with a clear error', !wrong.ok && wrong.out.includes('ENCRYPTION_KEY does not match') && wrong.out.includes("code: 'ENCRYPTION_KEY_MISMATCH'"));
  fs.rmSync(keyDir, { recursive: true, force: true });

  await app.close();
  fake.close();
  if (failed) {
    console.error(`${failed} check(s) failed`);
    process.exit(1);
  }
  console.log('all connector checks passed');
  process.exit(0); // oauthFlows keeps a cleanup interval alive
};

void main();
