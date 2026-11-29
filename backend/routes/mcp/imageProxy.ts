// routes/mcp/imageProxy.ts
// Image proxy with SSRF protection — proxies remote images (e.g. web-search thumbnails).

import type { FastifyRequest, FastifyReply } from 'fastify';
import http from 'http';
import https from 'https';
import axios, { type AxiosResponse } from 'axios';
import { log, IMAGE_PROXY_TIMEOUT_MS, IMAGE_CACHE_MAX_AGE_SECONDS } from './shared.js';
import { errMsg } from '../../utils/logger.js';
import { assertPublicHttpUrl, publicOnlyLookup, SsrfBlockedError } from '../../lib/ssrfGuard.js';

const MAX_PROXY_REDIRECTS = 5;
const httpAgent = new http.Agent({ lookup: publicOnlyLookup });
const httpsAgent = new https.Agent({ lookup: publicOnlyLookup });

/** The upstream Content-Type if it is a single image/* type, else null (never pass HTML etc. through). */
export const imageContentType = (raw: unknown): string | null => {
  const type = String(raw ?? '').split(';')[0].trim().toLowerCase();
  return /^image\/[a-z0-9.+-]+$/.test(type) ? type : null;
};

// GET /api/mcp/image-proxy
export const mcpImageProxyRoute = async (
  req: FastifyRequest<{ Querystring: { url?: string } }>,
  reply: FastifyReply,
) => {
  const { url } = req.query;
  // The response is shown as an <img>; never let it run as a document if opened directly.
  reply.header('X-Content-Type-Options', 'nosniff');
  reply.header('Content-Security-Policy', 'sandbox');
  // Required for Chrome extensions with cross_origin_embedder_policy: require-corp
  reply.header('Cross-Origin-Resource-Policy', 'cross-origin');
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
        httpAgent,
        httpsAgent,
        proxy: false, // a proxy would do the DNS lookup itself, bypassing publicOnlyLookup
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
      response?.data?.destroy?.();
      return reply.code(response?.status ?? 502).send({ error: `Upstream returned ${response?.status ?? 'no response'}` });
    }

    const contentType = imageContentType(response.headers['content-type']);
    if (!contentType) {
      response.data?.destroy?.();
      return reply.code(415).send({ error: 'Upstream is not an image' });
    }
    reply.header('Content-Type', contentType);
    // Web search images rarely change — long cache is safe
    reply.header('Cache-Control', `public, max-age=${IMAGE_CACHE_MAX_AGE_SECONDS}`);

    return reply.send(response.data);
  } catch (err: unknown) {
    const cause = (err as { cause?: unknown })?.cause;
    if (cause instanceof SsrfBlockedError) err = cause;
    if (err instanceof SsrfBlockedError) {
      return reply.code(403).send({ error: err.message });
    }
    log.error(`Image proxy error: ${errMsg(err)}`);
    return reply.code(500).send({ error: 'Failed to proxy image' });
  }
};
