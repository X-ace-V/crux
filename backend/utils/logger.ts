// utils/logger.ts
// Centralized logging utility with level-gating, colored output, and tagged child loggers.
//
// Usage:
//   import { createLogger } from '../utils/logger.js';
//   const log = createLogger('SSE');
//   log.info('Client connected');        → gray [SSE] + white message
//   log.success('Done!');                → gray [SSE] + green message
//   log.warn('Slow query');              → gray [SSE] + yellow message
//   log.error('Crash');                  → gray [SSE] + red message
//   log.debug('Payload:', data);         → hidden at LOG_LEVEL=info
//
// Environment:
//   LOG_LEVEL=debug|info|warn|error|silent  (default: info)

type LogLevel = 'debug' | 'info' | 'warn' | 'error' | 'silent';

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

// ── ANSI color codes ──
const c = {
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

/** Format a tag with dim/gray color */
const colorTag = (tag: string): string => `${c.gray}[${tag}]${c.reset}`;

export interface Logger {
  debug:   (...args: any[]) => void;
  info:    (...args: any[]) => void;
  success: (...args: any[]) => void;
  warn:    (...args: any[]) => void;
  error:   (...args: any[]) => void;
}

export const createLogger = (tag: string): Logger => {
  const prefix = colorTag(tag);

  return {
    debug(...args: any[]) {
      if (getLevel() <= LEVELS.debug) console.debug(`${c.gray}[${tag}]`, ...args, c.reset);
    },
    info(...args: any[]) {
      if (getLevel() <= LEVELS.info) console.log(prefix, ...args);
    },
    success(...args: any[]) {
      if (getLevel() <= LEVELS.info) console.log(prefix, `${c.green}${args.map(String).join(' ')}${c.reset}`);
    },
    warn(...args: any[]) {
      if (getLevel() <= LEVELS.warn) console.warn(prefix, `${c.yellow}${args.map(String).join(' ')}${c.reset}`);
    },
    error(...args: any[]) {
      if (getLevel() <= LEVELS.error) console.error(prefix, `${c.red}${args.map(String).join(' ')}${c.reset}`);
    },
  };
};

/** Root logger (no tag) — use createLogger('TAG') for tagged loggers */
export const log = createLogger('APP');
