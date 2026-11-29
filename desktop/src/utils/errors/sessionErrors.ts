import type { ErrorEntry } from './types';

export const sessionErrors: Record<string, ErrorEntry> = {
  SESSION_LIMIT:        { title: 'Session Limit', message: 'Close an existing session first.', severity: 'warning' },
  SESSION_NOT_FOUND:    { title: 'Session Not Found', message: 'Start a new chat.', severity: 'error' },
  SESSION_EXPIRED:      { title: 'Session Expired', message: 'Refresh the page.', severity: 'error' },
  SESSION_LOADING:      { title: 'Session Loading', message: 'AI session starting up. Wait a moment.', severity: 'warning' },
  SESSION_START_FAILED: { title: 'Session Failed', message: 'Could not start session. Try again.', severity: 'error' },
  OPENCODE_CRASHED:     { title: 'Session Crashed', message: 'The AI server crashed mid-response. Start a new chat to continue.', severity: 'error' },
};
