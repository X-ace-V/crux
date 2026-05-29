// routes/mcp/chromeBridgeProxy.ts
// Chrome bridge MCP proxy — used by browser extension agent only (not a desktop connector).

import type { FastifyRequest, FastifyReply } from 'fastify';
import axios from 'axios';
import { CHROME_BRIDGE_PORT } from '../../config.js';
import { checkBridgeHealth } from '../../services/mcp/chromeBridge.js';
import {
  ensureBrowserControlAccess,
  getBrowserBusyPayload,
  getBrowserControlLock,
  type BrowserControlOwner,
} from '../../services/mcp/browserControlLock.js';
import { cacheScreenshot } from '../../utils/screenshotCache.js';
import { createLogger } from '../../utils/logger.js';
import {
  log,
  getToolsListCache,
  setToolsListCache,
  TOOLS_LIST_CACHE_TTL_MS,
  BRIDGE_REQUEST_TIMEOUT_MS,
  BRIDGE_SCREENSHOT_TIMEOUT_MS,
  BRIDGE_PREWARM_TIMEOUT_MS,
  BRIDGE_DELETE_TIMEOUT_MS,
} from './shared.js';

const BRIDGE_MCP_URL = `http://127.0.0.1:${CHROME_BRIDGE_PORT}/mcp`;
const proxyLog = createLogger('CHROME_PROXY');

// ── Shared bridge initialize cache ──
// The Chrome MCP bridge at :12306 uses a singleton transport: only one client
// can hold an initialized MCP session at a time. When a second extension
// OpenCode instance tries to initialize, the bridge returns 500 with
// "Already connected to a transport…".
//
// We work around this at the proxy level by caching the FIRST successful
// initialize response (rpc result + the bridge-issued mcp-session-id) and
// replaying it for subsequent initialize calls with the client's own
// JSON-RPC id. Every extension session ends up sharing one bridge session —
// which is fine, because they're all driving the same user's browser.
//
// The cache has a long TTL so sessions can share it across a normal dev day;
// it's invalidated when we see the bridge reject a request with an unknown
// session id (e.g. after a bridge restart), at which point the next
// initialize falls through to the bridge and seeds a fresh cache.
interface SharedInitCache {
  rpcResult: any;
  sessionId: string;
  timestamp: number;
}
const SHARED_INIT_TTL_MS = 60 * 60 * 1000;
let sharedInitCache: SharedInitCache | null = null;

const buildInitReplaySSE = (clientRequestId: any, cache: SharedInitCache): string => {
  const rpcResponse = { jsonrpc: '2.0', id: clientRequestId, result: cache.rpcResult };
  return `event: message\ndata: ${JSON.stringify(rpcResponse)}\n\n`;
};

/** Rewrite the given bridge response body so the screenshot's base64 payload
 *  is cached + a `cacheId` is embedded in the text half for the event
 *  listener to look up. Works on both SSE-wrapped and plain-JSON responses —
 *  returns the (possibly rewritten) body string plus whether a screenshot
 *  was actually cached. */
const tryCacheScreenshotInBody = (
  bodyText: string,
  isSSE: boolean,
): { body: string; cached: boolean; shapeLog: string } => {
  // Extract the JSON-RPC envelope from either format.
  let jsonStr = bodyText;
  if (isSSE) {
    const dataLines = bodyText.split('\n').filter((line) => line.startsWith('data: ')).map((line) => line.slice(6));
    jsonStr = dataLines.join('');
    if (!jsonStr) return { body: bodyText, cached: false, shapeLog: 'empty-sse' };
  }

  let rpcResponse: any;
  try {
    rpcResponse = JSON.parse(jsonStr);
  } catch (err: any) {
    return { body: bodyText, cached: false, shapeLog: `parse-failed:${err?.message}` };
  }

  const content = rpcResponse?.result?.content;
  const extracted = extractScreenshotPayload(content);
  if (!extracted) {
    const shapeHint = Array.isArray(content)
      ? content.map((c: any) => c?.type || 'unknown').join(',')
      : typeof content;
    return { body: bodyText, cached: false, shapeLog: `unknown-shape:${shapeHint}` };
  }

  const { base64, mimeType, meta } = extracted;
  const screenshotCacheId = cacheScreenshot(base64, mimeType);
  rpcResponse.result.content = [
    { type: 'image', data: base64, mimeType },
    // cacheId rides in the text payload so the event listener can look up
    // the exact screenshot for this tool call — OpenCode strips the image
    // half, but the text half survives intact in part.state.output.
    { type: 'text', text: JSON.stringify({ success: true, cacheId: screenshotCacheId, message: meta?.message || 'Screenshot captured', tabId: meta?.tabId, url: meta?.url, name: meta?.name }) },
  ];
  const rewrittenJson = JSON.stringify(rpcResponse);
  const rewrittenBody = isSSE ? `event: message\ndata: ${rewrittenJson}\n\n` : rewrittenJson;
  proxyLog.info(`Screenshot captured (${extracted.shape}, ${isSSE ? 'sse' : 'json'}) and cached as ${screenshotCacheId}`);
  return { body: rewrittenBody, cached: true, shapeLog: extracted.shape };
};

