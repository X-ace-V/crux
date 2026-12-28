// services/liveAssist/errors.ts
// Error taxonomy for live-assist. Every failure in the pipeline is normalized
// to one of these codes before reaching the renderer, so the UI can show a
// specific human-readable message and an appropriate action.

export type LiveAssistErrorCode =
  | 'NO_KEY'              // no provider key configured
  | 'INVALID_KEY'         // 401/403 from provider
  | 'RATE_LIMIT'          // 429 from provider
  | 'QUOTA_EXCEEDED'      // 402 or provider-specific balance error
  | 'MODEL_UNAVAILABLE'   // 404 on model / model retired
  | 'NETWORK'             // DNS / ECONNREFUSED / offline
  | 'TIMEOUT'             // provider took too long
  | 'CONTENT_POLICY'      // model refused
  | 'EMPTY_RESPONSE'      // model returned nothing usable
  | 'CANCELLED'           // client aborted or newer trigger fired
  | 'AUDIO_DEVICE_LOST'   // mic/loopback disconnected
  | 'SCREEN_PERM_REVOKED' // macOS Screen Recording perm gone
  | 'VAD_LOAD_FAILED'     // Silero VAD model failed to load
  | 'WS_CLOSED'           // client socket closed unexpectedly
  | 'BAD_REQUEST'         // other 4xx (400/413/422): the request itself is wrong, retrying won't help
  | 'INTERNAL';           // unexpected - full stack goes to the log

export interface LiveAssistErrorShape {
  code: LiveAssistErrorCode;
  message: string;          // short, user-facing
  providerId?: string;      // provider the failure came from, when applicable
  retryAfterMs?: number;    // suggested wait before retrying (rate limit)
  terminal: boolean;        // true → session must stop; false → degraded, keep going
  cause?: unknown;          // original error for logs only, never surfaced
}

export class LiveAssistError extends Error implements LiveAssistErrorShape {
  code: LiveAssistErrorCode;
  providerId?: string;
  retryAfterMs?: number;
  terminal: boolean;
  cause?: unknown;

  constructor(shape: LiveAssistErrorShape) {
    super(shape.message);
    this.name = 'LiveAssistError';
    this.code = shape.code;
    this.providerId = shape.providerId;
    this.retryAfterMs = shape.retryAfterMs;
    this.terminal = shape.terminal;
    this.cause = shape.cause;
  }

  toJSON(): LiveAssistErrorShape {
    return {
      code: this.code,
      message: this.message,
      providerId: this.providerId,
      retryAfterMs: this.retryAfterMs,
      terminal: this.terminal,
    };
  }
}

const TERMINAL_CODES: ReadonlySet<LiveAssistErrorCode> = new Set([
  'NO_KEY',
  'INVALID_KEY',
  'QUOTA_EXCEEDED',
  'SCREEN_PERM_REVOKED',
  'VAD_LOAD_FAILED',
]);

export const isTerminal = (code: LiveAssistErrorCode): boolean => TERMINAL_CODES.has(code);

export const makeError = (
  code: LiveAssistErrorCode,
  message: string,
  extras: Partial<Omit<LiveAssistErrorShape, 'code' | 'message' | 'terminal'>> = {},
): LiveAssistError => {
  return new LiveAssistError({
    code,
    message,
    terminal: isTerminal(code),
    ...extras,
  });
};

// The provider's own error text: `{ error: { message } }` on OpenAI, OpenRouter,
// xAI, Anthropic and Gemini (which may wrap it in an array). It says what to do
// ("add credits or lower max_tokens"), which the generic per-code text can't.
export const providerErrorMessage = (body: unknown): string | undefined => {
  const b: any = Array.isArray(body) ? body[0] : body;
  const m = b?.error?.message;
  if (typeof m !== 'string' || !m.trim()) return undefined;
  // OpenRouter's "Provider returned error" hides the upstream's text in metadata.raw (often itself JSON).
  const meta = b.error.metadata;
  const raw = typeof meta?.raw === 'string' ? meta.raw.trim() : '';
  if (!raw) return m.trim();
  let inner: string | undefined;
  try { inner = providerErrorMessage(JSON.parse(raw)); } catch { /* plain text */ }
  return `${m.trim()}${typeof meta.provider_name === 'string' ? ` (${meta.provider_name})` : ''}: ${inner ?? raw}`;
};

// The overlay shows at most this much provider text (after redaction).
export const ERROR_DETAIL_MAX_CHARS = 500;

// Out-of-credit markers that some providers send with a 429 (OpenAI's insufficient_quota) or a 400
// (Anthropic's "credit balance is too low"). Speed limits ("Add 10 credits to unlock …") don't match.
const isOutOfCredit = (body: unknown): boolean => {
  const e: any = (Array.isArray(body) ? body[0] : body as any)?.error;
  return e?.code === 'insufficient_quota' || e?.type === 'insufficient_quota'
    || /credit balance is too low|insufficient (?:credits?|balance|funds)/i.test(String(e?.message ?? ''));
};

// HTTP-status-to-error-code for the 4 provider HTTP paths. Keeps the logic in one place.
export const classifyProviderHttpError = (
  providerId: string,
  status: number,
  body?: unknown,
): LiveAssistError => {
  const detail = providerErrorMessage(body);
  if (isOutOfCredit(body)) {
    return makeError('QUOTA_EXCEEDED', detail ?? `Your ${providerId} account is out of credit.`, { providerId, cause: body });
  }
  if (status === 401 || status === 403) {
    return makeError('INVALID_KEY', detail ?? `Your ${providerId} API key is invalid or expired.`, { providerId, cause: body });
  }
  if (status === 429) {
    return makeError('RATE_LIMIT', detail ?? `${providerId} rate limit reached. Try again in a moment.`, { providerId, retryAfterMs: 30_000, cause: body });
  }
  if (status === 402) {
    return makeError('QUOTA_EXCEEDED', detail ?? `Your ${providerId} account is out of credit.`, { providerId, cause: body });
  }
  if (status === 404) {
    return makeError('MODEL_UNAVAILABLE', detail ?? `The live-assist model is not available on ${providerId}.`, { providerId, cause: body });
  }
  if (status >= 500) {
    return makeError('NETWORK', detail ?? `${providerId} is temporarily unavailable.`, { providerId, retryAfterMs: 5_000, cause: body });
  }
  if (status >= 400 && status < 500) {
    return makeError('BAD_REQUEST', detail ?? `${providerId} rejected the request (${status}).`, { providerId, cause: body });
  }
  return makeError('INTERNAL', detail ?? `Unexpected ${status} from ${providerId}.`, { providerId, cause: body });
};

export const classifyNetworkError = (providerId: string, err: unknown): LiveAssistError => {
  const msg = err instanceof Error ? err.message : String(err);
  if (/timeout|ETIMEDOUT|ESOCKETTIMEDOUT/i.test(msg)) {
    return makeError('TIMEOUT', `${providerId} took too long to respond.`, { providerId, cause: err });
  }
  if (/ECONNREFUSED|ECONNRESET|ENOTFOUND|EAI_AGAIN|ENETUNREACH|network/i.test(msg)) {
    // No providerId: the user's own connection failed, not the provider, so the UI says "Connection lost".
    return makeError('NETWORK', `Could not reach ${providerId}. Check your connection.`, { cause: err });
  }
  if (/abort|cancel/i.test(msg)) {
    return makeError('CANCELLED', 'Hint cancelled.', { providerId, cause: err });
  }
  return makeError('INTERNAL', `Unexpected error talking to ${providerId}.`, { providerId, cause: err });
};
