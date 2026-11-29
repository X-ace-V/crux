// Smoke: image proxy passes only image/* types, sets nosniff/CSP sandbox/CORP, and its
// socket-level DNS lookup refuses internal addresses (no check-then-fetch DNS gap).
import http from 'http';
import type { AddressInfo } from 'net';

let failed = 0;
const check = (name: string, cond: boolean) => {
  console.log(`${cond ? '✓' : '✗ FAIL'} ${name}`);
  if (!cond) failed++;
};

const main = async () => {
  const { imageContentType, mcpImageProxyRoute } = await import('../routes/mcp/imageProxy.js');
  const { publicOnlyLookup, SsrfBlockedError } = await import('../lib/ssrfGuard.js');
  const { default: axios } = await import('axios');
  const { default: Fastify } = await import('fastify');

  check('image/png passes', imageContentType('image/png') === 'image/png');
  check('params stripped', imageContentType('Image/JPEG; charset=x') === 'image/jpeg');
  check('svg passes', imageContentType('image/svg+xml') === 'image/svg+xml');
  for (const bad of ['text/html', 'application/octet-stream', '', undefined, 'image/', 'image/png, text/html']) {
    check(`rejects ${JSON.stringify(bad)}`, imageContentType(bad) === null);
  }

  // A hostname that resolves to loopback must be refused by the agent's lookup itself.
  const server = http.createServer((_req, res) => res.end('internal'));
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const port = (server.address() as AddressInfo).port;
  const agent = new http.Agent({ lookup: publicOnlyLookup });
  const err = await axios.get(`http://localhost:${port}/`, { httpAgent: agent, proxy: false }).then(() => null, (e) => e);
  check('lookup refuses a name resolving to loopback', !!err && (err.cause instanceof SsrfBlockedError || err instanceof SsrfBlockedError));
  server.close();

  const app = Fastify({ logger: false });
  app.get('/p', mcpImageProxyRoute as any);
  const res = await app.inject({ url: `/p?url=${encodeURIComponent(`http://localhost:${port}/`)}` });
  check('internal url -> 403', res.statusCode === 403);
  check('nosniff set', res.headers['x-content-type-options'] === 'nosniff');
  check('CSP sandbox set', res.headers['content-security-policy'] === 'sandbox');
  check('CORP cross-origin set', res.headers['cross-origin-resource-policy'] === 'cross-origin');
  await app.close();

  if (failed) { console.error(`${failed} image-proxy check(s) failed`); process.exit(1); }
  console.log('all image-proxy checks passed');
  process.exit(0);
};

main().catch((err) => { console.error(err); process.exit(1); });
