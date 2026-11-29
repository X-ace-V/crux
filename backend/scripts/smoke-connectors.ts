// scripts/smoke-connectors.ts
// Connectors run on the user's own credentials, fully locally:
//   npx tsx scripts/smoke-connectors.ts
// Real Fastify + local guard + the real connector routes, throwaway data dir,
// a fake OAuth server on loopback (no network).

import fs from 'fs';
import http from 'http';
import os from 'os';
import path from 'path';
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
  const { loadMCPAuthConfigs, MCP_AUTH_CONFIGS, getMCPAuthConfig, generateCustomOAuthUrl } = await import('../services/mcp/mcpAuth.js');
  const { saveGoogleByokRoute, googleOauthStartRoute } = await import('../routes/mcp/googleByok.js');
  const { connectMCPRoute } = await import('../routes/mcp/connectorLifecycle.js');
  const { connectMcpIfNeeded } = await import('../services/mcp/sessionMcp.js');
  const { getLocalIdentity } = await import('../auth/localTokenValidator.js');
  const { initDatabase, runDbContextSync, runWithUserDb } = await import('../services/storage/database.js');
  loadMCPAuthConfigs();
  const { id: userId, slug } = getLocalIdentity();
  await initDatabase(slug);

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

  const headers = { host: `127.0.0.1:${port}`, authorization: `Bearer ${'a'.repeat(64)}` };
  const req = async (method: 'GET' | 'POST', url: string, payload?: unknown) => {
    const res = await app.inject({ method, url, headers, ...(payload ? { payload: payload as any } : {}) });
    return { status: res.statusCode, body: res.body ? JSON.parse(res.body) : {} };
  };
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

  // ── GitHub: PAT via api_key ──
  check('github is api_key (no OAuth client)', getMCPAuthConfig('github')?.authType === 'api_key' && !getMCPAuthConfig('github')?.clientId);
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
