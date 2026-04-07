import type { InlineBlock } from '../../types/chat';

const UI_CARD_MARKER_RE = /\{ui_card:([^}]+)\}/g;

/**
 * Walk a message's inline blocks once and strip duplicate `{ui_card:X}`
 * marker occurrences. Keeps the FIRST occurrence of each marker id (so the
 * card still renders) and removes every subsequent occurrence — including
 * occurrences that land in a later text block. The MarkdownRenderer's own
 * within-block dedup only protects against duplicates inside one text block;
 * this function extends that guarantee across the whole message, which is
 * the case the model usually trips on (one marker in pre-tool text, another
 * in post-tool text).
 *
 * Returns the original blocks reference unchanged when there are no
 * duplicates, so memoization stays cheap.
 */
export function stripDuplicateUiCardMarkers(blocks: InlineBlock[]): InlineBlock[] {
  if (!blocks || blocks.length === 0) return blocks;
  const seen = new Set<string>();
  let mutated = false;
  const cleaned = blocks.map((block) => {
    if (block.type !== 'text') return block;
    if (!block.content || !block.content.includes('{ui_card:')) return block;
    UI_CARD_MARKER_RE.lastIndex = 0;
    let result = '';
    let lastIndex = 0;
    let blockMutated = false;
    let match: RegExpExecArray | null;
    while ((match = UI_CARD_MARKER_RE.exec(block.content)) !== null) {
      const id = match[1];
      if (seen.has(id)) {
        result += block.content.slice(lastIndex, match.index);
        lastIndex = match.index + match[0].length;
        blockMutated = true;
      } else {
        seen.add(id);
      }
    }
    if (!blockMutated) return block;
    result += block.content.slice(lastIndex);
    mutated = true;
    return { ...block, content: result };
  });
  return mutated ? cleaned : blocks;
}
