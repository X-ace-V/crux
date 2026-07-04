// services/session/contextReplay.ts
import type { Message, StoredToolCallPart, StoredFileDiffPart } from '../../types/storage.js';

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

// Replay caps — a long session must not blow the model's context window / token
// budget. Keep only the most recent messages, and within that a byte budget,
// dropping the OLDEST first so recent turns always survive.
const MAX_REPLAY_MESSAGES = 40;
const MAX_REPLAY_BYTES = 24_000;

// ── Helpers ──

function summarizeToolInput(toolName: string, toolInput: Record<string, unknown>): string {
  const preferredInputKeys = TOOL_INPUT_KEYS[toolName];
  if (!preferredInputKeys) {
    const firstInputKey = Object.keys(toolInput)[0];
    return firstInputKey ? `${firstInputKey}: ${String(toolInput[firstInputKey]).slice(0, 120)}` : '';
  }

  const summarizedParts: string[] = [];
  for (const inputKey of preferredInputKeys) {
    if (toolInput[inputKey] !== undefined) {
      summarizedParts.push(`${inputKey}: ${String(toolInput[inputKey]).slice(0, 120)}`);
    }
  }
  return summarizedParts.join(', ');
}

function formatToolCall(toolCallPart: StoredToolCallPart): string {
  const inputSummary = summarizeToolInput(toolCallPart.tool, toolCallPart.input);
  const statusTag = toolCallPart.status === 'error' ? ' [FAILED]' : '';
  return `  [Tool: ${toolCallPart.tool}]${statusTag} ${inputSummary}`;
}

function formatFileDiff(fileDiffPart: StoredFileDiffPart): string {
  return `  [File ${fileDiffPart.operation}: ${fileDiffPart.path}] +${fileDiffPart.summary.added} -${fileDiffPart.summary.removed}`;
}

function isEmptyAssistantMessage(message: Message): boolean {
  const hasFinalText = !!message.finalText?.trim();
  const hasParts = !!message.parts && message.parts.length > 0;
  return message.role === 'assistant' && !hasFinalText && !hasParts;
}

// Strip duplicate `{ui_card:X}` markers from a previous assistant message
// before replaying it to the model. Keeps the first occurrence of each id
// and drops the rest. Stops the model from "learning" the duplicate-marker
// pattern by seeing it in its own conversation history.
function stripDuplicateUiCardMarkers(text: string | undefined): string {
  if (!text) return '';
  if (!text.includes('{ui_card:')) return text;
  const seen = new Set<string>();
  return text.replace(/\{ui_card:([^}]+)\}/g, (full, id) => {
    if (seen.has(id)) return '';
    seen.add(id);
    return full;
  });
}

// ── Public API ──

export function buildConversationReplay(messages: Message[]): string {
  if (messages.length === 0) return '';

  // Cap to the most recent messages first, then build a text block per message.
  const recentMessages = messages.length > MAX_REPLAY_MESSAGES
    ? messages.slice(-MAX_REPLAY_MESSAGES)
    : messages;

  const messageBlocks: string[] = [];
  for (const message of recentMessages) {
    if (isEmptyAssistantMessage(message)) continue;

    const blockLines: string[] = [];
    if (message.role === 'user') {
      blockLines.push(`[USER]: ${message.content || ''}`);
    } else {
      blockLines.push(`[ASSISTANT]: ${stripDuplicateUiCardMarkers(message.finalText)}`);

      if (message.parts) {
        for (const messagePart of message.parts) {
          if (messagePart.type === 'tool') {
            blockLines.push(formatToolCall(messagePart as StoredToolCallPart));
          } else if (messagePart.type === 'file_diff') {
            blockLines.push(formatFileDiff(messagePart as StoredFileDiffPart));
          }
        }
      }
    }

    messageBlocks.push(blockLines.join('\n'));
  }

  // Enforce the byte budget by dropping the oldest blocks until the rest fit,
  // always keeping at least the single most recent block.
  let usedBytes = 0;
  const keptBlocks: string[] = [];
  for (let i = messageBlocks.length - 1; i >= 0; i--) {
    usedBytes += Buffer.byteLength(messageBlocks[i]);
    if (usedBytes > MAX_REPLAY_BYTES && keptBlocks.length > 0) break;
    keptBlocks.unshift(messageBlocks[i]);
  }

  const truncated = keptBlocks.length < messageBlocks.length || recentMessages.length < messages.length;

  const replayLines: string[] = [
    '## PREVIOUS CONVERSATION IN THIS SESSION',
    truncated
      ? 'You are resuming a conversation. Below is the recent history (older turns omitted):'
      : 'You are resuming a conversation. Below is the full history of what happened:',
    '',
  ];

  for (const block of keptBlocks) {
    replayLines.push(block);
    replayLines.push('');
  }

  replayLines.push('---');
  replayLines.push('Continue naturally from where the conversation left off. Your workspace files from the previous session are still available.');

  return replayLines.join('\n');
}
