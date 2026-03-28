import type { ThinkingStep } from '../types/chat';

/**
 * Parse reasoning text into ThinkingStep[].
 * Extracts **Header** markdown patterns as step titles,
 * with content between headers as subEvents.
 */
export function buildThinkingSteps(messageId: string, text: string): ThinkingStep[] {
  if (!text) return [];

  const headerRegex = /^\*\*(.+?)\*\*$/gm;
  const headers: { title: string; index: number }[] = [];
  let match: RegExpExecArray | null;

  while ((match = headerRegex.exec(text)) !== null) {
    headers.push({ title: match[1], index: match.index });
  }

  // No headers found — treat entire text as single "Thinking" step
  if (headers.length === 0) {
    const trimmed = text.trim();
    if (!trimmed) return [];
    return [{
      id: `thinking-${messageId}-0`,
      title: 'Thinking',
      subEvents: [{ type: 'status', text: trimmed }],
    }];
  }

  const steps: ThinkingStep[] = [];

  for (let i = 0; i < headers.length; i++) {
    const header = headers[i];
    const nextIndex = i + 1 < headers.length ? headers[i + 1].index : text.length;

    // Content starts after the **Header** line
    const headerLineEnd = text.indexOf('\n', header.index);
    const contentStart = headerLineEnd >= 0 ? headerLineEnd + 1 : header.index + header.title.length + 4;
    const content = text.slice(contentStart, nextIndex).trim();

    steps.push({
      id: `thinking-${messageId}-${i}`,
      title: header.title,
      subEvents: content ? [{ type: 'status', text: content }] : [],
    });
  }

  return steps;
}
