// utils/diffParser.ts

export type DiffLineType = 'added' | 'removed' | 'context';

export interface ParsedDiffLine {
  type: DiffLineType;
  content: string;
  lineNo: number;
  noNewline?: boolean;
}

export interface ParsedHunk {
  oldStart: number;
  oldCount: number;
  newStart: number;
  newCount: number;
  header: string; // e.g., "@@ -1,5 +1,7 @@"
  lines: ParsedDiffLine[];
}

export interface ParsedDiff {
  hunks: ParsedHunk[];
  totalLines: number;
  isTooLarge: boolean;
}

const LINES_LIMIT = 200;

/**
 * Parse a raw unified diff string into structured data
 * Filters out metadata lines (Index, ===, ---, +++)
 * Handles "No newline at end of file" markers
 */
export function parseDiff(rawDiff: string, maxLines: number = LINES_LIMIT): ParsedDiff {
  if (!rawDiff || rawDiff.trim() === '') {
    return { hunks: [], totalLines: 0, isTooLarge: false };
  }

  const lines = rawDiff.split('\n');
  const hunks: ParsedHunk[] = [];
  let currentHunk: ParsedHunk | null = null;
  let totalLines = 0;
  let currentLineNo = 0;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];

    // Skip metadata lines
    if (
      line.startsWith('Index:') ||
      line.startsWith('===') ||
      line.startsWith('---') ||
      line.startsWith('+++') ||
      line.startsWith('diff --git')
    ) {
      continue;
    }

    // Handle "No newline at end of file" - attach to previous line
    if (line.startsWith('\\ No newline') || line === '\\ No newline at end of file') {
      if (currentHunk && currentHunk.lines.length > 0) {
        currentHunk.lines[currentHunk.lines.length - 1].noNewline = true;
      }
      continue;
    }

    // Parse hunk header: @@ -oldStart,oldCount +newStart,newCount @@
    const hunkMatch = line.match(/^@@ -(\d+),?(\d*) \+(\d+),?(\d*) @@/);
    if (hunkMatch) {
      currentHunk = {
        oldStart: parseInt(hunkMatch[1], 10),
        oldCount: parseInt(hunkMatch[2] || '1', 10),
        newStart: parseInt(hunkMatch[3], 10),
        newCount: parseInt(hunkMatch[4] || '1', 10),
        header: line,
        lines: [],
      };
      hunks.push(currentHunk);
      currentLineNo = parseInt(hunkMatch[3], 10); // Start from new file line number
      continue;
    }

    // If no hunk started yet, skip
    if (!currentHunk) {
      continue;
    }

    // Parse content lines
    const firstChar = line[0];
    let type: DiffLineType;
    let content = line.substring(1); // Remove the prefix character

    if (firstChar === '+') {
      type = 'added';
      totalLines++;
    } else if (firstChar === '-') {
      type = 'removed';
      totalLines++;
    } else {
      // Context line (starts with space or no prefix)
      type = 'context';
      content = firstChar === ' ' ? content : line; // Handle lines without prefix
      totalLines++;
    }

    // Stop adding lines if we've hit the limit (but continue counting totalLines)
    if (totalLines <= maxLines) {
      currentHunk.lines.push({
        type,
        content: content || ' ', // Preserve empty lines
        lineNo: currentLineNo,
      });
    }

    // Increment line number for added and context lines (they exist in new file)
    if (type === 'added' || type === 'context') {
      currentLineNo++;
    }
  }

  return {
    hunks,
    totalLines,
    isTooLarge: totalLines > maxLines,
  };
}

/**
 * Get only the changed lines (additions and deletions) for truncated view
 * Optionally include minimal context
 */
export function getChangedLinesOnly(
  parsedDiff: ParsedDiff,
  maxLines: number = 10,
  contextLines: number = 1
): ParsedHunk[] {
  const result: ParsedHunk[] = [];
  let linesCollected = 0;

  for (const hunk of parsedDiff.hunks) {
    if (linesCollected >= maxLines) break;

    const filteredLines: ParsedDiffLine[] = [];
    const lines = hunk.lines;

    for (let i = 0; i < lines.length && linesCollected < maxLines; i++) {
      const line = lines[i];

      if (line.type === 'added' || line.type === 'removed') {
        // Include context lines before this change
        const contextStart = Math.max(0, i - contextLines);
        for (let j = contextStart; j < i; j++) {
          if (lines[j].type === 'context' && !filteredLines.includes(lines[j])) {
            filteredLines.push(lines[j]);
            linesCollected++;
          }
        }

        filteredLines.push(line);
        linesCollected++;

        // Include context lines after this change
        for (let j = i + 1; j <= Math.min(lines.length - 1, i + contextLines); j++) {
          if (lines[j].type === 'context' && linesCollected < maxLines) {
            filteredLines.push(lines[j]);
            linesCollected++;
          }
        }
      }
    }

    if (filteredLines.length > 0) {
      result.push({
        ...hunk,
        lines: filteredLines,
      });
    }
  }

  return result;
}

/**
 * Generate diff for a newly created file (all additions)
 */
export function createAdditionDiff(content: string): ParsedDiff {
  const lines = content.split('\n');
  const parsedLines: ParsedDiffLine[] = lines.map((line, index) => ({
    type: 'added' as DiffLineType,
    content: line,
    lineNo: index + 1,
  }));

  return {
    hunks: [
      {
        oldStart: 0,
        oldCount: 0,
        newStart: 1,
        newCount: lines.length,
        header: `@@ -0,0 +1,${lines.length} @@`,
        lines: parsedLines,
      },
    ],
    totalLines: lines.length,
    isTooLarge: lines.length > LINES_LIMIT,
  };
}

/**
 * Generate diff for a deleted file (all deletions)
 */
export function createDeletionDiff(content: string): ParsedDiff {
  const lines = content.split('\n');
  const parsedLines: ParsedDiffLine[] = lines.map((line, index) => ({
    type: 'removed' as DiffLineType,
    content: line,
    lineNo: index + 1,
  }));

  return {
    hunks: [
      {
        oldStart: 1,
        oldCount: lines.length,
        newStart: 0,
        newCount: 0,
        header: `@@ -1,${lines.length} +0,0 @@`,
        lines: parsedLines,
      },
    ],
    totalLines: lines.length,
    isTooLarge: lines.length > LINES_LIMIT,
  };
}