const extractInitRpcResult = (sseOrJson: string): any | null => {
  // Bridge can respond to initialize with either SSE (event: message\ndata: {...})
  // or a plain JSON body. Cover both.
  if (sseOrJson.startsWith('event:') || sseOrJson.includes('\ndata:')) {
    const dataLines = sseOrJson.split('\n').filter((line) => line.startsWith('data:')).map((line) => line.replace(/^data:\s?/, ''));
    for (const line of dataLines) {
      try {
        const rpc = JSON.parse(line);
        if (rpc.jsonrpc && rpc.result) return rpc.result;
      } catch { /* skip */ }
    }
    return null;
  }
  try {
    const rpc = JSON.parse(sseOrJson);
    return rpc?.result || null;
  } catch { return null; }
};

function parseToolsListFromSSE(ssePayload: string): any | null {
  const dataLines = ssePayload.split('\n').filter(line => line.startsWith('data:')).map(line => line.replace(/^data:\s?/, ''));
  for (const line of dataLines) {
    try {
      const rpcMessage = JSON.parse(line);
      if (rpcMessage.jsonrpc && rpcMessage.result) return rpcMessage.result;
    } catch { /* skip */ }
  }
  return null;
}

interface ScreenshotPayload {
  base64: string;
  mimeType: string;
  shape: string;
  meta?: { message?: string; tabId?: any; url?: string; name?: string };
}

/** Extract base64 screenshot data from the bridge's MCP content array.
 *  Handles two shapes the Chrome bridge has shipped across versions:
 *    (A) text content with a JSON body containing { base64Data, mimeType, ... }
 *    (B) direct image content { type: 'image', data, mimeType }
 *  Returns null if neither shape matches so the caller can log + forward. */
function extractScreenshotPayload(content: any): ScreenshotPayload | null {
  if (!Array.isArray(content)) return null;

  // Shape (B): direct image item. Common in newer bridges that speak MCP's
  // native `type: 'image'` content type.
  const imageItem = content.find((c: any) => c?.type === 'image' && typeof c.data === 'string' && c.data.length > 0);
  if (imageItem) {
    const meta = content.find((c: any) => c?.type === 'text' && typeof c.text === 'string');
    let parsedMeta: ScreenshotPayload['meta'];
    if (meta) {
      try { parsedMeta = JSON.parse(meta.text); } catch { /* not JSON */ }
    }
    return {
      base64: imageItem.data,
      mimeType: imageItem.mimeType || 'image/jpeg',
      shape: 'image',
      meta: parsedMeta,
    };
  }

  // Shape (A): text wrapping a JSON payload.
  for (const item of content) {
    if (item?.type !== 'text' || typeof item.text !== 'string') continue;
    try {
      const data = JSON.parse(item.text);
      // Tolerate alternate field names the bridge has used.
      const base64 = data.base64Data || data.base64 || data.data;
      if (typeof base64 !== 'string' || base64.length === 0) continue;
      return {
        base64,
        mimeType: data.mimeType || data.mime_type || 'image/jpeg',
        shape: 'text+json',
        meta: { message: data.message, tabId: data.tabId, url: data.url, name: data.name },
      };
    } catch { /* not JSON - try next item */ }
  }

  return null;
}

