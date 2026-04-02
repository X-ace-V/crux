// utils/errors/networkErrors.ts
import type { ErrorEntry } from './types';

export const networkErrors: Record<string, ErrorEntry> = {
  NETWORK_ERROR:        { title: 'Connection Issue',       message: 'Check your internet connection.',                          severity: 'warning' },
  PROVIDER_UNREACHABLE: { title: 'Provider Unreachable',   message: 'Provider may be temporarily down.',                        severity: 'warning' },
  NETWORK_INTERRUPTED:  { title: 'Connection Interrupted', message: 'The connection was lost mid-response. Please try again.', severity: 'warning' },
};
