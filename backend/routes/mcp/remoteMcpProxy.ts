// routes/mcp/remoteMcpProxy.ts
// Local proxy that sits between opencode and a remote (HTTP) MCP server so we
// can sanitize tool JSON schemas before opencode converts them to provider
// function declarations. See services/mcp/mcpSchemaProxy.ts for the why
// (Gemini rejects empty `enum` strings — Canva ships them).
//
// The upstream URL is resolved server-side from the :mcpId path via the static
// MCP auth config — never from a request header — so this can't be turned into
// an open forward proxy. opencode forwards the Authorization header it was
// configured with; we pass it straight through to the upstream, together with
// that MCP's own saved headers (custom connectors), looked up by :mcpId. The
// guard requires INTERNAL_API_SECRET here, since the proxy can now use them.

import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import axios from 'axios';
import { getMCPAuthConfig } from '../../services/mcp/mcpAuth.js';
import { sanitizeRpcEnvelope } from '../../services/mcp/mcpSchemaProxy.js';
import { isValidHeader } from './customConnectors.js';
import { createLogger } from '../../utils/logger.js';

const proxyLog = createLogger('MCP_PROXY');
const REQUEST_TIMEOUT_MS = 60_000;
// Upstream calls never follow redirects: saved headers (e.g. X-Api-Key) would ride along to
// the redirect target. The 3xx goes back to the caller as-is (without our saved headers).

const resolveUpstreamUrl = (mcpId: string): string | null => {
  const url = getMCPAuthConfig(mcpId)?.url;
  return typeof url === 'string' && /^https?:\/\//i.test(url) ? url : null;
};

const pickForwardHeaders = (req: FastifyRequest): Record<string, string> => {
  const { mcpId } = req.params as { mcpId: string };
  const out: Record<string, string> = {};
  // Re-check on use: headers saved before validation existed may be reserved/invalid.
  for (const [name, value] of Object.entries(getMCPAuthConfig(mcpId)?.headers || {})) {
    if (isValidHeader(name, value)) out[name.toLowerCase()] = value;
  }
  const accept = req.headers['accept'];
  out['accept'] = (typeof accept === 'string' && accept) || 'application/json, text/event-stream';
  for (const name of ['content-type', 'authorization', 'mcp-session-id', 'mcp-protocol-version']) {
    const value = req.headers[name];
    if (typeof value === 'string' && value) out[name] = value;
  }
  return out;
};

// Copy upstream response headers onto the reply, skipping the ones that no
// longer describe our (possibly rewritten, axios-decompressed) body. We keep
// mcp-session-id so opencode's MCP client stays bound to its server session.
const copyUpstreamHeaders = (
  upstreamHeaders: Record<string, unknown>,
  apply: (key: string, value: string) => void,
): void => {
  for (const [key, value] of Object.entries(upstreamHeaders)) {
    const k = key.toLowerCase();
    if (k === 'transfer-encoding' || k === 'content-length' || k === 'content-encoding') continue;
    if (value != null) apply(key, String(value));
  }
};

const jsonRpcError = (id: unknown, message: string) => ({
  jsonrpc: '2.0',
  id: id ?? null,
  error: { code: -32000, message },
});

// POST is request-scoped in MCP Streamable HTTP — the upstream sends its
// response message(s) then closes — so buffering is safe. tools/list is the
// only method whose body we touch; everything else is forwarded verbatim.
const handlePost = async (req: FastifyRequest, reply: FastifyReply) => {
  const { mcpId } = req.params as { mcpId: string };
  const body = req.body as any;
  const upstream = resolveUpstreamUrl(mcpId);
  if (!upstream) return reply.code(404).send(jsonRpcError(body?.id, `Unknown MCP "${mcpId}"`));

  try {
    const upstreamRes = await axios.post(upstream, body, {
      headers: pickForwardHeaders(req),
      responseType: 'arraybuffer',
      timeout: REQUEST_TIMEOUT_MS,
      maxContentLength: Infinity,
      maxBodyLength: Infinity,
      validateStatus: () => true,
      maxRedirects: 0,
    });

    const contentType = String(upstreamRes.headers['content-type'] || '');
    let bodyText = Buffer.from(upstreamRes.data).toString('utf8');

    if (body?.method === 'tools/list' && upstreamRes.status < 400) {
      const sanitized = sanitizeRpcEnvelope(bodyText, contentType.includes('text/event-stream'));
      if (sanitized !== bodyText) {
        proxyLog.info(`Sanitized empty const/enum in ${mcpId} tool schema`);
        bodyText = sanitized;
      }
    }

    reply.code(upstreamRes.status);
    copyUpstreamHeaders(upstreamRes.headers, (key, value) => reply.header(key, value));
    return reply.send(bodyText);
  } catch (err: any) {
    proxyLog.error(`POST ${mcpId} error: ${err?.message}`);
    return reply.code(502).send(jsonRpcError(body?.id, 'MCP proxy error'));
  }
};

// Optional server→client SSE channel. Long-lived, so stream it through raw
// instead of buffering.
const handleGet = async (req: FastifyRequest, reply: FastifyReply) => {
  const { mcpId } = req.params as { mcpId: string };
  const upstream = resolveUpstreamUrl(mcpId);
  if (!upstream) return reply.code(404).send('Unknown MCP');

  try {
    const upstreamRes = await axios.get(upstream, {
      headers: pickForwardHeaders(req),
      responseType: 'stream',
      timeout: 0,
      maxContentLength: Infinity,
      validateStatus: () => true,
      maxRedirects: 0,
    });
    const headers: Record<string, string> = {};
    copyUpstreamHeaders(upstreamRes.headers, (key, value) => { headers[key] = value; });
    reply.hijack();
    const raw = reply.raw;
    raw.writeHead(upstreamRes.status, headers);
    upstreamRes.data.on('data', (chunk: Buffer) => raw.write(chunk));
    upstreamRes.data.on('end', () => raw.end());
    upstreamRes.data.on('error', () => raw.end());
  } catch (err: any) {
    proxyLog.error(`GET ${mcpId} error: ${err?.message}`);
    if (!reply.sent) reply.code(502).send('MCP proxy error');
  }
};

// Session teardown — forward as-is.
const handleDelete = async (req: FastifyRequest, reply: FastifyReply) => {
  const { mcpId } = req.params as { mcpId: string };
  const upstream = resolveUpstreamUrl(mcpId);
  if (!upstream) return reply.code(404).send('Unknown MCP');

  try {
    const upstreamRes = await axios.delete(upstream, {
      headers: pickForwardHeaders(req),
      responseType: 'arraybuffer',
      timeout: REQUEST_TIMEOUT_MS,
      validateStatus: () => true,
      maxRedirects: 0,
    });
    reply.code(upstreamRes.status);
    copyUpstreamHeaders(upstreamRes.headers, (key, value) => reply.header(key, value));
    return reply.send(Buffer.from(upstreamRes.data).toString('utf8'));
  } catch (err: any) {
    proxyLog.error(`DELETE ${mcpId} error: ${err?.message}`);
    return reply.code(502).send('MCP proxy error');
  }
};

export const registerRemoteMcpProxy = (fastify: FastifyInstance): void => {
  fastify.get('/api/mcp-proxy/:mcpId', { config: { rateLimit: false } }, handleGet);
  fastify.post('/api/mcp-proxy/:mcpId', { config: { rateLimit: false } }, handlePost);
  fastify.delete('/api/mcp-proxy/:mcpId', { config: { rateLimit: false } }, handleDelete);
  proxyLog.info('Remote MCP sanitizing proxy registered at /api/mcp-proxy/:mcpId');
};
