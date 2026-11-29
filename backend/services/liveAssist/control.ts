// services/liveAssist/control.ts
// Executes Mac-control commands the conversational model emits in ```control
// fences (open an app, play/pause music, set volume). Local server only — the
// command runs on the machine the user is speaking to.
//
// The model's output is untrusted: nothing executes unless it matches the
// strict allowlist below, and AppleScript escape hatches (shell, System
// Events, keystrokes) are deny-listed on top. The prompt describes the same
// two forms, but THIS file is the enforcement boundary.

import { execFile } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { createLogger } from '../../utils/logger.js';
import { childProcessEnv } from '../../config/env.js';
import { extractJsonArray } from './annotations/types.js';

const log = createLogger('LIVE-CONTROL');

const EXEC_TIMEOUT_MS = 10_000;
const MAX_COMMANDS_PER_BLOCK = 3;

const APP_NAME_PATTERN = /^[A-Za-z0-9 ._'-]{1,60}$/;
// Either "tell application "X" to <one action line>" or a volume set. One
// statement, one line — no blocks, no chaining.
const APPLESCRIPT_ALLOW_PATTERN = /^(tell application "[A-Za-z0-9 ._'-]{1,60}" to [^\n;]{1,200}|set volume [^\n;]{1,60})$/;
// Escape hatches that would turn "app control" into arbitrary execution.
const APPLESCRIPT_DENY_PATTERN = /do shell script|system events|keystroke|key code|terminal|iterm|osascript|administrator|password|delete|empty trash/i;

const APP_URL_PATTERN = /^https?:\/\/[^\s"']{4,500}$/;
// Any plain-text format is fine to write - code files included ("write me a
// C++ solution" is a top voice ask). The danger lives in executable/bundle
// formats, which simply are not in the list.
const FILE_NAME_PATTERN = /^[A-Za-z0-9 ._()-]{1,80}\.(txt|md|markdown|csv|tsv|json|rtf|html|htm|xml|yaml|yml|toml|ini|log|tex|c|h|cpp|hpp|cc|py|js|jsx|ts|tsx|java|swift|kt|go|rs|rb|php|sh|zsh|sql|css|scss)$/i;
const FILE_FOLDERS: Record<string, string> = {
  desktop: 'Desktop',
  documents: 'Documents',
  downloads: 'Downloads',
};
const MAX_FILE_CONTENT_CHARS = 200_000;

export type ControlCommand =
  | { kind: 'open-app'; app: string }
  | { kind: 'applescript'; script: string }
  | { kind: 'open-url'; url: string }
  | { kind: 'write-file'; name: string; folder: string; content: string; overwrite: boolean }
  | { kind: 'shortcut'; name: string };

export interface ControlResult {
  command: ControlCommand;
  ok: boolean;
  detail: string;
}

export interface ParsedControlBlock {
  commands: ControlCommand[];
  /** Human-readable summaries of entries the allowlist refused - surfaced to
   *  the UI so the spoken "Saving your file" can never mask a silent no-op. */
  rejected: string[];
}

/** Parse a ```control block into validated commands; refused entries are reported. */
export const parseControlBlock = (content: string): ParsedControlBlock => {
  const arr = extractJsonArray(content);
  if (!arr) return { commands: [], rejected: [] };
  const out: ControlCommand[] = [];
  const rejected: string[] = [];
  for (const raw of arr as any[]) {
    if (out.length >= MAX_COMMANDS_PER_BLOCK) break;
    if (!raw || typeof raw !== 'object') continue;
    if (raw.kind === 'open-app' && typeof raw.app === 'string') {
      const app = raw.app.trim();
      if (APP_NAME_PATTERN.test(app)) out.push({ kind: 'open-app', app });
      continue;
    }
    if (raw.kind === 'applescript' && typeof raw.script === 'string') {
      const script = raw.script.trim();
      if (APPLESCRIPT_ALLOW_PATTERN.test(script) && !APPLESCRIPT_DENY_PATTERN.test(script)) {
        out.push({ kind: 'applescript', script });
      } else {
        log.warn(`rejected applescript outside allowlist: ${script.slice(0, 120)}`);
        rejected.push(`blocked script: ${script.slice(0, 80)}`);
      }
      continue;
    }
    if (raw.kind === 'open-url' && typeof raw.url === 'string') {
      const url = raw.url.trim();
      if (APP_URL_PATTERN.test(url)) out.push({ kind: 'open-url', url });
      else rejected.push(`blocked url: ${url.slice(0, 80)}`);
      continue;
    }
    if (raw.kind === 'write-file' && typeof raw.name === 'string' && typeof raw.content === 'string') {
      const name = raw.name.trim();
      const folder = typeof raw.folder === 'string' ? raw.folder.trim().toLowerCase() : 'desktop';
      // The name pattern forbids path separators and dotfiles, the folder map
      // pins writes inside three user-visible directories - no traversal.
      if (FILE_NAME_PATTERN.test(name) && FILE_FOLDERS[folder] && raw.content.length <= MAX_FILE_CONTENT_CHARS) {
        out.push({ kind: 'write-file', name, folder, content: raw.content, overwrite: raw.overwrite === true });
      } else {
        log.warn(`rejected write-file: name="${String(raw.name).slice(0, 60)}" folder="${String(raw.folder ?? '')}"`);
        rejected.push(`blocked file write: ${String(raw.name).slice(0, 60)}`);
      }
      continue;
    }
    if (raw.kind === 'shortcut' && typeof raw.name === 'string') {
      const name = raw.name.trim();
      if (name.length > 0 && name.length <= 80 && !name.startsWith('-')) out.push({ kind: 'shortcut', name });
    }
  }
  return { commands: out, rejected };
};

const run = (file: string, args: string[]): Promise<{ ok: boolean; detail: string }> =>
  new Promise((resolve) => {
    execFile(file, args, { env: childProcessEnv(), timeout: EXEC_TIMEOUT_MS }, (err, stdout, stderr) => {
      if (err) {
        resolve({ ok: false, detail: (stderr || err.message || 'failed').trim().slice(0, 200) });
      } else {
        resolve({ ok: true, detail: (stdout || '').trim().slice(0, 200) });
      }
    });
  });

const writeUserFile = async (
  command: Extract<ControlCommand, { kind: 'write-file' }>,
): Promise<{ ok: boolean; detail: string }> => {
  const dir = path.join(os.homedir(), FILE_FOLDERS[command.folder]);
  const filePath = path.join(dir, command.name);
  try {
    if (!command.overwrite && fs.existsSync(filePath)) {
      return { ok: false, detail: `${command.name} already exists` };
    }
    await fs.promises.writeFile(filePath, command.content, 'utf8');
    return { ok: true, detail: filePath };
  } catch (err) {
    return { ok: false, detail: ((err as Error)?.message || 'write failed').slice(0, 200) };
  }
};

export const controlSummary = (command: ControlCommand): string => {
  switch (command.kind) {
    case 'open-app': return `open ${command.app}`;
    case 'applescript': return command.script;
    case 'open-url': return `open ${command.url}`;
    case 'write-file': return `write ${FILE_FOLDERS[command.folder]}/${command.name}`;
    case 'shortcut': return `shortcut ${command.name}`;
  }
};

export const runControlCommands = async (commands: ControlCommand[]): Promise<ControlResult[]> => {
  const results: ControlResult[] = [];
  for (const command of commands) {
    let res: { ok: boolean; detail: string };
    switch (command.kind) {
      case 'open-app': res = await run('open', ['-a', command.app]); break;
      case 'applescript': res = await run('osascript', ['-e', command.script]); break;
      case 'open-url': res = await run('open', [command.url]); break;
      case 'write-file': res = await writeUserFile(command); break;
      case 'shortcut': res = await run('shortcuts', ['run', command.name]); break;
    }
    const summary = controlSummary(command);
    log.info(`control ${res.ok ? 'ok' : 'FAILED'}: ${summary.slice(0, 120)}${res.ok ? '' : ` (${res.detail})`}`);
    results.push({ command, ...res });
  }
  return results;
};
