// services/liveAssist/llm/errorMapper.ts
// Wraps the shared classifyProviderHttpError / classifyNetworkError from
// services/liveAssist/errors.ts with provider-specific fallbacks. Each adapter
// catches its own errors and routes them through these so the UI sees one
// consistent error shape regardless of which API actually failed.

import {
  LiveAssistError,
  classifyProviderHttpError,
  classifyNetworkError,
  makeError,
} from '../errors.js';
import type { LiveAssistProviderId } from './types.js';
import { createLogger } from '../../../utils/logger.js';
import { redactKeys } from '../../../lib/redact.js';

const log = createLogger('LLM-ERR');

/**
 * Convert any error thrown during a provider HTTP/SSE call into a
 * LiveAssistError. The adapter passes the raw response status (if any)
 * and the underlying error.
 *
 * We special-case OpenRouter's quota signal — it returns 200 with an
 * `error` body for some failure modes — so the adapter can tell us
 * `httpStatus === 200` plus a parsed body and we still classify correctly.
 */
export const mapProviderError = (
  providerId: LiveAssistProviderId,
  err: unknown,
  httpStatus?: number,
  responseBody?: unknown,
): LiveAssistError => {
  if (err instanceof LiveAssistError) return err;

  // Surface the REAL provider failure (status + body, or the network error)
  // before it's bucketed into a generic code — otherwise INTERNAL hides why.
  try {
    const bodyStr = typeof responseBody === 'string' ? responseBody : JSON.stringify(responseBody ?? '');
    const detail = typeof httpStatus === 'number'
      ? `HTTP ${httpStatus} ${bodyStr.slice(0, 500)}`
      : `network: ${(err as any)?.code || ''} ${(err as any)?.message || String(err)}`;
    log.warn(redactKeys(`[${providerId}] ${detail}`));
  } catch { /* logging must never break error handling */ }

  if (typeof httpStatus === 'number' && httpStatus >= 400) {
    return classifyProviderHttpError(providerId, httpStatus, responseBody);
  }

  // OpenRouter sometimes signals errors in 200 bodies. Detect a few common shapes.
  if (httpStatus === 200 && responseBody && typeof responseBody === 'object') {
    const body = responseBody as Record<string, any>;
    if (body.error) {
      const code = body.error.code || body.error.type;
      // OpenRouter passes the upstream's HTTP status as error.code (503 overloaded, 504 timeout, 429…):
      // classify it like the real status so 429 isn't retried and the inner message is shown.
      if (typeof code === 'number' && code >= 400) return classifyProviderHttpError(providerId, code, body);
      const msg = body.error.message || 'Provider returned an error.';
      if (code === 'insufficient_quota' || /quota|credit|balance/i.test(String(msg))) {
        return makeError('QUOTA_EXCEEDED', msg, { providerId, cause: body });
      }
      if (code === 'rate_limit_exceeded' || /rate.?limit/i.test(String(msg))) {
        return makeError('RATE_LIMIT', msg, { providerId, retryAfterMs: 30_000, cause: body });
      }
      return makeError('INTERNAL', msg, { providerId, cause: body });
    }
  }

  return classifyNetworkError(providerId, err);
};
