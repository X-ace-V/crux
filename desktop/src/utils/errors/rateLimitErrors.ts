// utils/errors/rateLimitErrors.ts
import type { ErrorEntry } from './types';

export const rateLimitErrors: Record<string, ErrorEntry> = {
  RATE_LIMIT:       { title: 'Rate Limit Exceeded', message: 'Too many requests. Wait or upgrade your plan.', severity: 'error' },
  REQUEST_TOO_LARGE:{ title: 'Request Too Large', message: 'Exceeds token limit. Try a different model.', severity: 'error' },
};
