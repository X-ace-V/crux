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
 */
export function buildInlineBlocksFromParts(messageId: string, parts: StoredPart[]): InlineBlock[] {
  if (!parts || parts.length === 0) return [];

  // Sort by partOrder then timestamp
  const sorted = [...parts].sort((a, b) => a.partOrder - b.partOrder || a.timestamp - b.timestamp);

  const blocks: InlineBlock[] = [];
  let lastType: string | null = null;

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
      const toolItem = {
        id: part.id,
        tool: part.data.tool || 'unknown',
        title: part.data.title || part.data.tool || 'unknown',
        status: (part.data.status || 'completed') as 'pending' | 'running' | 'completed' | 'error',
        input: part.data.input,
        output: part.data.output,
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
      // Text parts: the latest one has the full accumulated text
      // Just use the last text part's content as the block
      if (lastType === 'text') {
        // Update existing text block with latest content
        const lastBlock = blocks[blocks.length - 1];
        if (lastBlock && lastBlock.type === 'text') {
          blocks[blocks.length - 1] = { type: 'text', content: part.data.text };
        }
      } else {
        blocks.push({ type: 'text', content: part.data.text });
      }
      lastType = 'text';
    }
  }

  return blocks;
}
