// utils/logger.ts
// Centralized logging utility with level-gating, colored output, tagged child loggers,
// automatic redaction of sensitive object keys, and lazy-eval support.
//
// Usage:
//   import { createLogger } from '../utils/logger.js';
//   const log = createLogger('SSE');
//   log.info('Client connected');                  → [SSE] Client connected
//   log.success('Done!');                          → green
//   log.warn('Slow query');                        → yellow
//   log.error('Crash');                            → red
//   log.debug('Payload:', data);                   → hidden at LOG_LEVEL=info (default)
//   log.debug(() => ['Heavy:', JSON.stringify(x)]) → lazy form: builder only runs if debug enabled
//
//   // Gate expensive blocks (e.g. visualizations) explicitly:
//   if (isLevelEnabled('debug')) { /* ... */ }
//
// Object args are auto-scrubbed: any key matching the SENSITIVE_KEYS list is replaced
// with '[REDACTED]' before printing. Defense in depth — never relies on this alone.
//
// Environment:
//   LOG_LEVEL=debug|info|warn|error|silent  (default: info)
//
// No timestamps: hosting platforms (Railway/Render/Fly) prefix their own timestamps to
// captured stdout, and dev users tail-watch live. Adding our own would just duplicate.

// [trace] Optional file sink for packaged builds — Electron's ELECTRON_RUN_AS_NODE
// rewires stdout/stderr to unix domain sockets the parent spawner can't read,
// so console output disappears in production. When CRUX_LOG_FILE is set the
// logger appends a plain-text mirror of every printed line to that path.
import * as fs from 'fs'; // [trace]
import * as path from 'path'; // [trace]
import { inspect } from 'util';

let traceFileStream: fs.WriteStream | null = null; // [trace]
const initTraceFile = () => { // [trace]
  if (traceFileStream || !process.env.CRUX_LOG_FILE) return; // [trace]
  try { // [trace]
    const p = process.env.CRUX_LOG_FILE!; // [trace]
    fs.mkdirSync(path.dirname(p), { recursive: true }); // [trace]
    traceFileStream = fs.createWriteStream(p, { flags: 'a' }); // [trace]
  } catch { traceFileStream = null; } // [trace]
}; // [trace]
const writeTraceFile = (level: string, tag: string, parts: string[]): void => { // [trace]
  if (!traceFileStream) initTraceFile(); // [trace]
  if (!traceFileStream) return; // [trace]
  const line = `${new Date().toISOString()} [${level}] [${tag}] ${parts.map(String).join(' ').replace(/\x1b\[[0-9;]*m/g, '')}\n`; // [trace]
  try { traceFileStream.write(line); } catch { /* full disk / closed → ignore */ } // [trace]
}; // [trace]

export type LogLevel = 'debug' | 'info' | 'warn' | 'error' | 'silent';

const LEVELS: Record<LogLevel, number> = {
  debug: 0,
  info: 1,
  warn: 2,
  error: 3,
  silent: 4,
};

const getLevel = (): number => {
  const env = (process.env.LOG_LEVEL || 'info').toLowerCase() as LogLevel;
  return LEVELS[env] ?? LEVELS.info;
};

/** Returns true if the given level would currently print. Use to gate expensive log blocks. */
export const isLevelEnabled = (level: LogLevel): boolean => getLevel() <= LEVELS[level];

// ── Error auto-forwarding ─────────────────────────────────────────────────
// Any Error passed to log.error(...) is forwarded to a registered handler
// (typically errorTracker.capture) so that errors flow into the analytics DB
// and Discord without each call site having to do it manually.
//
// Registration pattern (instead of direct import) avoids a circular dependency:
// errorTracker imports the logger, so the logger can't import errorTracker.
// server.ts wires them together at startup via setLoggerErrorHandler().
export type LoggerErrorHandler = (err: Error, context: { tag: string }) => void;

let errorHandler: LoggerErrorHandler | null = null;

/**
 * Register a handler that receives every Error passed to log.error(...).
 * Pass null to unregister. The handler is invoked synchronously but errors
 * inside it are swallowed so logging itself never crashes.
 */
export const setLoggerErrorHandler = (handler: LoggerErrorHandler | null): void => {
  errorHandler = handler;
};

// ── ANSI Color Codes ──
const ansi = {
  reset:   '\x1b[0m',
  dim:     '\x1b[2m',     // dim/gray
  red:     '\x1b[31m',
  green:   '\x1b[32m',
  yellow:  '\x1b[33m',
  blue:    '\x1b[34m',
  magenta: '\x1b[35m',
  cyan:    '\x1b[36m',
  white:   '\x1b[37m',
  gray:    '\x1b[90m',
};

const colorTag = (tag: string): string => `${ansi.gray}[${tag}]${ansi.reset}`;

// ── Redaction (defense in depth) ──
// Any object key matching this list (case-insensitive, normalized) is replaced with [REDACTED]
// before being printed. Prevents accidental secret leaks when devs log raw objects.
const SENSITIVE_KEYS = new Set([
  'password', 'passwd', 'pwd',
  'token', 'authtoken', 'sessiontoken', 'csrftoken', 'idtoken',
  'accesstoken', 'refreshtoken', 'bearertoken',
  'secret', 'clientsecret', 'apisecret', 'webhooksecret',
  'apikey', 'api_key', 'xapikey', 'authkey',
  'privatekey', 'encryptionkey', 'signingkey',
  'authorization', 'cookie', 'setcookie', 'xauthtoken',
  'credentials', 'credential',
]);

const REDACTED = '[REDACTED]';
const MAX_REDACT_DEPTH = 6;

const normalizeKey = (key: string): string => key.toLowerCase().replace(/[_-]/g, '');

