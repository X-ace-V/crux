// custom-plugin/web-search-images.ts
// Rich web search tool that returns images alongside text results
// Uses Tavily API with include_images for visual search cards in chat

import { z } from 'zod';
import { createLogger, errMsg } from '../utils/logger.js';

const log = createLogger('WEB_SEARCH_IMAGES');

const MAX_SEARCH_RESULTS = 10;
const MAX_GALLERY_IMAGES = 10;
const FAVICON_SIZE_PX = 32;

export const webSearchImagesTools = {
  web_search_images: {
    description: `Search the web and return results with images for rich visual display in the chat.
Use this tool instead of web_search when the user asks about topics that benefit from visual context - news, people, places, events, products, how-to guides, science, history, geography, etc.
Returns structured results with images, source info, and snippets that render as rich visual cards in the chat.
For purely technical/code questions, the regular web_search tool is sufficient.`,
    args: {
      query: z.string().describe('The search query'),
      max_results: z.number().optional().describe('Maximum number of results (default 5, max 10)'),
      search_depth: z.enum(['basic', 'advanced']).optional().describe('Search depth - basic is faster, advanced is more thorough'),
      topic: z.enum(['general', 'news']).optional().describe('Search topic - use "news" for current events'),
    },
    async execute(args: {
      query: string;
      max_results?: number;
      search_depth?: string;
      topic?: string;
    }) {
      const { query, max_results = 5, search_depth = 'basic', topic = 'general' } = args;
      const apiKey = process.env.TAVILY_API_KEY;

      if (!apiKey) {
        return JSON.stringify({
          error: 'NO_TAVILY_KEY',
          message: 'Web search with images requires a Tavily API key which is not configured. Offer the user alternatives: use generate_image to create an image, or use regular web_search for text-only results. Mention they can add a Tavily key in Settings → Models to enable image search.',
        });
      }

      try {
        const response = await fetch('https://api.tavily.com/search', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${apiKey}`,
          },
          body: JSON.stringify({
            query,
            max_results: Math.min(max_results, MAX_SEARCH_RESULTS),
            search_depth,
            topic,
            include_images: true,
            include_image_descriptions: true,
          }),
          signal: AbortSignal.timeout(10000),
        });

        if (!response.ok) {
          const errText = await response.text();
          log.error(`Tavily API error (${response.status}):`, errText);
          return JSON.stringify({ error: `Search failed with status ${response.status}` });
        }

        const data = await response.json() as Record<string, any>;

        // Tavily returns images as either string[] or {url, description}[] — normalize to consistent shape
        // Only 3-4 shown in grid, rest available in lightbox gallery
        const images = (data.images || []).slice(0, MAX_GALLERY_IMAGES).map((image: any) => {
          if (typeof image === 'string') return { url: image, description: '' };
          return { url: image.url || '', description: image.description || '' };
        }).filter((image: any) => image.url);

        const results = (data.results || []).map((result: any) => {
          let domain = '';
          try { domain = new URL(result.url).hostname.replace(/^www\./, ''); } catch { /* ignore */ }
          return {
            title: result.title || '',
            url: result.url || '',
            content: result.content || '',
            score: result.score || 0,
            publishedDate: result.published_date || '',
            domain,
            favicon: domain ? `https://www.google.com/s2/favicons?domain=${domain}&sz=${FAVICON_SIZE_PX}` : '',
          };
        });

        log.info(`Search "${query}": ${results.length} results, ${images.length} images`);

        return JSON.stringify({
          success: true,
          query,
          topic,
          results,
          images,
          answer: data.answer || '',
        });
      } catch (err: unknown) {
        const msg = errMsg(err);
        log.error(`Web search images error: ${msg}`);
        return JSON.stringify({ error: `Search failed: ${msg}` });
      }
    },
  },
};
