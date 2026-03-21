// custom-plugin/web-search-images.ts
// Rich web search tool that returns images alongside text results
// Uses Tavily API with include_images for visual search cards in chat

import { z } from 'zod';
import { createLogger } from '../utils/logger.js';

const log = createLogger('WEB_SEARCH_IMAGES');

export const webSearchImagesTools = {
  web_search_images: {
    description: `Search the web and return results with images for rich visual display in the chat.
Use this tool instead of web_search when the user asks about topics that benefit from visual context — news, people, places, events, products, how-to guides, science, history, geography, etc.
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
        log.error('TAVILY_API_KEY not configured');
        return JSON.stringify({ error: 'TAVILY_API_KEY not configured. Add it to your .env file.' });
      }

      try {
        const response = await fetch('https://api.tavily.com/search', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            api_key: apiKey,
            query,
            max_results: Math.min(max_results, 10),
            search_depth,
            topic,
            include_images: true,
            include_image_descriptions: true,
          }),
        });

        if (!response.ok) {
          const errText = await response.text();
          log.error(`Tavily API error (${response.status}):`, errText);
          return JSON.stringify({ error: `Search failed with status ${response.status}` });
        }

        const data = await response.json() as Record<string, any>;

        // Normalize images — handle both string[] and {url, description}[] formats
        // Keep up to 10 images for the lightbox gallery (only 3-4 shown in grid)
        const images = (data.images || []).slice(0, 10).map((img: any) => {
          if (typeof img === 'string') return { url: img, description: '' };
          return { url: img.url || '', description: img.description || '' };
        }).filter((img: any) => img.url);

        // Build results with favicon URLs
        const results = (data.results || []).map((r: any) => {
          let domain = '';
          try { domain = new URL(r.url).hostname.replace(/^www\./, ''); } catch { /* ignore */ }
          return {
            title: r.title || '',
            url: r.url || '',
            content: r.content || '',
            score: r.score || 0,
            publishedDate: r.published_date || '',
            domain,
            favicon: domain ? `https://www.google.com/s2/favicons?domain=${domain}&sz=32` : '',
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
      } catch (err: any) {
        log.error('Web search images error:', err?.message || err);
        return JSON.stringify({ error: `Search failed: ${err?.message || 'Unknown error'}` });
      }
    },
  },
};
