// utils/errors/providerErrors.ts
// Classifies raw provider/SDK errors into error codes.
// Used by messageHandlers.ts when surfacing provider errors via SSE.

import { AUTH, RATE_LIMIT, PROVIDER } from './codes.js';

interface ProviderErrorInfo {
  name?: string;
  message: string;
  statusCode?: number;
}

const STATUS_MAP: Record<number, string> = {
  401: AUTH.KEY_INVALID,
  403: AUTH.ACCESS_DENIED,
  413: RATE_LIMIT.TOO_LARGE,
  429: RATE_LIMIT.EXCEEDED,
};

// Order matters — quota patterns run BEFORE generic rate-limit so a 429
// carrying a "quota exceeded" message gets the sticky QUOTA code, not the
// transient RATE_LIMIT code.
const PATTERN_MAP: [RegExp, string][] = [
  [/quota.*(exceed|exhaust)|insufficient.*(quota|credit|balance)|out of (credit|balance)|monthly limit|spending.?(limit|cap)|hard limit|usage limit/i, RATE_LIMIT.QUOTA],
  [/tokens per minute|rate.?limit|too many requests/i, RATE_LIMIT.EXCEEDED],
  [/Request too large/i, RATE_LIMIT.TOO_LARGE],
  [/unauthorized|invalid.*key/i, AUTH.KEY_INVALID],
  [/forbidden/i, AUTH.ACCESS_DENIED],
  [/not.?found|ModelNotFound/i, PROVIDER.MODEL_NOT_FOUND],
  [/content.?filter|safety|blocked/i, PROVIDER.CONTENT_FILTERED],
  [/overloaded|capacity/i, PROVIDER.OVERLOADED],
  [/context.*length|max.*tokens.*exceeded/i, PROVIDER.CONTEXT_TOO_LONG],
];

export const classifyProviderError = (info: ProviderErrorInfo): string => {
  // Fast: status code lookup
  if (info.statusCode && STATUS_MAP[info.statusCode]) {
    return STATUS_MAP[info.statusCode];
  }

  // Pattern matching on message + error name
  const text = `${info.name || ''} ${info.message}`;
  for (const [pattern, code] of PATTERN_MAP) {
    if (pattern.test(text)) return code;
  }

  // Status code range fallback
  if (info.statusCode && info.statusCode >= 500) {
    return PROVIDER.OVERLOADED;
  }

  return PROVIDER.ERROR;
};
