// utils/errors/providerErrors.ts
import type { ErrorEntry } from './types';

export const providerErrors: Record<string, ErrorEntry> = {
  MODEL_NOT_FOUND:     { title: 'Model Not Available', message: 'Model deprecated or unavailable. Pick another.', severity: 'error' },
  CONTEXT_TOO_LONG:    { title: 'Context Too Long', message: 'Conversation too long. Start a new chat.', severity: 'error' },
  CONTENT_FILTERED:    { title: 'Content Filtered', message: 'Blocked by content filter. Try rephrasing.', severity: 'warning' },
  PROVIDER_OVERLOADED: { title: 'Provider Busy', message: 'Provider is overloaded. Try again shortly.', severity: 'warning' },
  PROVIDER_ERROR:      { title: 'Provider Error', message: 'Provider returned an error. Try again.', severity: 'error' },
  INVALID_AGENT:       { title: 'Invalid Agent', message: 'Selected agent is unavailable.', severity: 'error' },
};
