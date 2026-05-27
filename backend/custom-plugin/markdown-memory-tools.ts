// custom-plugin/markdown-memory-tools.ts
// Markdown memory: small, explicit, always-visible files.

import fs from 'fs';
import { z } from 'zod';
import {
  MARKDOWN_MEMORY_SPECS,
  MEMORY_ENTRY_SEPARATOR,
  ensureMarkdownMemoryFiles,
  getMarkdownMemoryPath,
  type MarkdownMemoryScope,
} from '../services/memory/markdownMemory.js';

const scopes = ['user', 'memory'] as const;
const actions = ['add', 'replace', 'remove', 'remove_matching', 'rewrite', 'list'] as const;
const matchModes = ['contains', 'starts_with', 'exact'] as const;

const atomicWrite = (filePath: string, content: string): void => {
  const tmpPath = `${filePath}.tmp-${process.pid}-${Date.now()}`;
  fs.writeFileSync(tmpPath, content, 'utf-8');
  fs.renameSync(tmpPath, filePath);
};

const normalizeEntry = (text: string): string => {
  return text
    .replace(/\0/g, '')
    .replace(/\r\n/g, '\n')
    .trim();
};

const readRaw = (username: string, scope: MarkdownMemoryScope): string => {
  ensureMarkdownMemoryFiles(username);
  return fs.readFileSync(getMarkdownMemoryPath(username, scope), 'utf-8').trim();
};

const splitEntries = (content: string): string[] => {
  return content
    .split(MEMORY_ENTRY_SEPARATOR)
    .map((entry) => entry.trim())
    .filter(Boolean);
};

const joinEntries = (entries: string[]): string => {
  return entries.length === 0
    ? ''
    : entries.join(`\n\n${MEMORY_ENTRY_SEPARATOR}\n\n`);
};

const findUniqueEntryIndex = (entries: string[], oldText: string): number | string => {
  const needle = oldText.trim();
  if (!needle) return 'old_text is required for replace/remove.';

  const matches = entries
    .map((entry, index) => ({ entry, index }))
    .filter(({ entry }) => entry.includes(needle));

  if (matches.length === 0) return `No entry contains old_text: "${needle}".`;
  if (matches.length > 1) return `old_text is ambiguous; ${matches.length} entries contain it. Use a longer unique substring.`;
  return matches[0].index;
};

const entryMatches = (
  entry: string,
  needle: string,
  mode: typeof matchModes[number],
): boolean => {
  const normalizedEntry = entry.trim();
  const normalizedNeedle = needle.trim();
  if (!normalizedNeedle) return false;
  if (mode === 'exact') return normalizedEntry === normalizedNeedle;
  if (mode === 'starts_with') return normalizedEntry.startsWith(normalizedNeedle);
  return normalizedEntry.includes(normalizedNeedle);
};

const assertWithinLimit = (scope: MarkdownMemoryScope, nextContent: string): string | null => {
  const spec = MARKDOWN_MEMORY_SPECS[scope];
  if (nextContent.length <= spec.limit) return null;
  return `${spec.filename} would exceed its ${spec.limit}-character limit (${nextContent.length}/${spec.limit}). Consolidate or remove old entries first.`;
};

