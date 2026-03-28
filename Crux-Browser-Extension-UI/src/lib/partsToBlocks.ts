import type { InlineBlock } from '../types/chat';
import { buildThinkingSteps } from './reasoning';

interface StoredPart {
  id: string;
  type: 'reasoning' | 'text' | 'tool';
  data: Record<string, any>;
  partOrder: number;
  timestamp: number;
}

/**
 * Convert stored message parts back to InlineBlock[] for rendering.
 * Matches the desktop's buildInlineBlocksFromParts logic:
 * - Consecutive same-type parts are merged into one block
 * - Different types create new blocks (preserving interleaving order)
 * - Non-consecutive text blocks get a '---\n\n' separator prefix
 */
export function buildInlineBlocksFromParts(messageId: string, parts: StoredPart[]): InlineBlock[] {
  if (!parts || parts.length === 0) return [];

  // Sort by partOrder then timestamp
  const sorted = [...parts].sort((a, b) => a.partOrder - b.partOrder || a.timestamp - b.timestamp);

  const blocks: InlineBlock[] = [];
  let lastType: string | null = null;
  let hasSeenTextBlock = false;

  for (const part of sorted) {
    if (part.type === 'reasoning' && part.data.text) {
      const steps = buildThinkingSteps(messageId, part.data.text);
      if (lastType === 'reasoning') {
        // Merge into existing reasoning block
        const lastBlock = blocks[blocks.length - 1];
        if (lastBlock && lastBlock.type === 'reasoning') {
          blocks[blocks.length - 1] = {
            type: 'reasoning',
            steps: [...lastBlock.steps, ...steps],
          };
        }
      } else {
        blocks.push({ type: 'reasoning', steps });
      }
      lastType = 'reasoning';

    } else if (part.type === 'tool') {
      // Hydrate web_search_images data from stored output
      let webSearchFields: Record<string, any> = {};
      if (part.data.tool === 'web_search_images' && part.data.status === 'completed' && part.data.output) {
        try {
          const out = typeof part.data.output === 'string' ? JSON.parse(part.data.output) : part.data.output;
          if (out?.success || out?.images) {
            webSearchFields = {
              webSearchImages: (out.images || []).map((img: any) => ({
                url: img.url || '', description: img.description || '',
              })),
              webSearchResults: (out.results || []).map((r: any) => ({
                title: r.title || '', url: r.url || '', content: r.content || '',
                publishedDate: r.publishedDate || '', domain: r.domain || '', favicon: r.favicon || '',
              })),
              webSearchQuery: out.query || part.data.input?.query || '',
            };
          }
        } catch { /* parse failure */ }
      }

      const toolItem = {
        id: part.id,
        tool: part.data.tool || 'unknown',
        title: part.data.title || part.data.tool || 'unknown',
        status: (part.data.status || 'completed') as 'pending' | 'running' | 'completed' | 'error',
        input: part.data.input,
        output: part.data.output,
        ...webSearchFields,
        // Hydrate screenshot data URL (enriched by backend history endpoint)
        ...(part.data.screenshotDataUrl ? { screenshotDataUrl: part.data.screenshotDataUrl } : {}),
      };

      if (lastType === 'tool') {
        // Append to existing tools block
        const lastBlock = blocks[blocks.length - 1];
        if (lastBlock && lastBlock.type === 'tools') {
          blocks[blocks.length - 1] = {
            type: 'tools',
            items: [...lastBlock.items, toolItem],
          };
        }
      } else {
        blocks.push({ type: 'tools', items: [toolItem] });
      }
      lastType = 'tool';

    } else if (part.type === 'text' && part.data.text) {
      if (lastType === 'text') {
        // Append to existing text block with newline join
        const lastBlock = blocks[blocks.length - 1];
        if (lastBlock && lastBlock.type === 'text') {
          blocks[blocks.length - 1] = {
            type: 'text',
            content: lastBlock.content + '\n\n' + part.data.text,
          };
        }
      } else {
        // New text block — prepend separator if there was a previous text block
        const prefix = hasSeenTextBlock ? '---\n\n' : '';
        blocks.push({ type: 'text', content: prefix + part.data.text });
      }
      hasSeenTextBlock = true;
      lastType = 'text';
    }
  }

  return blocks;
}
