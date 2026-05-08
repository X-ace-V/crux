import type { ErrorEntry } from './types';

export const rateLimitErrors: Record<string, ErrorEntry> = {
  RATE_LIMIT:       { title: 'Rate Limit Exceeded', message: 'Sending too quickly — wait a moment and try again.', severity: 'warning' },
  REQUEST_TOO_LARGE:{ title: 'Request Too Large',   message: 'Exceeds token limit. Try a different model.',        severity: 'error' },
  // Distinct from RATE_LIMIT: provider quota/credit/spending-cap is exhausted.
  // Retrying won't help — the user has to top up or raise the cap.
  QUOTA_EXCEEDED:   { title: 'API Limit Reached',   message: 'Your provider API limit is reached. Raise the spending cap or wait until the period resets — retrying now won\'t help.', severity: 'error' },
};
