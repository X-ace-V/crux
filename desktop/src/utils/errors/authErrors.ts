// utils/errors/authErrors.ts
import type { ErrorEntry } from './types';

export const authErrors: Record<string, ErrorEntry> = {
  AUTH_REQUIRED:    { title: 'Sign In Required', message: 'Please sign in to continue.', severity: 'error' },
  API_KEY_MISSING:  { title: 'API Key Missing', message: 'Add an API key in Settings > Models.', severity: 'error' },
  API_KEY_INVALID:  { title: 'Invalid API Key', message: 'Check or update your key in Settings > Models.', severity: 'error' },
  ACCESS_DENIED:    { title: 'Access Denied', message: 'Your key lacks permission for this.', severity: 'error' },
};
