// context/coworkUtils.ts

import type { ToolEvent, FileDiff, ToolStatus, DisplayType, DiffHunk } from '../../types/cowork';

//  Parse raw diff string into hunks (for DB retrieval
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

// Build thinking steps from reasoning text (one step per header)
import type { ThinkingStep } from '../../types/chat';

export const buildThinkingStepsFromReasoning = (messageId: string, text: string): ThinkingStep[] => {
  if (!text || text.trim() === '') return [];

  const headerRegex = /^\*\*(.+?)\*\*$/gm;
  let match;
  const headers: { title: string; index: number }[] = [];

  while ((match = headerRegex.exec(text)) !== null) {
    headers.push({ title: match[1].trim(), index: match.index });
  }

  // No headers found - create single step with raw text
  if (headers.length === 0) {
    return [{
      id: `loaded-reasoning-${messageId}-0`,
      title: 'Thinking',
      subEvents: [{ type: 'log', text: text.trim() }],
      isCoworkMode: true,
    }];
  }

  // Create one ThinkingStep per header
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

// Convert stored tool call to ToolEvent
export const convertToolCallToEvent = (tc: any, messageId: string): ToolEvent => {
  // Use parsedData for the `data` field if available
  // parsedData contains the properly formatted display data
  let toolData: Record<string, any> = {};

  if (tc.parsedData && Object.keys(tc.parsedData).length > 0) {
    // Use parsedData (already parsed by toolParser.ts)
    toolData = tc.parsedData;
  } else {
    // Fallback: combine input and output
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

//  Convert stored file diff with hunk re-parsing
export const convertFileDiff = (diff: any): FileDiff => {

  // Re-parse hunks from raw if hunks are empty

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
