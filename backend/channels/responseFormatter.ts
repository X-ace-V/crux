// channels/responseFormatter.ts
// Converts rich AI responses (with tool calls, file diffs) into text-only messages
// suitable for WhatsApp/Telegram delivery.

import type { MessagePart, ToolCallPart, FileDiffPart } from '../state.js';

/**
 * Format an AI response for text-only delivery.
 * Extracts tool summaries and file diff summaries, then appends the AI's text.
 */
export const formatAIResponse = (
  finalText: string,
  parts: MessagePart[],
): string => {
  const sections: string[] = [];

  // Collect tool summaries
  const toolParts = parts.filter((p): p is ToolCallPart => p.type === 'tool');
  if (toolParts.length > 0) {
    const toolLines = toolParts.map((t) => {
      const status = t.status === 'completed' ? 'done' : t.status;
      const inputSummary = summarizeToolInput(t);
      return `[${status}] ${t.tool}${inputSummary ? ` -- ${inputSummary}` : ''}`;
    });
    sections.push(toolLines.join('\n'));
  }

  // Collect file diff summaries
  const diffParts = parts.filter((p): p is FileDiffPart => p.type === 'file_diff');
  if (diffParts.length > 0) {
    const diffLines = diffParts.map((d) => {
      const sign = d.operation === 'deleted' ? '-' : d.operation === 'created' ? '+' : '~';
      const stats = `(+${d.summary.added}/-${d.summary.removed})`;
      return `${sign} ${d.path} ${stats}`;
    });
    sections.push(diffLines.join('\n'));
  }

  // Append the main AI text
  if (finalText.trim()) {
    sections.push(finalText.trim());
  }

  return sections.join('\n\n') || '(No response)';
};

/**
 * Create a short summary of tool input for display
 */
const summarizeToolInput = (tool: ToolCallPart): string => {
  const input = tool.input;
  if (!input || Object.keys(input).length === 0) return '';

  // For bash/shell tools, show the command
  if (input.command) {
    const cmd = String(input.command);
    return cmd.length > 60 ? cmd.substring(0, 57) + '...' : cmd;
  }

  // For file read/write tools, show the path
  if (input.path || input.file_path) {
    return String(input.path || input.file_path);
  }

  // For search tools, show the query
  if (input.query || input.pattern) {
    return String(input.query || input.pattern);
  }

  return '';
};

/**
 * Split a long message into chunks that fit within platform limits.
 * Splits at paragraph boundaries (double newline), falls back to single newline,
 * then hard-cuts if necessary.
 */
export const splitMessage = (text: string, maxLength: number = 4000): string[] => {
  if (text.length <= maxLength) return [text];

  const chunks: string[] = [];
  let remaining = text;

  while (remaining.length > 0) {
    if (remaining.length <= maxLength) {
      chunks.push(remaining);
      break;
    }

    // Try to split at paragraph boundary (double newline)
    let splitIdx = remaining.lastIndexOf('\n\n', maxLength);

    // Fallback: single newline
    if (splitIdx <= 0 || splitIdx < maxLength * 0.3) {
      splitIdx = remaining.lastIndexOf('\n', maxLength);
    }

    // Fallback: hard cut at space
    if (splitIdx <= 0 || splitIdx < maxLength * 0.3) {
      splitIdx = remaining.lastIndexOf(' ', maxLength);
    }

    // Last resort: hard cut
    if (splitIdx <= 0) {
      splitIdx = maxLength;
    }

    chunks.push(remaining.substring(0, splitIdx).trimEnd());
    remaining = remaining.substring(splitIdx).trimStart();
  }

  return chunks;
};
