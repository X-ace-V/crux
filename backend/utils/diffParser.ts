// utils/diffParser.ts

export type DiffLineType = 'added' | 'removed' | 'context';
export type Operation = 'created' | 'modified' | 'deleted';

export interface DiffLine {
  type: DiffLineType;
  content: string;
}

export interface DiffHunk {
  oldStart: number;
  newStart: number;
  lines: DiffLine[];
}

export interface DiffSummary {
  added: number;
  removed: number;
}

export interface ParsedDiff {
  path: string;
  operation: Operation;
  summary: DiffSummary;
  hunks: DiffHunk[];
}

export interface FormattedFileContent {
  operation: Operation;
  summary: DiffSummary;
  hunks: DiffHunk[];
}

export const parseDiff = (diffString: string | null | undefined, filePath: string): ParsedDiff | null => {
  if (!diffString) {
    return null;
  }

  const lines = diffString.split('\n');
  const hunks: DiffHunk[] = [];
  let currentHunk: DiffHunk | null = null;
  let addedCount = 0;
  let removedCount = 0;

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
      addedCount++;
    } else if (line.startsWith('-') && !line.startsWith('---')) {
      currentHunk.lines.push({ type: 'removed', content: line.slice(1) });
      removedCount++;
    } else if (line.startsWith(' ')) {
      currentHunk.lines.push({ type: 'context', content: line.slice(1) });
    }
  }

  if (currentHunk) {
    hunks.push(currentHunk);
  }

  let operation: Operation = 'modified';
  if (removedCount === 0 && addedCount > 0) {
    operation = 'created';
  } else if (addedCount === 0 && removedCount > 0) {
    operation = 'deleted';
  }

  return {
    path: filePath,
    operation,
    summary: { added: addedCount, removed: removedCount },
    hunks,
  };
};

export const formatFileContent = (content: string | null | undefined, operation: Operation): FormattedFileContent | null => {
  if (!content) return null;

  const lines = content.split('\n');
  const type: DiffLineType = operation === 'deleted' ? 'removed' : 'added';

  return {
    operation,
    summary: {
      added: operation === 'deleted' ? 0 : lines.length,
      removed: operation === 'deleted' ? lines.length : 0,
    },
    hunks: [
      {
        oldStart: 1,
        newStart: 1,
        lines: lines.map((line) => ({ type, content: line })),
      },
    ],
  };
};