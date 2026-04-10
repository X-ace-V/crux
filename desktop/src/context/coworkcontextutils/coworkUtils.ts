/**
 * Pure helpers for converting stored session data back into runtime types.
 * Used when loading a session from the DB (tool calls → ToolEvents, raw diffs → hunks, etc.).
 */

import type { ToolEvent, FileDiff, ToolStatus, DisplayType, DiffHunk } from '../../types/cowork';

/** Parse a raw unified diff string into structured hunks. */
export const parseDiffToHunks = (diffString: string | undefined): DiffHunk[] => {
  if (!diffString) return [];

  const lines = diffString.split('\n');
  const hunks: DiffHunk[] = [];
  let currentHunk: DiffHunk | null = null;

  for (const line of lines) {
    const hunkMatch = line.match(/^@@ -(\d+),?\d* \+(\d+),?\d* @@/);

    if (hunkMatch) {
      if (currentHunk) {
        hunks.push(currentHunk);
      }
      currentHunk = {
        oldStart: parseInt(hunkMatch[1], 10),
        newStart: parseInt(hunkMatch[2], 10),
        lines: [],
      };
      continue;
    }

    if (!currentHunk) continue;

    if (line.startsWith('+') && !line.startsWith('+++')) {
      currentHunk.lines.push({ type: 'added', content: line.slice(1) });
    } else if (line.startsWith('-') && !line.startsWith('---')) {
      currentHunk.lines.push({ type: 'removed', content: line.slice(1) });
    } else if (line.startsWith(' ')) {
      currentHunk.lines.push({ type: 'context', content: line.slice(1) });
    }
  }

  if (currentHunk) {
    hunks.push(currentHunk);
  }

  return hunks;
};

/** Build ThinkingStep[] from reasoning markdown — splits on **bold** headers. */
import type { ThinkingStep, InlineBlock } from '../../types/chat';
import type { StoredMessagePart } from '../../types/cowork';

export const buildThinkingStepsFromReasoning = (messageId: string, text: string): ThinkingStep[] => {
  if (!text || text.trim() === '') return [];

  const headerRegex = /^\*\*(.+?)\*\*$/gm;
  let match;
  const headers: { title: string; index: number }[] = [];

  while ((match = headerRegex.exec(text)) !== null) {
    headers.push({ title: match[1].trim(), index: match.index });
  }

  // No headers — wrap the entire text in a single "Thinking" step
  if (headers.length === 0) {
    return [{
      id: `loaded-reasoning-${messageId}-0`,
      title: 'Thinking',
      subEvents: [{ type: 'log', text: text.trim() }],
      isCoworkMode: true,
    }];
  }

  // One ThinkingStep per **header** section
  const steps: ThinkingStep[] = [];

  for (let i = 0; i < headers.length; i++) {
    const currentHeader = headers[i];
    const nextHeader = headers[i + 1];
    const startPos = currentHeader.index + currentHeader.title.length + 4;
    const endPos = nextHeader ? nextHeader.index : text.length;
    const content = text.slice(startPos, endPos).trim();

    steps.push({
      id: `loaded-reasoning-${messageId}-${i}`,
      title: currentHeader.title,
      subEvents: content ? [{ type: 'status', text: content }] : [],
      isCoworkMode: true,
    });
  }

  return steps;
};

/** Convert a stored tool call into a ToolEvent for the Cowork UI. */
export const convertToolCallToEvent = (tc: any, messageId: string): ToolEvent => {
  let toolData: Record<string, any> = {};

  if (tc.parsedData && Object.keys(tc.parsedData).length > 0) {
    toolData = tc.parsedData;
  } else {
    toolData = {
      ...tc.input,
      ...tc.output,
    };
  }

  return {
    id: tc.id,
    messageId: messageId,
    tool: tc.tool,
    status: (tc.status || 'completed') as ToolStatus,
    displayType: (tc.displayType || 'default') as DisplayType,
    title: tc.title,
    data: toolData,
    timestamp: tc.timestamp || Date.now(),
  };
};

