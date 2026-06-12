// services/liveAssist/annotations/summarize.ts
// Compact textual record of what a turn drew, appended to the persisted
// agent message as "[drew on screen: ...]". This is the model's MEMORY of
// its own drawings — without it, a follow-up like "what does the purple
// rectangle represent?" hits total amnesia (the visible text never mentioned
// the rectangle, and the raw screen capture can't see the overlay).
//
// Deliberately tight (hard cap) so drawing history can never crowd the
// conversation context: the prior-turns budget stays the bottleneck.

import { parseActions, parsePrimitives } from './types.js';
import type { DrawBlock as Block } from './fenceFilter.js';

const MAX_SUMMARY_CHARS = 240;

export const summarizeBlocksForHistory = (blocks: Block[]): string => {
  const parts: string[] = [];
  for (const b of blocks) {
    if (b.tag === 'annotate') {
      for (const a of parseActions(b.content)) {
        if (a.action === 'clear') {
          parts.push('cleared previous marks');
        } else if (a.action === 'path') {
          parts.push(
            `path connecting ${a.waypoints.map((w) => `"${w}"`).join(' -> ')}`
            + (a.label ? ` labeled "${a.label}"` : ''),
          );
        } else {
          parts.push(
            `${a.action} on "${a.target}"`
            + (a.label ? ` labeled "${a.label}"` : '')
            + (a.color ? ` (${a.color})` : ''),
          );
        }
      }
    } else {
      const prims = parsePrimitives(b.content);
      if (prims.length === 0) continue;
      const counts = new Map<string, number>();
      const texts: string[] = [];
      const colors = new Set<string>();
      for (const p of prims) {
        if (p.kind === 'text') texts.push(p.text);
        else counts.set(p.kind, (counts.get(p.kind) ?? 0) + 1);
        if (p.color) colors.add(p.color);
      }
      const seg: string[] = [];
      for (const [kind, n] of counts) seg.push(`${n} ${kind}${n > 1 ? 's' : ''}`);
      if (texts.length > 0) seg.push(`text: ${texts.map((t) => `"${t}"`).join(', ')}`);
      if (colors.size > 0) seg.push(`colors: ${[...colors].join(', ')}`);
      parts.push(`freehand sketch (${seg.join('; ')})`);
    }
  }
  let summary = parts.join('; ');
  if (summary.length > MAX_SUMMARY_CHARS) {
    summary = `${summary.slice(0, MAX_SUMMARY_CHARS - 3)}...`;
  }
  return summary;
};
