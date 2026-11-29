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

export class SsrfBlockedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SsrfBlockedError';
  }
}

const ALLOWED_PROTOCOLS = new Set(['http:', 'https:']);

// CIDR blocks that must never be reachable: loopback, RFC1918 private,
// link-local (covers the 169.254.169.254 cloud-metadata IP), CGNAT, multicast,
// reserved, and documentation/benchmark ranges.
const BLOCKED_IPV4_CIDRS: ReadonlyArray<readonly [string, number]> = [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
];

const ipv4ToInt = (ip: string): number | null => {
  const octets = ip.split('.');
  if (octets.length !== 4) return null;
  let value = 0;
  for (const octet of octets) {
    const part = Number(octet);
    if (!Number.isInteger(part) || part < 0 || part > 255) return null;
    value = value * 256 + part;
  }
  return value >>> 0;
};

const isPrivateIpv4 = (ip: string): boolean => {
  const value = ipv4ToInt(ip);
  if (value === null) return true; // unparseable → fail closed
  return BLOCKED_IPV4_CIDRS.some(([base, prefixBits]) => {
    const baseValue = ipv4ToInt(base)!;
    const mask = prefixBits === 0 ? 0 : (~0 << (32 - prefixBits)) >>> 0;
    return (value & mask) === (baseValue & mask);
  });
};

const isPrivateIpv6 = (ip: string): boolean => {
  const address = ip.toLowerCase();
  // IPv4-mapped (::ffff:1.2.3.4) — judge by the embedded IPv4
  const mappedIpv4 = address.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  if (mappedIpv4) return isPrivateIpv4(mappedIpv4[1]);
  if (address === '::1' || address === '::') return true; // loopback / unspecified
  if (address.startsWith('fe80')) return true;            // link-local fe80::/10
  if (/^f[cd]/.test(address)) return true;                // unique-local fc00::/7
  return false;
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