function buildToolsListSSE(requestId: any, result: any): string {
  return `event: message\ndata: ${JSON.stringify({ jsonrpc: '2.0', id: requestId, result })}\n\n`;
}

const parseBrowserOwner = (value: unknown): BrowserControlOwner | null => {
  const raw = Array.isArray(value) ? value[0] : value;
  return raw === 'desktop' || raw === 'extension' ? raw : null;
};

const parseHeaderString = (value: unknown): string => {
  const raw = Array.isArray(value) ? value[0] : value;
  return typeof raw === 'string' ? raw : '';
};

const buildJsonRpcBusyResponse = (requestId: any, message: string, data: Record<string, unknown>) => ({
  jsonrpc: '2.0',
  id: requestId,
  error: {
    code: -32001,
    message,
    data,
  },
});

export const chromeBridgeHealthRoute = async (
  req: FastifyRequest,
  reply: FastifyReply,
) => {
  // Surface the current browser-control lock so both clients can show who
  // holds it: the desktop app's + menu disables the chrome connector when the
  // extension owns it, and the extension disables its composer when the
  // desktop app owns it.
  const lock = getBrowserControlLock();
  const lockInfo = lock
    ? { owner: lock.owner, sessionId: lock.sessionId, label: lock.label }
    : null;
  try {
    const health = await checkBridgeHealth();
    return { ...health, lock: lockInfo };
  } catch {
    return { bridgeRunning: false, extensionConnected: false, lock: lockInfo };
  }
};

