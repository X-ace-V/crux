// utils/errors/httpErrors.ts
// Maps Axios HTTP error strings (e.g. "Request failed with status code 403")
// to user-friendly messages. Keyed by the exact string Axios puts in err.message.
import type { ErrorEntry } from './types';

export const httpErrors: Record<string, ErrorEntry> = {
  'Request failed with status code 400': { title: 'Bad Request',           message: 'Something was wrong with the request.',              severity: 'error'   },
  'Request failed with status code 401': { title: 'Sign In Required',      message: 'Please sign in to continue.',                        severity: 'error'   },
  'Request failed with status code 403': { title: 'Access Denied',         message: 'You don\'t have permission to do that.',             severity: 'error'   },
  'Request failed with status code 404': { title: 'Not Found',             message: 'The requested resource was not found.',              severity: 'error'   },
  'Request failed with status code 429': { title: 'Too Many Requests',     message: 'Sending requests too quickly — please wait.',        severity: 'warning' },
  'Request failed with status code 500': { title: 'Server Error',          message: 'The server ran into a problem. Try again.',          severity: 'error'   },
  'Request failed with status code 502': { title: 'Server Unavailable',    message: 'The server is temporarily unavailable.',             severity: 'warning' },
  'Request failed with status code 503': { title: 'Service Unavailable',   message: 'The service is temporarily unavailable.',            severity: 'warning' },
};
