// utils/errors/codes.ts
// All error codes as flat constants. Each domain imports only what it needs.

export const AUTH = {
  REQUIRED: 'AUTH_REQUIRED',
  KEY_MISSING: 'API_KEY_MISSING',
  KEY_INVALID: 'API_KEY_INVALID',
  ACCESS_DENIED: 'ACCESS_DENIED',
} as const;

export const RATE_LIMIT = {
  EXCEEDED: 'RATE_LIMIT',
  TOO_LARGE: 'REQUEST_TOO_LARGE',
  // Distinct from EXCEEDED: a quota/credit/spending-cap exhaustion. Won't
  // recover by waiting; the user needs to top up or raise the cap.
  QUOTA: 'QUOTA_EXCEEDED',
} as const;

export const PROVIDER = {
  MODEL_NOT_FOUND: 'MODEL_NOT_FOUND',
  CONTEXT_TOO_LONG: 'CONTEXT_TOO_LONG',
  CONTENT_FILTERED: 'CONTENT_FILTERED',
  OVERLOADED: 'PROVIDER_OVERLOADED',
  ERROR: 'PROVIDER_ERROR',
  // opencode Zen/Go: a paid model with no billing returns a CreditsError
  // ("No payment method. Add a payment method here: <billing url>"). Distinct
  // from a key problem — the user needs to add billing, not fix a key.
  PAYMENT_REQUIRED: 'PAYMENT_REQUIRED',
  // Backend watchdog fired — the SDK never surfaced events for this prompt
  // (typically because the provider SDK is silently retrying an exhausted
  // key or rate limit). Distinct from OVERLOADED because retrying probably
  // won't help.
  NO_PROGRESS: 'PROVIDER_NO_PROGRESS',
} as const;

export const NETWORK = {
  ERROR: 'NETWORK_ERROR',
  UNREACHABLE: 'PROVIDER_UNREACHABLE',
  INTERRUPTED: 'NETWORK_INTERRUPTED',
} as const;

export const SESSION = {
  LIMIT: 'SESSION_LIMIT',
  NOT_FOUND: 'SESSION_NOT_FOUND',
  EXPIRED: 'SESSION_EXPIRED',
  LOADING: 'SESSION_LOADING',
  START_FAILED: 'SESSION_START_FAILED',
} as const;

export const MCP = {
  AUTH_REQUIRED: 'MCP_AUTH_REQUIRED',
  CONNECT_FAILED: 'MCP_CONNECT_FAILED',
  DISCONNECT_FAILED: 'MCP_DISCONNECT_FAILED',
  NOT_FOUND: 'MCP_NOT_FOUND',
  URL_INVALID: 'MCP_URL_INVALID',
  URL_REQUIRED: 'MCP_URL_REQUIRED',
  KEY_REQUIRED: 'MCP_KEY_REQUIRED',
} as const;

export const VALIDATION = {
  INVALID_PROVIDER: 'INVALID_PROVIDER',
  INVALID_AGENT: 'INVALID_AGENT',
  MESSAGE_REQUIRED: 'MESSAGE_REQUIRED',
  PROVIDER_MODEL_REQUIRED: 'PROVIDER_MODEL_REQUIRED',
} as const;