const redact = (value: any, depth = 0): any => {
  if (depth > MAX_REDACT_DEPTH) return '[MaxDepth]';
  if (value === null || value === undefined) return value;
  if (typeof value !== 'object') return value;
  if (value instanceof Error) return value;        // preserve stack
  if (value instanceof Date) return value;
  if (Buffer.isBuffer?.(value)) return '[Buffer]';

  if (Array.isArray(value)) {
    return value.map((item) => redact(item, depth + 1));
  }

  const result: Record<string, any> = {};
  for (const [key, val] of Object.entries(value)) {
    if (SENSITIVE_KEYS.has(normalizeKey(key))) {
      result[key] = REDACTED;
    } else {
      result[key] = redact(val, depth + 1);
    }
  }
  return result;
};

const redactArgs = (args: any[]): any[] => args.map((a) => redact(a));

// Coerce any log arg to a readable string. Plain `String(obj)` returns
// "[object Object]" — useless when something throws or when libraries (Baileys,
// fetch, prisma) hand us structured payloads. This handles the common shapes:
//   - primitives → as-is
//   - Error → "<name>: <message>" + stack
//   - other objects/arrays → JSON.stringify, falling back when circular
//   - functions → "[Function: <name>]"
const formatArg = (a: any): string => {
  if (a === null) return 'null';
  if (a === undefined) return 'undefined';
  const t = typeof a;
  if (t === 'string') return a;
  if (t === 'number' || t === 'boolean' || t === 'bigint') return String(a);
  if (t === 'function') return `[Function: ${a.name || 'anonymous'}]`;
  if (a instanceof Error) {
    const head = `${a.name || 'Error'}: ${a.message || ''}`.trim();
    return a.stack ? `${head}\n${a.stack}` : head;
  }
  try {
    return JSON.stringify(a);
  } catch {
    // Circular ref or BigInt deep inside — fall back to util.inspect
    try { return inspect(a, { depth: 3, breakLength: Infinity }); }
    catch { return '[unserializable]'; }
  }
};

const formatArgs = (args: any[]): string[] => args.map(formatArg);

// ── Lazy-eval support ──
// If a single function arg is passed, only call it when the level is enabled.
// This avoids paying for JSON.stringify(huge) in production where the line won't print.
const resolveArgs = (args: any[]): any[] => {
  if (args.length === 1 && typeof args[0] === 'function') {
    const result = args[0]();
    return Array.isArray(result) ? result : [result];
  }
  return args;
};

export interface Logger {
  debug:   (...args: any[]) => void;
  info:    (...args: any[]) => void;
  success: (...args: any[]) => void;
  warn:    (...args: any[]) => void;
  error:   (...args: any[]) => void;
  /** Always prints regardless of LOG_LEVEL. Use only for the startup banner and shutdown signals. */
  startup: (...args: any[]) => void;
}

export const createLogger = (tag: string): Logger => {
  const prefix = colorTag(tag);

  return {
    debug(...args: any[]) {
      if (getLevel() > LEVELS.debug) return;
      const formatted = formatArgs(redactArgs(resolveArgs(args)));
      console.debug(`${ansi.gray}[${tag}]`, formatted.join(' '), ansi.reset);
      writeTraceFile('debug', tag, formatted); // [trace]
    },
    info(...args: any[]) {
      if (getLevel() > LEVELS.info) return;
      const formatted = formatArgs(redactArgs(resolveArgs(args)));
      console.log(prefix, formatted.join(' '));
      writeTraceFile('info', tag, formatted); // [trace]
    },
    success(...args: any[]) {
      if (getLevel() > LEVELS.info) return;
      const formatted = formatArgs(redactArgs(resolveArgs(args)));
      console.log(prefix, `${ansi.green}${formatted.join(' ')}${ansi.reset}`);
      writeTraceFile('info', tag, formatted); // [trace]
    },
    warn(...args: any[]) {
      if (getLevel() > LEVELS.warn) return;
      const formatted = formatArgs(redactArgs(resolveArgs(args)));
      console.warn(prefix, `${ansi.yellow}${formatted.join(' ')}${ansi.reset}`);
      writeTraceFile('warn', tag, formatted); // [trace]
    },
    startup(...args: any[]) {
      const formatted = formatArgs(redactArgs(resolveArgs(args)));
      console.log(prefix, `${ansi.cyan}${formatted.join(' ')}${ansi.reset}`);
      writeTraceFile('startup', tag, formatted); // [trace]
    },
    error(...args: any[]) {
      if (getLevel() > LEVELS.error) return;
      const formatted = formatArgs(redactArgs(resolveArgs(args)));
      console.error(prefix, `${ansi.red}${formatted.join(' ')}${ansi.reset}`);
      writeTraceFile('error', tag, formatted); // [trace]

      // Auto-forward any Error instances to the registered handler (e.g. errorTracker.capture).
      // We scan the *original* args (not the redacted ones) so the Error object — and its stack —
      // is passed through intact to the analytics layer. The dashboard sees the full stack;
      // stdout stays as the one-line summary above.
      if (errorHandler) {
        for (const arg of args) {
          if (arg instanceof Error) {
            try {
              errorHandler(arg, { tag });
            } catch {
              // Never let the error handler itself crash logging.
            }
          }
        }
      }
    },
  };
};

// Root logger — use createLogger('TAG') for tagged loggers
export const log = createLogger('APP');

/** Safely extract a readable message from any thrown value. Avoids [object Object]. */
export const errMsg = (err: unknown): string => {
  if (err instanceof Error) return err.message;
  if (typeof err === 'string') return err;
  try { return JSON.stringify(err); } catch { return String(err); }
};
