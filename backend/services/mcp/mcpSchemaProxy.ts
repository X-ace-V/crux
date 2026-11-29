// services/mcp/mcpSchemaProxy.ts
// Routes remote MCP traffic through a local sanitizing proxy so a tool's JSON
// schema can be cleaned before opencode converts it to provider-specific
// function declarations.
//
// Why this exists: Gemini's GenerateContentRequest validator hard-rejects an
// `enum` array that contains an empty string. Canva's design MCP ships exactly
// that (operations[].formatting.link.enum: ["", ...]), so EVERY message to a
// Gemini model fails with:
//   GenerateContentRequest.tools[0].function_declarations[..]..enum[0]: cannot be empty
// opencode talks to the remote MCP directly and holds its own copy of the
// schema, so the only place we can edit the bytes is on the wire between the
// MCP and opencode — i.e. a proxy. Same shape as the Chrome bridge proxy.
//
// The cleanup is a no-op for every well-formed schema, so it's safe to route
// any static-URL remote MCP through it and it future-proofs other connectors
// against the same Gemini rule.

import { PORT } from '../../config.js';
import { INTERNAL_API_SECRET } from '../../config/env.js';
import { getMCPAuthConfig } from './mcpAuth.js';

export const MCP_PROXY_PATH_PREFIX = '/api/mcp-proxy';

export const buildRemoteMcpProxyUrl = (mcpId: string): string => {
  const selfPort = parseInt(process.env.CRUX_BACKEND_PORT || String(PORT), 10);
  return `http://127.0.0.1:${selfPort}${MCP_PROXY_PATH_PREFIX}/${encodeURIComponent(mcpId)}`;
};

/**
 * Rewrite a remote `mcp.add` config in place so opencode connects to our local
 * proxy instead of the upstream MCP directly. Only applied when the config's
 * URL is the statically-known one for this mcpId — that lets the proxy
 * re-derive the upstream target from the path alone, so the upstream is never
 * client-controlled (no SSRF). Local stdio servers, dynamic-URL connectors
 * (framer / custom mcp_url), and already-proxied configs are left untouched.
 *
 * The Authorization header the caller injected stays on the config; opencode
 * sends it to the proxy and the proxy forwards it upstream unchanged.
 */
export const applyMcpSchemaProxy = (mcpId: string, config: any): void => {
  if (!config || config.type !== 'remote') return;
  const url = config.url;
  if (typeof url !== 'string' || !/^https?:\/\//i.test(url)) return;
  // Don't double-wrap our own loopback URLs (this proxy or the chrome bridge).
  if (url.startsWith('http://127.0.0.1') || url.includes(MCP_PROXY_PATH_PREFIX)) return;
  const staticUrl = getMCPAuthConfig(mcpId)?.url;
  if (!staticUrl || staticUrl !== url) return;
  config.url = buildRemoteMcpProxyUrl(mcpId);
  // The proxy adds this MCP's saved headers, so only opencode (which has the secret) may call it.
  config.headers = { ...config.headers, 'x-internal-secret': INTERNAL_API_SECRET };
};

/**
 * Recursively strip empty-string values from every `enum` array found anywhere
 * in a JSON schema, dropping an `enum` that becomes empty. Mutates in place and
 * returns whether anything changed.
 */
// A value Gemini rejects as "empty": empty/whitespace-only strings, plus
// null/undefined (which its converter coerces to "").
const isEmptyScalar = (v: unknown): boolean =>
  v === null || v === undefined || (typeof v === 'string' && v.trim().length === 0);

const UNION_KEYWORDS = ['anyOf', 'oneOf', 'allOf'] as const;

/**
 * Recursively scrub a JSON schema of constructs that opencode turns into a
 * Gemini-rejected `enum: [""]`:
 *   - `enum` arrays containing empty values (and empty enums outright)
 *   - `const: ""` — Gemini has no `const`, so its converter emits it as
 *     `enum: [const]`; an empty const becomes the rejected empty enum.
 * After scrubbing a node's children, prune any union (anyOf/oneOf/allOf) branch
 * that collapsed to a bare `{}` so we don't hand Gemini an untyped branch.
 * Mutates in place; returns whether anything changed.
 */
export const sanitizeJsonSchema = (node: unknown): boolean => {
  let changed = false;
  const walk = (n: unknown): void => {
    if (Array.isArray(n)) {
      for (const el of n) walk(el);
      return;
    }
    if (!n || typeof n !== 'object') return;
    const obj = n as Record<string, unknown>;

    if (Array.isArray(obj.enum)) {
      const cleaned = (obj.enum as unknown[]).filter((v) => !isEmptyScalar(v));
      if (cleaned.length === 0) {
        delete obj.enum;
        changed = true;
      } else if (cleaned.length !== obj.enum.length) {
        obj.enum = cleaned;
        changed = true;
      }
    }

    if ('const' in obj && isEmptyScalar(obj.const)) {
      delete obj.const;
      changed = true;
    }

    // Recurse first so the union-pruning below sees already-scrubbed branches.
    for (const key of Object.keys(obj)) walk(obj[key]);

    for (const uk of UNION_KEYWORDS) {
      const branches = obj[uk];
      if (!Array.isArray(branches)) continue;
      const kept = branches.filter(
        (b) => !(b && typeof b === 'object' && !Array.isArray(b) && Object.keys(b).length === 0),
      );
      if (kept.length !== branches.length) {
        changed = true;
        if (kept.length === 0) delete obj[uk];
        else obj[uk] = kept;
      }
    }
  };
  walk(node);
  return changed;
};

/**
 * Sanitize a JSON-RPC response body (plain JSON or SSE-framed), cleaning tool
 * schemas in its `result`, and re-serialize in the SAME framing. Returns the
 * original text untouched when nothing parses or nothing needed cleaning, so
 * non-tools/list traffic and well-formed schemas pass through byte-for-byte.
 */
export const sanitizeRpcEnvelope = (raw: string, isSSE: boolean): string => {
  if (!isSSE) {
    try {
      const rpc = JSON.parse(raw);
      if (rpc && rpc.result && sanitizeJsonSchema(rpc.result)) return JSON.stringify(rpc);
    } catch { /* not JSON */ }
    return raw;
  }
  // SSE: a stream is a series of events separated by blank lines; within ONE
  // event the `data:` lines are concatenated into a single payload (the JSON-RPC
  // message can be split across several `data:` lines). Rebuild per event so a
  // multi-line or multi-event tools/list response still parses + sanitizes.
  let changed = false;
  const events = raw.split(/\n\n/).map((evt) => {
    if (!evt.trim()) return evt;
    const lines = evt.split('\n');
    const dataLines = lines.filter((l) => l.startsWith('data:'));
    if (dataLines.length === 0) return evt;
    const jsonStr = dataLines.map((l) => l.replace(/^data:\s?/, '')).join('');
    try {
      const rpc = JSON.parse(jsonStr);
      if (rpc && rpc.result && sanitizeJsonSchema(rpc.result)) {
        changed = true;
        const nonData = lines.filter((l) => !l.startsWith('data:'));
        return [...nonData, `data: ${JSON.stringify(rpc)}`].join('\n');
      }
    } catch { /* not a JSON event — leave it as-is */ }
    return evt;
  });
  return changed ? events.join('\n\n') : raw;
};
