// routes/mcp/imageProxy.ts
// Image proxy with SSRF protection — proxies images needing auth headers (e.g. Stitch/Google).

import type { FastifyRequest, FastifyReply } from 'fastify';
import axios from 'axios';
import { getConnectorAuthData } from '../../services/mcp/connectors.js';
import { log, IMAGE_PROXY_TIMEOUT_MS, IMAGE_CACHE_MAX_AGE_SECONDS } from './shared.js';
import { errMsg } from '../../utils/logger.js';

// GET /api/mcp/image-proxy
export const mcpImageProxyRoute = async (
  req: FastifyRequest<{ Querystring: { url?: string } }>,
  reply: FastifyReply,
) => {
  const userId = (req as any).authUser?.id;
  const { url } = req.query;
  if (!url) {
    return reply.code(400).send({ error: 'url query parameter required' });
  }

  // SSRF protection: block private/internal IPs and non-HTTP schemes
  try {
    const parsedUrl = new URL(url);
    if (!['http:', 'https:'].includes(parsedUrl.protocol)) {
      return reply.code(400).send({ error: 'Only HTTP/HTTPS URLs are allowed' });
    }
    const hostname = parsedUrl.hostname;
    const isBlockedHost =
      hostname === 'localhost' ||
      hostname === '[::1]' ||
      /^127\./.test(hostname) ||
      /^10\./.test(hostname) ||
      /^172\.(1[6-9]|2\d|3[01])\./.test(hostname) ||
      /^192\.168\./.test(hostname) ||
      /^169\.254\./.test(hostname) ||
      /^0\./.test(hostname) ||
      hostname === 'metadata.google.internal';
    if (isBlockedHost) {
      return reply.code(403).send({ error: 'Requests to internal addresses are not allowed' });
    }
  } catch {
    return reply.code(400).send({ error: 'Invalid URL' });
  }

  try {
    let urlOrigin = '';
    try { urlOrigin = new URL(url).origin; } catch { /* ignore */ }

    // Browser-like headers to bypass bot protection (Cloudflare, etc.)
    const headers: Record<string, string> = {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
      'Accept': 'image/avif,image/webp,image/apng,image/svg+xml,image/*,*/*;q=0.8',
      'Accept-Language': 'en-US,en;q=0.9',
      'Accept-Encoding': 'gzip, deflate, br',
      'Sec-CH-UA': '"Chromium";v="131", "Not_A Brand";v="24", "Google Chrome";v="131"',
      'Sec-CH-UA-Mobile': '?0',
      'Sec-CH-UA-Platform': '"Windows"',
      'Sec-Fetch-Dest': 'image',
      'Sec-Fetch-Mode': 'no-cors',
      'Sec-Fetch-Site': 'cross-site',
      ...(urlOrigin ? { 'Referer': urlOrigin + '/' } : {}),
    };

    if (url.includes('googleapis.com') || url.includes('googleusercontent.com')) {
      const authData = await getConnectorAuthData(userId, 'stitch');
      const apiKey = authData?.credentials?.apiKey as string | undefined;
      if (apiKey) {
        headers['X-Goog-Api-Key'] = apiKey;
      }
    }

    const response = await axios.get(url, {
      headers,
      responseType: 'stream',
      validateStatus: () => true,
      timeout: IMAGE_PROXY_TIMEOUT_MS,
      maxRedirects: 10,
    });

    if (response.status < 200 || response.status >= 300) {
      return reply.code(response.status).send({ error: `Upstream returned ${response.status}` });
    }

    const contentType = (response.headers['content-type'] as string) || 'image/png';
    reply.header('Content-Type', contentType);
    // Web search images rarely change — long cache is safe
    reply.header('Cache-Control', `public, max-age=${IMAGE_CACHE_MAX_AGE_SECONDS}`);
    // Required for Chrome extensions with cross_origin_embedder_policy: require-corp
    reply.header('Cross-Origin-Resource-Policy', 'cross-origin');

    return reply.send(response.data);
  } catch (err: unknown) {
    log.error(`Image proxy error: ${errMsg(err)}`);
    return reply.code(500).send({ error: 'Failed to proxy image' });
  }
};
