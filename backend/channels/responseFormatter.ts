// channels/responseFormatter.ts
// Converts rich AI responses (with tool calls, file diffs) into text-only messages
// suitable for WhatsApp/Telegram delivery.

import type { MessagePart } from '../state.js';

const DEFAULT_MAX_MESSAGE_LENGTH = 4000;
const MIN_SPLIT_RATIO = 0.3;

// Tool call summaries and file diffs are stripped — only natural language text goes to WhatsApp/Telegram
export const formatAIResponse = (
  finalText: string,
  _parts: MessagePart[],
): string => {
  return finalText.trim() || '(No response)';
};

// Splits at paragraph boundaries → single newline → space → hard cut
export const splitMessage = (text: string, maxLength: number = DEFAULT_MAX_MESSAGE_LENGTH): string[] => {
  if (text.length <= maxLength) return [text];

  const chunks: string[] = [];
  let remaining = text;
  const minSplitPosition = maxLength * MIN_SPLIT_RATIO;

  while (remaining.length > 0) {
    if (remaining.length <= maxLength) {
      chunks.push(remaining);
      break;
    }

    let splitIdx = remaining.lastIndexOf('\n\n', maxLength);

    if (splitIdx <= 0 || splitIdx < minSplitPosition) {
      splitIdx = remaining.lastIndexOf('\n', maxLength);
    }

    if (splitIdx <= 0 || splitIdx < minSplitPosition) {
      splitIdx = remaining.lastIndexOf(' ', maxLength);
    }

    if (splitIdx <= 0) {
      splitIdx = maxLength;
    }

    chunks.push(remaining.substring(0, splitIdx).trimEnd());
    remaining = remaining.substring(splitIdx).trimStart();
  }

  return chunks;
};
