// opencode-plugin/openwork-tools.ts
import type { Plugin } from '@opencode-ai/plugin';
import { tavily } from '@tavily/core';
import { z } from 'zod';

export const OpenWorkToolsPlugin: Plugin = async () => {
  const apiKey = process.env.TAVILY_API_KEY;

  if (!apiKey) {
    console.warn('[OPENWORK PLUGIN] TAVILY_API_KEY not set - web_search tool disabled');
    return {};
  }

  const tvly = tavily({ apiKey });

  return {
    tool: {
      web_search: {
        description: `Search the web for current information, news, documentation, or answers to questions.
Returns relevant URLs with titles and snippets.
After getting results, use the built-in webfetch tool to retrieve full content from specific URLs if needed.`,
        args: {
          query: z.string().describe('The search query'),
          max_results: z
            .number()
            .min(1)
            .max(10)
            .optional()
            .describe('Maximum number of results (1-10, default: 5)'),
          search_depth: z
            .enum(['basic', 'advanced'])
            .optional()
            .describe('Search depth - use "advanced" for complex queries'),
          topic: z
            .enum(['general', 'news'])
            .optional()
            .describe('Topic filter - use "news" for recent events'),
        },
        async execute(args: {
          query: string;
          max_results?: number;
          search_depth?: 'basic' | 'advanced';
          topic?: 'general' | 'news';
        }) {
          try {
            const results = await tvly.search(args.query, {
              maxResults: args.max_results || 5,
              searchDepth: args.search_depth || 'basic',
              topic: args.topic || 'general',
              includeAnswer: true,
            });

            if (!results.results || results.results.length === 0) {
              return `No results found for: "${args.query}"`;
            }

            // Format results for the agent
            const formatted = results.results
              .map(
                (r, i) =>
                  `[${i + 1}] ${r.title}\n    URL: ${r.url}\n    ${r.content || 'No snippet available'}`
              )
              .join('\n\n');

            let output = '';

            if (results.answer) {
              output += `Quick Answer: ${results.answer}\n\n`;
            }

            output += `Search Results:\n${formatted}`;
            output += `\n\n---\nTip: Use the webfetch tool with any URL above to get full page content.`;

            return output;
          } catch (error) {
            const message = error instanceof Error ? error.message : 'Unknown error';
            console.error('[WEB_SEARCH] Error:', message);
            return `Search failed: ${message}`;
          }
        },
      },
    },
  };
};

export default OpenWorkToolsPlugin;