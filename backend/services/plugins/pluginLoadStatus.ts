// services/plugins/pluginLoadStatus.ts
//
// Reads opencode's OWN plugin-load result from its log so the user is told WHY a
// plugin did not load, including cases the add-time check cannot see (npm install
// failures, Bun-runtime errors). opencode logs a `loading plugin path=...` line
// for every plugin and a `failed to load plugin error=...` line for failures.
//
// Only a sanitized, extracted reason is surfaced. opencode's raw log lines carry
// absolute paths, the username, stack frames and the opencode/Bun internals, none
// of which the user needs and none of which we want leaking into the UI or a
// shared screenshot. So we map known failures to plain language and strip any
// path/URL from anything else before it reaches the client.

import fs from 'fs';
import path from 'path';
import { getOpencodeLogDir } from '../session/opencodeRuntime.js';
import { createLogger } from '../../utils/logger.js';
import type { CustomPluginConfig } from '../../types/plugins.js';

const log = createLogger('PLUGIN_STATUS');

// Plugin loading is logged in the first moments of server startup, so only the
// head of a log file is ever needed.
const HEAD_BYTES = 256 * 1024;
// A few of the most recent server starts, newest first, so the latest verdict
// (for example after the user fixes a plugin) wins.
const MAX_FILES = 3;

interface LoadResult {
  attempted: boolean;
  failed: boolean;
  rawError?: string;
}

// path key -> result. Key is the bundle basename ("crux-lights.bundle.mjs") for a
// code/path plugin, or the npm package name for an npm plugin.
type ResultMap = Map<string, LoadResult>;

const pathKeyFromLog = (raw: string): string => {
  if (raw.includes('/') || raw.includes('\\')) {
    const parts = raw.split(/[\\/]/);
    return parts[parts.length - 1];
  }
  return raw;
};

const pluginKey = (p: CustomPluginConfig): string =>
  p.sourceType === 'npm' ? p.source : `${p.id}.bundle.mjs`;

const readHead = (file: string): string | null => {
  try {
    const fd = fs.openSync(file, 'r');
    try {
      const buf = Buffer.alloc(HEAD_BYTES);
      const n = fs.readSync(fd, buf, 0, HEAD_BYTES, 0);
      return buf.subarray(0, n).toString('utf8');
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    return null;
  }
};

// Parse one log file. Within a file, a failure overrides the earlier "loading"
// line for the same plugin.
const parseFile = (text: string): ResultMap => {
  const map: ResultMap = new Map();
  for (const line of text.split('\n')) {
    // opencode >= 1.19 logs 'message="failed to load plugin" path=... error=...' with no
    // service tag and no per-plugin "loading" line.
    const failNew = line.match(/message="failed to (?:load|install) plugin"\s.*?\b(?:path|pkg)=(\S+).*?\berror=(.+?)\s*$/);
    if (failNew) {
      map.set(pathKeyFromLog(failNew[1]), { attempted: true, failed: true, rawError: failNew[2].replace(/^"|"$/g, '') });
      continue;
    }
    if (!line.includes('service=plugin')) continue;

    // File plugins log "path=... error=... failed to load plugin"; npm plugins log
    // "pkg=... error=... failed to install plugin" (a different shape). Match both.
    const fail = line.match(/\b(?:path|pkg)=(\S+).*?\berror=(.+?)\s+failed to (?:load|install) plugin\s*$/);
    if (fail) {
      map.set(pathKeyFromLog(fail[1]), { attempted: true, failed: true, rawError: fail[2] });
      continue;
    }
    const loading = line.match(/\bpath=(\S+)\s+loading plugin\s*$/);
    if (loading) {
      const key = pathKeyFromLog(loading[1]);
      if (!map.has(key)) map.set(key, { attempted: true, failed: false });
    }
  }
  return map;
};

const readResults = (): ResultMap => {
  const merged: ResultMap = new Map();
  const dir = getOpencodeLogDir();

  let files: string[];
  try {
    files = fs
      .readdirSync(dir)
      .filter((f) => f.endsWith('.log'))
      .map((f) => path.join(dir, f))
      .map((p) => ({ p, mtime: fs.statSync(p).mtimeMs }))
      .sort((a, b) => b.mtime - a.mtime)
      .slice(0, MAX_FILES)
      .map((x) => x.p);
  } catch {
    return merged; // no log dir yet (no session has run)
  }

  // Newest first: a key already set by a more recent file is not overwritten.
  for (const file of files) {
    const text = readHead(file);
    if (!text) continue;
    for (const [key, res] of parseFile(text)) {
      if (!merged.has(key)) merged.set(key, res);
    }
  }
  return merged;
};

// Remove file paths / URLs so a raw reason can be shown without leaking internals.
const stripInternals = (s: string): string =>
  s
    .replace(/https?:\/\/\S+/gi, '')
    .replace(/file:\/\/\/?\S+/gi, '')
    .replace(/[A-Za-z]:\\[^\s"']+/g, '')
    .replace(/\/(?:[\w.\-]+\/)+[\w.\-]+/g, '')
    .replace(/\s+/g, ' ')
    .trim();

// Known failures mapped to plain language. Anything else falls back to a generic
// line plus a path-stripped, truncated snippet so the user still gets a clue.
const KNOWN: Array<[RegExp, string]> = [
  [/export is not a function/i, 'The plugin file should only export your plugin function. Remove any other exports.'],
  [/cannot find module|module not found|enoent|could not resolve|not found|404|registry\.npmjs|failed to (install|fetch)/i, 'A file or package this plugin needs could not be found. Check the name is correct.'],
  [/unexpected|syntaxerror|transform failed|parse error|expected /i, 'There is a syntax error in the plugin code.'],
];

const sanitize = (raw?: string): string => {
  const base = 'This plugin could not be loaded.';
  if (!raw) return base;
  for (const [re, msg] of KNOWN) {
    if (re.test(raw)) return `${base} ${msg}`;
  }
  // Keep the fuller cleaned error (paths/URLs/username already stripped) so the
  // details view can show the real reason. The row clamps it to two lines; this
  // cap is only a runaway guard.
  const cleaned = stripInternals(raw);
  if (!cleaned) return base;
  const detail = cleaned.length > 1500 ? `${cleaned.slice(0, 1497)}...` : cleaned;
  return `${base} (${detail})`;
};

// Overlay each plugin with opencode's real load verdict when the log has one.
// Returns fresh objects; never throws (returns the input unchanged on any error).
export const annotatePluginStatuses = (plugins: CustomPluginConfig[]): CustomPluginConfig[] => {
  let results: ResultMap;
  try {
    results = readResults();
  } catch (err) {
    log.warn(`Could not read plugin load status: ${(err as Error)?.message || err}`);
    return plugins;
  }
  if (results.size === 0) return plugins;

  return plugins.map((p) => {
    const res = results.get(pluginKey(p));
    if (!res || !res.attempted) return p; // no fresh verdict; keep the stored status
    if (res.failed) return { ...p, status: 'error' as const, statusMessage: sanitize(res.rawError) };
    return { ...p, status: 'ok' as const, statusMessage: undefined };
  });
};
