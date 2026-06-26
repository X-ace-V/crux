import type { ErrorEntry } from './types';

export const providerErrors: Record<string, ErrorEntry> = {
  MODEL_NOT_FOUND:     { title: 'Model Not Available', message: 'Model deprecated or unavailable. Pick another.', severity: 'error' },
  CONTEXT_TOO_LONG:    { title: 'Context Too Long', message: 'Conversation too long. Start a new chat.', severity: 'error' },
  CONTENT_FILTERED:    { title: 'Content Filtered', message: 'Blocked by content filter. Try rephrasing.', severity: 'warning' },
  PROVIDER_OVERLOADED: { title: 'Provider Busy', message: 'Provider is overloaded. Try again shortly.', severity: 'warning' },
  PROVIDER_ERROR:      { title: 'Provider Error', message: 'Provider returned an error. Try again.', severity: 'error' },
  // opencode Zen/Go paid model without billing. The backend prefers the real
  // message (which carries the exact billing link); this is the fallback.
  PAYMENT_REQUIRED:    { title: 'Payment Required', message: 'This model needs a payment method on your opencode account.', severity: 'error' },
  // Backend watchdog escape — the model produced no events for 45s. Most
  // commonly the API key is exhausted or the provider is rate-limiting.
  PROVIDER_NO_PROGRESS:{ title: 'Model Not Responding', message: 'No response from the model. Your API key may be exhausted or the provider is rate-limiting. Check your provider account or try a different model.', severity: 'error' },
  INVALID_AGENT:       { title: 'Invalid Agent', message: 'Selected agent is unavailable.', severity: 'error' },
};
