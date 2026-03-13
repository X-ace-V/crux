// channels/responseFormatter.ts
// Converts rich AI responses (with tool calls, file diffs) into text-only messages
// suitable for WhatsApp/Telegram delivery.

import type { MessagePart } from '../state.js';

/**
 * Format an AI response for text-only delivery.
 * Only sends the AI's natural language text — tool call summaries and
 * file diff details are stripped to keep WhatsApp/Telegram messages clean.
 */
export const formatAIResponse = (
  finalText: string,
  _parts: MessagePart[],
): string => {
  return finalText.trim() || '(No response)';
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
