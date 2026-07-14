// Simple lookup-based classifier. Each domain registers its own codes.
// No regex, no if/else ladders — just a flat map merge.

import type { ClassifiedError, ErrorEntry } from './types';
import { authErrors } from './authErrors';
import { rateLimitErrors } from './rateLimitErrors';
import { providerErrors } from './providerErrors';
import { sessionErrors } from './sessionErrors';
import { networkErrors } from './networkErrors';
import { mcpErrors } from './mcpErrors';
import { validationErrors } from './validationErrors';
import { httpErrors } from './httpErrors';

const ERROR_MAP: Record<string, ErrorEntry> = {
  ...authErrors,
  ...rateLimitErrors,
  ...providerErrors,
  ...sessionErrors,
  ...networkErrors,
  ...mcpErrors,
  ...validationErrors,
  ...httpErrors,
};

// Generic, user-safe fallback shown whenever an unmapped error looks like an
// internal/developer message (env-var names, stack traces, code identifiers).
// Normal users should never see backend internals — those belong in logs only.
const GENERIC_FALLBACK: ErrorEntry = {
  title: 'Something went wrong',
  message: 'Something went wrong. Please try again, or contact support if it keeps happening.',
  severity: 'error',
};

// Heuristics that flag a raw string as developer-facing rather than something a
// normal user should read. Any single match is enough to swap in the generic
// message. Kept deliberately broad — a false positive only costs us a slightly
// vaguer message (the precise text is still preserved in `raw` for logs).
const TECHNICAL_SIGNALS: RegExp[] = [
  /\b[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+\b/,                         // SCREAMING_SNAKE_CASE (env vars, e.g. BETTER_AUTH_SECRET)
  /\bmust be set\b|\bis not defined\b|\bis not a function\b/i, // config/runtime assertions
  /cannot read propert(?:y|ies)\b|undefined is not\b/i,        // JS runtime errors
  /\b(?:Type|Reference|Range|Syntax)Error\b/,                  // JS error class names
  /\bat\s+[\w.$]+\s*\(|\bat\s+\/|\.(?:ts|js|cjs|mjs|tsx):\d+/,  // stack-frame / source-location markers
  /\bE[A-Z]{3,}\b/,                                            // Node syscall codes (ECONNREFUSED, ENOENT, …)
  /node_modules|process\.env|127\.0\.0\.1|localhost:\d+/,      // internal paths / hosts
];

const looksTechnical = (raw: string): boolean =>
  TECHNICAL_SIGNALS.some((re) => re.test(raw));

/**
 * Classify an error code (or raw string) into a human-readable error.
 * Fast O(1) lookup — no regex, no parsing.
 */
export const classifyError = (rawOrCode: string): ClassifiedError => {
  if (!rawOrCode) {
    return { title: 'Error', message: 'Something went wrong.', severity: 'error', raw: '' };
  }

  const entry = ERROR_MAP[rawOrCode];
  if (entry) {
    return { ...entry, raw: rawOrCode };
  }

  // Unknown code that reads like a backend/developer message — never surface it
  // verbatim. Show a friendly generic message; keep the raw text for logging.
  if (looksTechnical(rawOrCode)) {
    return { ...GENERIC_FALLBACK, raw: rawOrCode };
  }

  // Unknown but human-readable message — show it (truncated) as-is.
  return {
    title: 'Error',
    message: rawOrCode.length > 150 ? rawOrCode.slice(0, 147) + '...' : rawOrCode,
    severity: 'error',
    raw: rawOrCode,
  };
};