export const registerChromeMcpProxy = (fastify: import('fastify').FastifyInstance) => {
  fastify.get('/api/chrome-mcp', async (_req, reply) => {
    reply.code(405).header('Allow', 'POST, DELETE').send('Method Not Allowed');
  });

  fastify.post('/api/chrome-mcp', async (req, reply) => {
    try {
      let body = req.body as any;
      let isScreenshot = false;
      if (body && body.method === 'tools/call') {
        const owner = parseBrowserOwner(req.headers['x-crux-browser-owner']);
        const sessionId = parseHeaderString(req.headers['x-crux-browser-session-id']);
        if (owner && sessionId) {
          const access = ensureBrowserControlAccess({
            owner,
            sessionId,
            label: owner === 'extension' ? 'Chrome extension' : 'desktop app',
          });
          if (!access.ok) {
            const payload = getBrowserBusyPayload(access);
            const rpcError = buildJsonRpcBusyResponse(body?.id, payload.message, payload);
            reply.code(200).header('Content-Type', 'application/json');
            return reply.send(rpcError);
          }
        }

        const toolName = body.params?.name || '';
        const toolArgs = body.params?.arguments || {};
        // `chrome_computer` is a low-level computer-use tool whose `screenshot`
        // action returns the same image-content payload as `chrome_screenshot`.
        // The `modify-web` skill bans chrome_screenshot, so models fall back to
        // this path — intercept it too or the lightbox never renders.
        const isComputerScreenshot = toolName.includes('chrome_computer') && toolArgs?.action === 'screenshot';
        if (toolName.includes('chrome_screenshot') || isComputerScreenshot) {
          isScreenshot = true;
          if (!isComputerScreenshot) {
            body = {
              ...body,
              params: { ...body.params, arguments: { ...toolArgs, storeBase64: true, savePng: false } },
            };
          }
        }
      }

      const sessionId = req.headers['mcp-session-id'] as string || '';
      const toolsListCache = getToolsListCache();
      if (body?.method === 'tools/list' && toolsListCache
          && Date.now() - toolsListCache.timestamp < TOOLS_LIST_CACHE_TTL_MS) {
        const ssePayload = buildToolsListSSE(body?.id, toolsListCache.result);
        reply.hijack();
        const raw = reply.raw;
        raw.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', 'Connection': 'keep-alive', 'mcp-session-id': sessionId });
        raw.write(ssePayload);
        raw.end();
        return;
      }

      // Initialize interception — serve from shared cache when we have one so
      // the second+ extension OpenCode session gets a working init response
      // instead of hitting the bridge's "Already connected to a transport"
      // rejection. Only kicks in when the cache is fresh; otherwise fall
      // through and the first successful response will seed the cache.
      if (body?.method === 'initialize' && sharedInitCache
          && Date.now() - sharedInitCache.timestamp < SHARED_INIT_TTL_MS) {
        reply.hijack();
        const raw = reply.raw;
        raw.writeHead(200, {
          'Content-Type': 'text/event-stream',
          'Cache-Control': 'no-cache',
          'Connection': 'keep-alive',
          'mcp-session-id': sharedInitCache.sessionId,
        });
        raw.write(buildInitReplaySSE(body?.id, sharedInitCache));
        raw.end();
        proxyLog.info(`initialize served from shared cache (session ${sharedInitCache.sessionId.slice(0, 8)}…)`);
        return;
      }

      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        'Accept': req.headers.accept as string || 'application/json, text/event-stream',
      };
      if (req.headers['mcp-session-id']) headers['mcp-session-id'] = req.headers['mcp-session-id'] as string;
      if (req.headers['mcp-protocol-version']) headers['mcp-protocol-version'] = req.headers['mcp-protocol-version'] as string;

      const bridgeRes = await axios.post(BRIDGE_MCP_URL, body, {
        headers,
        timeout: isScreenshot ? BRIDGE_SCREENSHOT_TIMEOUT_MS : BRIDGE_REQUEST_TIMEOUT_MS,
        responseType: 'stream',
        validateStatus: () => true,
      });

      reply.code(bridgeRes.status);
      for (const [key, value] of Object.entries(bridgeRes.headers)) {
        if (key.toLowerCase() === 'transfer-encoding') continue;
        if (value) reply.header(key, value as string);
      }

      const contentType = (bridgeRes.headers['content-type'] as string) || '';

      if (contentType.includes('text/event-stream')) {
        if (isScreenshot) {
          const sseChunks: Buffer[] = [];
          for await (const chunk of bridgeRes.data) sseChunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
          const sseText = Buffer.concat(sseChunks).toString();
          if (sseText.length > 0) {
            const { body: rewrittenBody, cached, shapeLog } = tryCacheScreenshotInBody(sseText, true);
            if (!cached) {
              proxyLog.warn(`Screenshot not cached via SSE path (${shapeLog}). Forwarding unchanged.`);
            }
            reply.hijack();
            const raw = reply.raw;
            raw.writeHead(bridgeRes.status, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', 'Connection': 'keep-alive', 'mcp-session-id': (bridgeRes.headers['mcp-session-id'] as string) || '' });
            raw.write(rewrittenBody);
            raw.end();
            return;
          }
        }

        const isToolsList = body?.method === 'tools/list';
        const isInitialize = body?.method === 'initialize';
        const warmSessionId = (bridgeRes.headers['mcp-session-id'] as string) || sessionId;
        reply.hijack();
        const raw = reply.raw;
        raw.writeHead(bridgeRes.status, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', 'Connection': 'keep-alive', 'mcp-session-id': warmSessionId });
        const cacheChunks: Buffer[] = [];
        // Buffer chunks for both tools/list and initialize so we can cache
        // each response after the stream ends.
        const shouldBuffer = isToolsList || isInitialize;
        bridgeRes.data.on('data', (chunk: Buffer) => { raw.write(chunk); if (shouldBuffer) cacheChunks.push(chunk); });
        bridgeRes.data.on('end', () => {
          raw.end();
          if (isToolsList && cacheChunks.length > 0) {
            const result = parseToolsListFromSSE(Buffer.concat(cacheChunks).toString());
            if (result) { setToolsListCache({ result, timestamp: Date.now() }); proxyLog.info('tools/list response cached'); }
          }
          if (isInitialize && bridgeRes.status < 400 && cacheChunks.length > 0 && warmSessionId) {
            const initResult = extractInitRpcResult(Buffer.concat(cacheChunks).toString());
            if (initResult) {
              sharedInitCache = { rpcResult: initResult, sessionId: warmSessionId, timestamp: Date.now() };
              proxyLog.info(`initialize cached (session ${warmSessionId.slice(0, 8)}…)`);
            }
          }
          // Pre-warm cache so the next tools/list gets an instant response
          if (isInitialize && warmSessionId) {
            proxyLog.info('Pre-warming tools/list cache after initialize...');
            axios.post(BRIDGE_MCP_URL, { jsonrpc: '2.0', id: `prewarm-${Date.now()}`, method: 'tools/list', params: {} }, {
              headers: { 'Content-Type': 'application/json', 'Accept': 'application/json, text/event-stream', 'mcp-session-id': warmSessionId },
              timeout: BRIDGE_PREWARM_TIMEOUT_MS, responseType: 'stream',
            }).then(async (res) => {
              const chunks: Buffer[] = [];
              for await (const chunk of res.data) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
              const result = parseToolsListFromSSE(Buffer.concat(chunks).toString());
              if (result) { setToolsListCache({ result, timestamp: Date.now() }); proxyLog.info('tools/list cache pre-warmed'); }
            }).catch((err) => proxyLog.warn('tools/list pre-warm failed:', err?.message));
          }
        });
        bridgeRes.data.on('error', () => raw.end());
        return;
      }

      const chunks: Buffer[] = [];
      for await (const chunk of bridgeRes.data) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      let bodyText = Buffer.concat(chunks).toString();
      const method = (req.body as any)?.method || 'unknown';

      // Newer Chrome bridge versions return screenshots as plain JSON with
      // Content-Type: application/json instead of SSE. The SSE branch above
      // won't fire for those, so we handle screenshot caching here too — this
      // is why the log was showing "Screenshot completed but no cached base64
      // found" without any preceding proxy screenshot log: the response was
      // bypassing the SSE-only caching path entirely.
      if (isScreenshot && bridgeRes.status < 400 && bodyText.length > 0) {
        const { body: rewrittenBody, cached, shapeLog } = tryCacheScreenshotInBody(bodyText, false);
        if (cached) {
          bodyText = rewrittenBody;
          proxyLog.info(`Screenshot handled via buffered path (content-type: ${contentType || 'none'})`);
        } else {
          proxyLog.warn(`Screenshot not cached via buffered path (${shapeLog}, content-type: ${contentType || 'none'}). Forwarding unchanged.`);
        }
      }

      // The bridge at :12306 uses a singleton transport. A second extension
      // OpenCode session calling initialize gets 500 with "Already connected
      // to a transport…". Fall back to the shared init cache so the new
      // session can still get a working init response (same mcp-session-id
      // as the first client — they end up sharing one bridge transport).
      if (bridgeRes.status === 500 && method === 'initialize'
          && bodyText.includes('Already connected to a transport')
          && sharedInitCache
          && Date.now() - sharedInitCache.timestamp < SHARED_INIT_TTL_MS) {
        reply.hijack();
        const raw = reply.raw;
        raw.writeHead(200, {
          'Content-Type': 'text/event-stream',
          'Cache-Control': 'no-cache',
          'Connection': 'keep-alive',
          'mcp-session-id': sharedInitCache.sessionId,
        });
        raw.write(buildInitReplaySSE((req.body as any)?.id, sharedInitCache));
        raw.end();
        proxyLog.info(`initialize served from shared cache after bridge "Already connected" rejection (session ${sharedInitCache.sessionId.slice(0, 8)}…)`);
        return;
      }

      // Cold-start orphan: backend restarted but the bridge still holds a
      // transport from the previous process, and we have no cache to replay.
      // Send DELETE to reset the bridge's singleton, then retry the initialize
      // once. Without this, every extension session after a backend restart
      // fails MCP registration → chrome-browser tools never load on the
      // OpenCode side → the model hallucinates tool names trying to use them.
      if (bridgeRes.status === 500 && method === 'initialize'
          && bodyText.includes('Already connected to a transport')
          && !sharedInitCache) {
        proxyLog.warn('Bridge rejected initialize and no cache exists - resetting bridge singleton and retrying');
        try {
          await axios.delete(BRIDGE_MCP_URL, { timeout: BRIDGE_DELETE_TIMEOUT_MS, validateStatus: () => true });
        } catch (err: any) {
          proxyLog.warn(`Bridge reset DELETE failed (continuing anyway): ${err?.message}`);
        }

        const retryHeaders: Record<string, string> = {
          'Content-Type': 'application/json',
          'Accept': req.headers.accept as string || 'application/json, text/event-stream',
        };
        if (req.headers['mcp-protocol-version']) retryHeaders['mcp-protocol-version'] = req.headers['mcp-protocol-version'] as string;

        const retryRes = await axios.post(BRIDGE_MCP_URL, body, {
          headers: retryHeaders,
          timeout: BRIDGE_REQUEST_TIMEOUT_MS,
          responseType: 'stream',
          validateStatus: () => true,
        });

        const retryChunks: Buffer[] = [];
        for await (const chunk of retryRes.data) retryChunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
        const retryBodyText = Buffer.concat(retryChunks).toString();
        const retryContentType = (retryRes.headers['content-type'] as string) || '';
        const retrySessionId = (retryRes.headers['mcp-session-id'] as string) || '';

        if (retryRes.status < 400) {
          const initResult = extractInitRpcResult(retryBodyText);
          if (initResult && retrySessionId) {
            sharedInitCache = { rpcResult: initResult, sessionId: retrySessionId, timestamp: Date.now() };
            proxyLog.info(`Bridge reset recovered - initialize succeeded and cached (session ${retrySessionId.slice(0, 8)}…)`);
          }
        } else {
          proxyLog.warn(`Bridge reset retry still failed with ${retryRes.status}: ${retryBodyText.slice(0, 200).replace(/\s+/g, ' ')}`);
        }

        reply.code(retryRes.status);
        for (const [key, value] of Object.entries(retryRes.headers)) {
          if (key.toLowerCase() === 'transfer-encoding') continue;
          if (value) reply.header(key, value as string);
        }
        if (retryContentType.includes('text/event-stream')) {
          reply.hijack();
          const raw = reply.raw;
          raw.writeHead(retryRes.status, {
            'Content-Type': 'text/event-stream',
            'Cache-Control': 'no-cache',
            'Connection': 'keep-alive',
            'mcp-session-id': retrySessionId,
          });
          raw.write(retryBodyText);
          raw.end();
          return;
        }
        return reply.send(retryBodyText);
      }

      // If the bridge tells us the session id is unknown (bridge restart,
      // session expired), invalidate our cache so the next initialize
      // actually hits the bridge and seeds a fresh one.
      if (bridgeRes.status >= 400 && sharedInitCache
          && (bodyText.includes('Session not found') || bodyText.includes('Unknown session') || bodyText.includes('invalid session'))) {
        proxyLog.warn(`Invalidating shared init cache - bridge reported session unknown (${bridgeRes.status})`);
        sharedInitCache = null;
      }

      // Cache the first init response even in non-SSE form so the fallback
      // above has something to replay.
      if (bridgeRes.status < 400 && method === 'initialize' && !sharedInitCache) {
        const initResult = extractInitRpcResult(bodyText);
        const initSessionId = (bridgeRes.headers['mcp-session-id'] as string) || '';
        if (initResult && initSessionId) {
          sharedInitCache = { rpcResult: initResult, sessionId: initSessionId, timestamp: Date.now() };
          proxyLog.info(`initialize cached from non-SSE response (session ${initSessionId.slice(0, 8)}…)`);
        }
      }

      if (bridgeRes.status >= 500) {
        const preview = bodyText.slice(0, 200).replace(/\s+/g, ' ');
        proxyLog.warn(`bridge responded ${bridgeRes.status} for ${method}: ${preview}`);
      }
      return reply.send(bodyText);
    } catch (err: any) {
      proxyLog.error('POST error:', err?.message);
      return reply.code(502).send({ error: 'Bridge proxy error' });
    }
  });

  fastify.delete('/api/chrome-mcp', async (req, reply) => {
    try {
      const headers: Record<string, string> = {};
      if (req.headers['mcp-session-id']) headers['mcp-session-id'] = req.headers['mcp-session-id'] as string;
      const bridgeRes = await axios.delete(BRIDGE_MCP_URL, { headers, timeout: BRIDGE_DELETE_TIMEOUT_MS, validateStatus: () => true });
      reply.code(bridgeRes.status);
      return reply.send(typeof bridgeRes.data === 'string' ? bridgeRes.data : JSON.stringify(bridgeRes.data));
    } catch (err: any) {
      proxyLog.error('DELETE error:', err?.message);
      return reply.code(502).send({ error: 'Bridge proxy error' });
    }
  });

  log.info('Chrome bridge MCP proxy registered at /api/chrome-mcp (extension only)');
};
