// lib/ssrfGuard.ts
// Reusable SSRF guard for server-side fetches of caller-supplied URLs.
//
// The core trick: resolve the hostname to its actual IPs and range-check
// THOSE, not the literal hostname. DNS resolution normalizes every alternate
// encoding (decimal `2130706433`, octal, hex `0x7f.0.0.1`) and any hostname
// that points at private space down to canonical addresses we can vet — which
// a string match on the raw hostname cannot do. Callers must also re-validate
// every redirect hop, since a public URL can 3xx into internal space.

import dns from 'dns/promises';
import { lookup as dnsLookup, type LookupAddress } from 'dns';
import net from 'net';
import http from 'http';
import https from 'https';

export class SsrfBlockedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SsrfBlockedError';
  }
}

const ALLOWED_PROTOCOLS = new Set(['http:', 'https:']);

// Addresses that must never be reachable: loopback, RFC1918 private, link-local
// (covers the 169.254.169.254 cloud-metadata IP), CGNAT, multicast, broadcast,
// reserved, and documentation/benchmark ranges.
const BLOCKED = new net.BlockList();
for (const [base, bits] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16],
  ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16],
  ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4],
] as const) BLOCKED.addSubnet(base, bits, 'ipv4');
// IPv6: unique-local, link-local, site-local, multicast, discard, documentation (2001:db8::/32, 3fff::/20),
// Teredo, benchmarking, ORCHID/ORCHIDv2, SRv6 SIDs (5f00::/16), local-use NAT64 (RFC 8215; operator-chosen layout, so not decodable — block it whole),
// and IPv4-translated ::ffff:0:0:0/96. Ranges that embed an IPv4 are decoded in isPrivateIpv6.
for (const [base, bits] of [
  ['fc00::', 7], ['fe80::', 10], ['fec0::', 10], ['ff00::', 8], ['100::', 64], ['2001:db8::', 32],
  ['2001::', 32], ['64:ff9b:1::', 48], ['::ffff:0:0:0', 96], ['3fff::', 20], ['2001:2::', 48],
  ['2001:10::', 28], ['2001:20::', 28], ['5f00::', 16],
] as const) BLOCKED.addSubnet(base, bits, 'ipv6');

/** 16 bytes of a valid IPv6 literal (net.isIP === 6), zone id dropped. */
const ipv6Bytes = (ip: string): number[] => {
  let text = ip.split('%')[0].toLowerCase();
  const dotted = text.match(/(\d+)\.(\d+)\.(\d+)\.(\d+)$/);
  if (dotted) {
    const [a, b, c, d] = dotted.slice(1).map(Number);
    text = text.slice(0, dotted.index) + `${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`;
  }
  const [head, tail] = text.split('::');
  const left = head ? head.split(':') : [];
  const right = tail ? tail.split(':') : [];
  const groups = tail === undefined ? left : [...left, ...Array(8 - left.length - right.length).fill('0'), ...right];
  return groups.flatMap((g) => { const v = parseInt(g, 16); return [v >> 8, v & 0xff]; });
};

const isPrivateIpv4 = (ip: string): boolean => BLOCKED.check(ip, 'ipv4');

const isPrivateIpv6 = (ip: string): boolean => {
  const b = ipv6Bytes(ip);
  const zero = (from: number, to: number) => b.slice(from, to).every((x) => x === 0);
  const v4At = (i: number) => b.slice(i, i + 4).join('.');
  // ::/96 compatible (incl. :: and ::1) and ::ffff:0:0/96 mapped: judge the embedded IPv4
  if (zero(0, 10) && b[10] === b[11] && (b[10] === 0 || b[10] === 0xff)) return isPrivateIpv4(v4At(12));
  if (b[0] === 0x00 && b[1] === 0x64 && b[2] === 0xff && b[3] === 0x9b && zero(4, 12)) return isPrivateIpv4(v4At(12)); // NAT64 64:ff9b::/96
  if (b[0] === 0x20 && b[1] === 0x02) return isPrivateIpv4(v4At(2)); // 6to4 2002::/16
  return BLOCKED.check(ip.split('%')[0], 'ipv6');
};

export const isPrivateIp = (ip: string): boolean => {
  const family = net.isIP(ip);
  if (family === 4) return isPrivateIpv4(ip);
  if (family === 6) return isPrivateIpv6(ip);
  return true; // not an IP literal → fail closed
};

// Throws SsrfBlockedError when the URL is non-HTTP(S), unresolvable, or resolves
// to any internal address. Call this on the initial URL AND on every redirect target.
export const assertPublicHttpUrl = async (rawUrl: string): Promise<void> => {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new SsrfBlockedError('Invalid URL');
  }
  if (!ALLOWED_PROTOCOLS.has(parsed.protocol)) {
    throw new SsrfBlockedError('Only HTTP/HTTPS URLs are allowed');
  }
  const hostname = parsed.hostname.replace(/^\[|\]$/g, ''); // strip IPv6 brackets
  const resolvedAddresses = net.isIP(hostname)
    ? [hostname]
    : (await dns.lookup(hostname, { all: true })).map((entry) => entry.address);
  if (resolvedAddresses.length === 0 || resolvedAddresses.some(isPrivateIp)) {
    throw new SsrfBlockedError('Requests to internal addresses are not allowed');
  }
};

// dns.lookup for http(s).Agent({ lookup }): vets the IPs the socket will actually connect to,
// closing the gap between assertPublicHttpUrl's own lookup and the fetch's (DNS rebinding).
// Sockets to IP literals skip lookup; assertPublicHttpUrl already vets those.
export const publicOnlyLookup: net.LookupFunction = (hostname, options, callback) => {
  dnsLookup(hostname, { ...options, all: true }, (err, addresses: LookupAddress[]) => {
    if (err) return callback(err, '', 4);
    if (addresses.length === 0 || addresses.some((a) => isPrivateIp(a.address))) {
      return callback(new SsrfBlockedError('Requests to internal addresses are not allowed'), '', 4);
    }
    if (options.all) return callback(null, addresses);
    return callback(null, addresses[0].address, addresses[0].family);
  });
};

// Agents for every fetch of a caller-supplied URL (pass with proxy: false — a proxy would resolve the name itself).
export const publicHttpAgent = new http.Agent({ lookup: publicOnlyLookup });
export const publicHttpsAgent = new https.Agent({ lookup: publicOnlyLookup });
