// routes/mcp/chromeBridgeProxy.ts
// Chrome bridge MCP proxy — used by browser extension agent only (not a desktop connector).

import type { FastifyRequest, FastifyReply } from 'fastify';
import axios from 'axios';
import { CHROME_BRIDGE_PORT } from '../../config.js';
import { checkBridgeHealth } from '../../services/mcp/chromeBridge.js';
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

function buildToolsListSSE(requestId: any, result: any): string {
  return `event: message\ndata: ${JSON.stringify({ jsonrpc: '2.0', id: requestId, result })}\n\n`;
}

export const chromeBridgeHealthRoute = async (
  req: FastifyRequest,
  reply: FastifyReply,
) => {
  try {
    const health = await checkBridgeHealth();
    return health;
  } catch {
    return { bridgeRunning: false, extensionConnected: false };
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
        const toolName = body.params?.name || '';
        if (toolName.includes('chrome_screenshot')) {
          isScreenshot = true;
          body = {
            ...body,
            params: { ...body.params, arguments: { ...(body.params?.arguments || {}), storeBase64: true, savePng: false } },
          };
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
          const dataLines = sseText.split('\n').filter(line => line.startsWith('data: ')).map(line => line.slice(6));
          const jsonStr = dataLines.join('');
          if (jsonStr) {
            let responseJson = jsonStr;
            try {
              const rpcResponse = JSON.parse(jsonStr);
              const content = rpcResponse?.result?.content;
              if (Array.isArray(content) && content.length > 0 && content[0]?.type === 'text') {
                const screenshotData = JSON.parse(content[0].text);
                if (screenshotData.base64Data) {
                  const mimeType = screenshotData.mimeType || 'image/jpeg';
                  const screenshotCacheId = cacheScreenshot(screenshotData.base64Data, mimeType);
                  rpcResponse.result.content = [
                    { type: 'image', data: screenshotData.base64Data, mimeType },
                    { type: 'text', text: JSON.stringify({ success: true, message: screenshotData.message || 'Screenshot captured', tabId: screenshotData.tabId, url: screenshotData.url, name: screenshotData.name }) },
                  ];
                  responseJson = JSON.stringify(rpcResponse);
                  proxyLog.info(`Screenshot captured and cached as ${screenshotCacheId}`);
                }
              }
            } catch { /* forward original */ }
            reply.hijack();
            const raw = reply.raw;
            raw.writeHead(bridgeRes.status, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', 'Connection': 'keep-alive', 'mcp-session-id': (bridgeRes.headers['mcp-session-id'] as string) || '' });
            raw.write(`event: message\ndata: ${responseJson}\n\n`);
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
        bridgeRes.data.on('data', (chunk: Buffer) => { raw.write(chunk); if (isToolsList) cacheChunks.push(chunk); });
        bridgeRes.data.on('end', () => {
          raw.end();
          if (isToolsList && cacheChunks.length > 0) {
            const result = parseToolsListFromSSE(Buffer.concat(cacheChunks).toString());
            if (result) { setToolsListCache({ result, timestamp: Date.now() }); proxyLog.info('tools/list response cached'); }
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
      const bodyText = Buffer.concat(chunks).toString();
      // The bridge at :12306 sometimes responds 5xx during startup (extension
      // not yet attached, stale session). We forward it transparently — but
      // without a log line the only visible trace is the HTTP line with no
      // reason. Capture a short body preview so diagnosis is possible.
      if (bridgeRes.status >= 500) {
        const preview = bodyText.slice(0, 200).replace(/\s+/g, ' ');
        const method = (req.body as any)?.method || 'unknown';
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
