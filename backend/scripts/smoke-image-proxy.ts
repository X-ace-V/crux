// Smoke: image proxy passes only image/* types, sets nosniff/CSP sandbox/CORP, and its
// socket-level DNS lookup refuses internal addresses (no check-then-fetch DNS gap), answers every
// failure the same way, and the SSRF guard blocks every internal address form (IPv4 encodings,
// IPv6 that embeds an IPv4, names resolving to them) while letting public addresses through.
import http from 'http';
import dnsPromises from 'dns/promises';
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
  check('internal url -> uniform 502', res.statusCode === 502 && res.json().error === 'Image unavailable');
  const resLiteral = await app.inject({ url: `/p?url=${encodeURIComponent('http://127.0.0.1:1/')}` });
  check('blocked literal gives the same answer', resLiteral.statusCode === 502 && resLiteral.body === res.body);
  check('nosniff set', res.headers['x-content-type-options'] === 'nosniff');
  check('CSP sandbox set', res.headers['content-security-policy'] === 'sandbox');
  check('CORP cross-origin set', res.headers['cross-origin-resource-policy'] === 'cross-origin');
  await app.close();

  // SSRF guard: every internal address form is blocked, public ones pass. Runs last: it stubs DNS.
  const { isPrivateIp, assertPublicHttpUrl } = await import('../lib/ssrfGuard.js');

  // Scratch resolver: fixed answers, never the network.
  const fakeDns: Record<string, string[]> = {
    'loop.test': ['127.0.0.1'], 'meta.test': ['169.254.169.254'], 'mapped.test': ['::ffff:7f00:1'],
    'nat64.test': ['64:ff9b::a00:1'], 'mixed.test': ['93.184.216.34', '10.0.0.1'], 'public.test': ['93.184.216.34'],
    'public6.test': ['2606:4700:4700::1111'],
  };
  (dnsPromises as any).lookup = async (host: string) => {
    const ips = fakeDns[host];
    if (!ips) throw Object.assign(new Error(`ENOTFOUND ${host}`), { code: 'ENOTFOUND' });
    return ips.map((address) => ({ address, family: address.includes(':') ? 6 : 4 }));
  };
  const blocked = async (url: string) => assertPublicHttpUrl(url).then(() => false, () => true);

  for (const ip of [
    '127.0.0.1', '10.1.2.3', '172.16.0.1', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0',
    '224.0.0.1', '255.255.255.255', '240.0.0.1', '192.0.2.1', '198.18.0.1',
    '::', '::1', 'fc00::1', 'fd12::1', 'fe80::1', 'fe80::1%en0', 'ff02::1', 'fec0::1',
    '::ffff:127.0.0.1', '::ffff:7f00:1', '::ffff:a9fe:a9fe', '::ffff:c0a8:101', '::7f00:1', '::127.0.0.1',
    '64:ff9b::7f00:1', '64:ff9b::10.0.0.1', '64:ff9b:1::1', '2002:7f00:1::', '2002:c0a8:101::1',
    '2001:0:4136:e378:8000:63bf:3fff:fdd2', '2001:db8::1', '::ffff:0:7f00:1', '0:0:0:0:0:ffff:7f00:1',
    '3fff::1', '3fff:fff:ffff::1', '2001:2::1', '2001:2:0:ffff::1', '2001:10::1', '2001:1f:ffff::1', '2001:20::1',
    '2001:2f:ffff::1', '5f00::1', '5f00:ffff::1',
  ]) check(`blocks ${ip}`, isPrivateIp(ip));
  for (const ip of ['8.8.8.8', '93.184.216.34', '2606:4700:4700::1111', '::ffff:808:808', '64:ff9b::808:808', '2002:808:808::1', '3fff:1000::1', '2001:2:1::1', '2001:30::1', '5f01::1']) {
    check(`allows ${ip}`, !isPrivateIp(ip));
  }

  for (const url of [
    'http://2130706433/', 'http://0x7f.1/', 'http://0177.0.0.1/', 'http://127.1/', 'http://[::ffff:7f00:1]/',
    'http://[::ffff:127.0.0.1]:8080/', 'http://[::7f00:1]/', 'http://[64:ff9b::7f00:1]/', 'http://[::ffff:a9fe:a9fe]/',
    'http://loop.test/', 'http://meta.test/', 'http://mapped.test/', 'http://nat64.test/', 'http://mixed.test/',
    'http://nxdomain.test/', 'file:///etc/passwd', 'ftp://public.test/',
  ]) check(`blocks url ${url}`, await blocked(url));
  for (const url of ['http://public.test/', 'https://public6.test/x', 'http://93.184.216.34/', 'http://[2606:4700:4700::1111]/']) {
    check(`allows url ${url}`, !(await blocked(url)));
  }


  if (failed) { console.error(`${failed} image-proxy check(s) failed`); process.exit(1); }
  console.log('all image-proxy checks passed');
  process.exit(0);
};

main().catch((err) => { console.error(err); process.exit(1); });
