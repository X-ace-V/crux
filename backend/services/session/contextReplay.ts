// services/session/contextReplay.ts
import type { Message, StoredToolCallPart, StoredFileDiffPart } from '../storage/database.js';

const TOOL_INPUT_KEYS: Record<string, string[]> = {
  bash: ['command'],
  write: ['filePath', 'file_path'],
  read: ['filePath', 'file_path'],
  edit: ['filePath', 'file_path'],
  render_visualization: ['marker'],
  search: ['query'],
  glob: ['pattern'],
  grep: ['pattern', 'path'],
};

function summarizeToolInput(tool: string, input: Record<string, any>): string {
  const keys = TOOL_INPUT_KEYS[tool];
  if (!keys) {
    const firstKey = Object.keys(input)[0];
    return firstKey ? `${firstKey}: ${String(input[firstKey]).slice(0, 120)}` : '';
  }

  const parts: string[] = [];
  for (const key of keys) {
    if (input[key] !== undefined) {
      parts.push(`${key}: ${String(input[key]).slice(0, 120)}`);
    }
  }
  return parts.join(', ');
}

function formatToolCall(part: StoredToolCallPart): string {
  const inputSummary = summarizeToolInput(part.tool, part.input);
  const statusTag = part.status === 'error' ? ' [FAILED]' : '';
  return `  [Tool: ${part.tool}]${statusTag} ${inputSummary}`;
}

function formatFileDiff(part: StoredFileDiffPart): string {
  return `  [File ${part.operation}: ${part.path}] +${part.summary.added} -${part.summary.removed}`;
}

function isEmptyAssistant(msg: Message): boolean {
  const hasText = !!msg.finalText?.trim();
  const hasParts = !!msg.parts && msg.parts.length > 0;
  return msg.role === 'assistant' && !hasText && !hasParts;
}

export function buildConversationReplay(messages: Message[]): string {
  if (messages.length === 0) return '';

  const lines: string[] = [
    '## PREVIOUS CONVERSATION IN THIS SESSION',
    'You are resuming a conversation. Below is the full history of what happened:',
    '',
  ];

  for (const msg of messages) {
    if (isEmptyAssistant(msg)) continue;

    if (msg.role === 'user') {
      lines.push(`[USER]: ${msg.content || ''}`);
    } else {
      lines.push(`[ASSISTANT]: ${msg.finalText || ''}`);

      if (msg.parts) {
        for (const part of msg.parts) {
          if (part.type === 'tool') {
            lines.push(formatToolCall(part as StoredToolCallPart));
          } else if (part.type === 'file_diff') {
            lines.push(formatFileDiff(part as StoredFileDiffPart));
          }
        }
      }
    }

    lines.push('');
  }

  lines.push('---');
  lines.push('Continue naturally from where the conversation left off. Your workspace files from the previous session are still available.');

  return lines.join('\n');
}
