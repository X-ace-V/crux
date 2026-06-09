// routes/mcp/imageProxy.ts
// Image proxy with SSRF protection — proxies remote images (e.g. web-search thumbnails).

import type { FastifyRequest, FastifyReply } from 'fastify';
import axios, { type AxiosResponse } from 'axios';
import { log, IMAGE_PROXY_TIMEOUT_MS, IMAGE_CACHE_MAX_AGE_SECONDS } from './shared.js';
import { errMsg } from '../../utils/logger.js';
import { assertPublicHttpUrl, SsrfBlockedError } from '../../lib/ssrfGuard.js';

const MAX_PROXY_REDIRECTS = 5;

// GET /api/mcp/image-proxy
export const mcpImageProxyRoute = async (
  req: FastifyRequest<{ Querystring: { url?: string } }>,
  reply: FastifyReply,
) => {
  const { url } = req.query;
  if (!url) {
    return reply.code(400).send({ error: 'url query parameter required' });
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

    // Follow redirects manually so each hop is SSRF-checked — axios's own
    // redirect-following would chase a 3xx into internal space unvalidated.
    let currentUrl = url;
    let response: AxiosResponse | undefined;
    for (let hop = 0; hop <= MAX_PROXY_REDIRECTS; hop++) {
      await assertPublicHttpUrl(currentUrl);
      const hopResponse = await axios.get(currentUrl, {
        headers,
        responseType: 'stream',
        validateStatus: () => true,
        timeout: IMAGE_PROXY_TIMEOUT_MS,
        maxRedirects: 0,
      });
      response = hopResponse;

      const isRedirect = hopResponse.status >= 300 && hopResponse.status < 400;
      const location = hopResponse.headers['location'] as string | undefined;
      if (!isRedirect || !location) break;

      hopResponse.data?.destroy?.(); // release the redirect response socket before the next hop
      if (hop === MAX_PROXY_REDIRECTS) {
        return reply.code(502).send({ error: 'Too many redirects' });
      }
      currentUrl = new URL(location, currentUrl).toString();
    }

    if (!response || response.status < 200 || response.status >= 300) {
      return reply.code(response?.status ?? 502).send({ error: `Upstream returned ${response?.status ?? 'no response'}` });
    }

    const contentType = (response.headers['content-type'] as string) || 'image/png';
    reply.header('Content-Type', contentType);
    // Web search images rarely change — long cache is safe
    reply.header('Cache-Control', `public, max-age=${IMAGE_CACHE_MAX_AGE_SECONDS}`);
    // Required for Chrome extensions with cross_origin_embedder_policy: require-corp
    reply.header('Cross-Origin-Resource-Policy', 'cross-origin');

    return reply.send(response.data);
  } catch (err: unknown) {
    if (err instanceof SsrfBlockedError) {
      return reply.code(403).send({ error: err.message });
    }
    log.error(`Image proxy error: ${errMsg(err)}`);
    return reply.code(500).send({ error: 'Failed to proxy image' });
  }
};