export const markdownMemoryTools = {
  memory: {
    description: `Persist small, high-value memories in Markdown files. Use this when the user explicitly says to remember/forget something, when they state a durable preference, or when a stable user/profile/workflow fact should be available in future sessions. Use scope "user" for user identity/preferences and scope "memory" for durable agent/project notes. SOUL.md is user-authored configuration and is not managed by this tool. Entries are separated by § and files have hard character limits. Use remove_matching for bulk cleanup and rewrite for complete compaction; do not loop over many single remove calls.`,
    args: {
      action: z.enum(actions).describe('add, replace, remove, remove_matching, rewrite, or list.'),
      scope: z.enum(scopes).describe('user = USER.md, memory = MEMORY.md.'),
      text: z.string().optional().describe('Entry text for add, replacement text for replace, or full compact file content for rewrite. For rewrite, separate entries with §.'),
      old_text: z.string().optional().describe('Unique substring for replace/remove, or match text for remove_matching.'),
      match_mode: z.enum(matchModes).optional().describe('For remove_matching: contains, starts_with, or exact. Default contains.'),
    },
    async execute(args: {
      action: 'add' | 'replace' | 'remove' | 'remove_matching' | 'rewrite' | 'list';
      scope: MarkdownMemoryScope;
      text?: string;
      old_text?: string;
      match_mode?: typeof matchModes[number];
    }) {
      const username = process.env.CRUX_USERNAME;
      if (!username) return 'Markdown memory unavailable: CRUX_USERNAME is not set.';

      const spec = MARKDOWN_MEMORY_SPECS[args.scope];
      const filePath = getMarkdownMemoryPath(username, args.scope);
      const raw = readRaw(username, args.scope);
      const entries = splitEntries(raw);

      if (args.action === 'list') {
        if (entries.length === 0) return `${spec.filename} is empty.`;
        return [
          `${spec.filename}: ${raw.length}/${spec.limit} chars, ${entries.length} entr${entries.length === 1 ? 'y' : 'ies'}.`,
          '',
          entries.map((entry, index) => `${index + 1}. ${entry}`).join('\n\n'),
        ].join('\n');
      }

      if (args.action === 'add') {
        const entry = normalizeEntry(args.text ?? '');
        if (!entry) return 'text is required for add.';
        if (entries.some((existing) => existing === entry)) return `Memory already exists in ${spec.filename}.`;

        const next = joinEntries([...entries, entry]);
        const limitError = assertWithinLimit(args.scope, next);
        if (limitError) return limitError;

        atomicWrite(filePath, next);
        return `Added memory to ${spec.filename} (${next.length}/${spec.limit} chars).`;
      }

      if (args.action === 'rewrite') {
        const replacementContent = normalizeEntry(args.text ?? '');
        const nextEntries = splitEntries(replacementContent);
        const next = joinEntries(nextEntries);
        const limitError = assertWithinLimit(args.scope, next);
        if (limitError) return limitError;

        atomicWrite(filePath, next);
        return `Rewrote ${spec.filename} (${nextEntries.length} entr${nextEntries.length === 1 ? 'y' : 'ies'}, ${next.length}/${spec.limit} chars).`;
      }

      if (args.action === 'remove_matching') {
        const needle = normalizeEntry(args.old_text ?? '');
        if (!needle) return 'old_text is required for remove_matching.';
        const mode = args.match_mode ?? 'contains';
        const nextEntries = entries.filter((entry) => !entryMatches(entry, needle, mode));
        const removed = entries.length - nextEntries.length;
        if (removed === 0) return `No entries matched ${mode} "${needle}" in ${spec.filename}.`;

        const next = joinEntries(nextEntries);
        atomicWrite(filePath, next);
        return `Removed ${removed} matching entr${removed === 1 ? 'y' : 'ies'} from ${spec.filename} (${next.length}/${spec.limit} chars).`;
      }

      const match = findUniqueEntryIndex(entries, args.old_text ?? '');
      if (typeof match === 'string') return match;

      if (args.action === 'remove') {
        const nextEntries = entries.filter((_, index) => index !== match);
        const next = joinEntries(nextEntries);
        atomicWrite(filePath, next);
        return `Removed memory from ${spec.filename} (${next.length}/${spec.limit} chars).`;
      }

      const replacement = normalizeEntry(args.text ?? '');
      if (!replacement) return 'text is required for replace.';

      const nextEntries = entries.map((entry, index) => index === match ? replacement : entry);
      const next = joinEntries(nextEntries);
      const limitError = assertWithinLimit(args.scope, next);
      if (limitError) return limitError;

      atomicWrite(filePath, next);
      return `Replaced memory in ${spec.filename} (${next.length}/${spec.limit} chars).`;
    },
  },
};
