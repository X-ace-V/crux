// Shared "Open in Office" pill collector used by both desktop MessageBubble
// and OverlayMessageBubble. Walks a message's tool inline blocks plus prose,
// and returns the unique Office files this turn produced — gated on a
// creation signal so prose mentions and read-only tools don't surface phantom
// pills.

import type { Message } from '../../types/chat';
import { detectOfficeVariant, type OfficeVariant } from '../common/OpenInOfficePill';

export interface OfficeFileRef {
  path: string;
  isAbsolute: boolean;
  variant: OfficeVariant;
}

// ── Path extraction regexes ──

/**
 * Bare-filename branch is restricted to `[\w.-]` so prose separators (em-dash,
 * en-dash, bullets, parens) cannot leak into the captured basename — without
 * that, `folder—report.xlsx` matched as one unit and produced a phantom
 * `folder—report.xlsx` dedup key alongside the clean `report.xlsx`.
 *
 * The trailing `(?![\w.])` forces the Office extension to be terminal so
 * `hello.docx.json` doesn't produce a false `.docx` match.
 */
const OFFICE_EXT_RE = /([A-Za-z]:[\\/][^\s'"<>|*?]+?|\/[^\s'"<>|*?]+?|[\w.-]+?)\.(docx|xlsx|pptx|doc|xls|ppt)(?![\w.])/gi;

/**
 * Capture full Office paths enclosed in matching quotes, including paths with
 * spaces. The main regex's character class excludes whitespace, so a quoted
 * path like `"/Users/x/My Report.xlsx"` would otherwise truncate to
 * `Report.xlsx` — a relative name that 404s on click.
 */
const QUOTED_OFFICE_PATH_RE = /(['"`])([^'"`\n]{1,500}?\.(?:docx|xlsx|pptx|doc|xls|ppt))\1/gi;

const MAX_SCAN_LEN = 50000;

// ── Creation-signal heuristics ──

const PATH_INPUT_KEYS = ['filePath', 'path', 'output_path', 'outputPath', 'savePath', 'save_path', 'destination', 'dest', 'target', 'file', 'filename', 'fileName'] as const;

const WRITE_TOOL_NAMES = new Set([
  'write', 'edit', 'multiedit', 'create', 'create_file', 'createfile',
  'apply_patch', 'applypatch', 'str_replace', 'replace',
]);

/**
 * Positive list of bash verbs that definitely write. A blocklist of read-only
 * verbs would mis-classify `python3 -c "openpyxl.load_workbook(...)"` (a read)
 * as a write — skill-driven *builds* are caught via `BUILDER_SCRIPT_RE`, not
 * via the `python` verb itself.
 */
const WRITE_BASH_VERBS = new Set([
  'cp', 'mv', 'tee', 'tar', 'zip', 'unzip', 'mkdir', 'touch',
  'rsync', 'install', 'dd', 'ln', 'cpio',
]);

/** Aligned with `backend/skills/{xlsx,pptx,docx}/scripts/*` builder names. */
const BUILDER_SCRIPT_RE = /\b(?:xlsx_builder|pptx_builder|docx_builder|assemble-pptx|native-pptx|html-to-pptx|html-to-docx)\b/i;

/** `> path` or `>> path` — coarse but enough to flag write-bash. */
const OUTPUT_REDIRECT_RE = /(?:^|\s|;|&&|\|\|)>>?\s*[^\s<&|;]+/;

const segmentsOfCommand = (command: string): string[] =>
  command.split(/&&|\|\||;|\|/).map((s) => s.trim()).filter(Boolean);

const isWriteBashCommand = (command: unknown): boolean => {
  if (typeof command !== 'string') return false;
  const trimmed = command.trim();
  if (!trimmed) return false;
  if (BUILDER_SCRIPT_RE.test(trimmed)) return true;
  if (OUTPUT_REDIRECT_RE.test(trimmed)) return true;
  for (const segment of segmentsOfCommand(trimmed)) {
    const firstToken = segment.split(/\s+/, 1)[0] || '';
    const verb = firstToken.split(/[\\/]/).pop() || '';
    if (WRITE_BASH_VERBS.has(verb.toLowerCase())) return true;
  }
  return false;
};

const isCreationToolItem = (item: { name: string; input?: Record<string, unknown> }): boolean => {
  const name = (item.name || '').toLowerCase();
  if (WRITE_TOOL_NAMES.has(name)) return true;
  if (name === 'bash') return isWriteBashCommand(item.input?.command);
  return false;
};

const isAbsolutePath = (p: string): boolean =>
  /^[A-Za-z]:[\\/]/.test(p) || p.startsWith('/') || p.startsWith('\\\\');

const stripQuotes = (p: string): string => p.replace(/^['"`]|['"`]$/g, '').trim();

const scanForOfficePaths = (value: unknown, sink: string[]) => {
  if (typeof value !== 'string' || !value) return;
  if (value.length > MAX_SCAN_LEN) return;
  for (const m of value.matchAll(QUOTED_OFFICE_PATH_RE)) {
    sink.push(m[2]);
  }
  for (const m of value.matchAll(OFFICE_EXT_RE)) {
    sink.push(stripQuotes(m[0]));
  }
};

/**
 * Walk a message's tool inline blocks plus prose; return unique Office files
 * this turn produced. Absolute paths pass through as-is; relative paths are
 * resolved to absolute at click time via `fetchFileNativePath`.
 *
 * Rendering is gated on a creation signal — without a Write/Edit tool or a
 * write-bash command, prose mentions like "I can build .xlsx files" or `ls`
 * listings of pre-existing files would otherwise surface phantom pills.
 */
export const collectOfficeFiles = (message: Message): OfficeFileRef[] => {
  const seenByBase = new Map<string, OfficeFileRef>();
  const raw: string[] = [];
  let hasCreationSignal = false;

  if (message.inlineBlocks) {
    for (const block of message.inlineBlocks) {
      if (block.type === 'tools') {
        for (const item of block.items) {
          if (!isCreationToolItem(item)) continue;
          hasCreationSignal = true;

          if (item.input) {
            for (const key of PATH_INPUT_KEYS) {
              scanForOfficePaths(item.input[key], raw);
            }
            if ((item.name || '').toLowerCase() === 'bash') {
              scanForOfficePaths(item.input.command, raw);
            }
          }
          scanForOfficePaths(item.detail, raw);
        }
      }
    }
  }

  if (hasCreationSignal) {
    if (message.inlineBlocks) {
      for (const block of message.inlineBlocks) {
        if (block.type === 'text') scanForOfficePaths(block.content, raw);
      }
    }
    scanForOfficePaths(message.content, raw);
  }

  for (const candidate of raw) {
    const variant = detectOfficeVariant(candidate);
    if (!variant) continue;
    const base = candidate.split(/[\\/]/).pop()!.toLowerCase();
    const absolute = isAbsolutePath(candidate);
    const existing = seenByBase.get(base);
    if (!existing || (absolute && !existing.isAbsolute)) {
      seenByBase.set(base, { path: candidate, isAbsolute: absolute, variant });
    }
  }

  // Drop space-truncations of an entry already present (e.g. `Report.xlsx`
  // alongside the quote-extracted `My Report.xlsx`) so we don't render a
  // pill that would 404 on click.
  for (const [key, ref] of [...seenByBase.entries()]) {
    for (const other of seenByBase.values()) {
      if (other === ref) continue;
      const otherBase = other.path.split(/[\\/]/).pop()!.toLowerCase();
      if (otherBase !== key && otherBase.endsWith(' ' + key)) {
        seenByBase.delete(key);
        break;
      }
    }
  }

  return Array.from(seenByBase.values());
};