/** Convert a stored file diff — re-parses hunks from raw text if the hunk array is empty. */
export const convertFileDiff = (diff: any): FileDiff => {
  let hunks = diff.hunks || [];

  if ((!hunks || hunks.length === 0) && diff.raw) {
    console.log('[Cowork] Re-parsing hunks from raw for:', diff.path);
    hunks = parseDiffToHunks(diff.raw);
  }

  return {
    id: diff.id,
    path: diff.path,
    operation: diff.operation || 'modified',
    summary: diff.summary || { added: 0, removed: 0 },
    hunks: hunks,
    raw: diff.raw,
    timestamp: diff.timestamp || Date.now(),
  };
};

/** Build InlineBlock[] from stored message parts for chronological chat rendering. */
export const buildInlineBlocksFromParts = (
  messageId: string,
  parts: StoredMessagePart[]
): InlineBlock[] => {
  const sorted = [...parts].sort((a, b) => a.id.localeCompare(b.id));
  const blocks: InlineBlock[] = [];
  let lastType: string | null = null;
  let hasSeenTextBlock = false;

  for (const part of sorted) {
    if (part.type === 'reasoning' && part.text) {
      const steps = buildThinkingStepsFromReasoning(messageId, part.text);
      if (lastType === 'reasoning') {
        // Merge into existing reasoning block
        const lastBlock = blocks[blocks.length - 1];
        if (lastBlock && lastBlock.type === 'reasoning') {
          blocks[blocks.length - 1] = {
            ...lastBlock,
            steps: [...lastBlock.steps, ...steps],
          };
        }
      } else {
        blocks.push({ type: 'reasoning', steps });
      }
      lastType = 'reasoning';
    } else if (part.type === 'tool') {
      // Extract detail from part data
      const pd = (part as any).parsedData || part.input || {};
      let detail: string | undefined;
      if (pd.command) detail = pd.command;
      else if (pd.filePath) {
        const m = pd.filePath.match(/[/\\]sandboxes[/\\][a-f0-9-]+[/\\](.+)$/i);
        detail = m ? m[1].replace(/\\/g, '/') : pd.filePath.split(/[/\\]/).pop();
      } else if (part.title) {
        const m = part.title.match(/[/\\]sandboxes[/\\][a-f0-9-]+[/\\](.+)$/i);
        detail = m ? m[1].replace(/\\/g, '/') : part.title;
      }
      // Extract input for inline expand view
      let toolInput: Record<string, any> | undefined;
      const inputSource = (part as any).parsedData?.input || (part as any).input;
      if (inputSource && typeof inputSource === 'object' && Object.keys(inputSource).length > 0) {
        toolInput = inputSource;
      } else if (Object.keys(pd).length > 0) {
        toolInput = pd;
      }

      const toolItem = {
        name: part.tool || 'unknown',
        status: part.status || 'completed',
        id: part.id,
        detail,
        input: toolInput,
      };
      if (lastType === 'tool') {
        // Add to existing tools block
        const lastBlock = blocks[blocks.length - 1];
        if (lastBlock && lastBlock.type === 'tools') {
          blocks[blocks.length - 1] = {
            ...lastBlock,
            items: [...lastBlock.items, toolItem],
          };
        }
      } else {
        blocks.push({ type: 'tools', items: [toolItem] });
      }
      lastType = 'tool';
    } else if (part.type === 'text' && part.text) {
      if (lastType === 'text') {
        // Append to existing text block
        const lastBlock = blocks[blocks.length - 1];
        if (lastBlock && lastBlock.type === 'text') {
          blocks[blocks.length - 1] = {
            ...lastBlock,
            content: lastBlock.content + '\n\n' + part.text,
          };
        }
      } else {
        // New text block — prepend separator if there was a previous text block
        const prefix = hasSeenTextBlock ? '---\n\n' : '';
        blocks.push({ type: 'text', content: prefix + part.text });
      }
      hasSeenTextBlock = true;
      lastType = 'text';
    }
    // Skip other part types (file_diff, mcp_app tools, etc.)
  }

  return blocks;
};
