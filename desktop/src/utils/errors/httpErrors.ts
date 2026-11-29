// Maps Axios HTTP error strings (e.g. "Request failed with status code 403")
// to user-friendly messages. Keyed by the exact string Axios puts in err.message.
import type { ErrorEntry } from './types';

export const httpErrors: Record<string, ErrorEntry> = {
  'Request failed with status code 400': { title: 'Bad Request',           message: 'Something was wrong with the request.',              severity: 'error'   },
  'Request failed with status code 401': { title: 'Sign In Required',      message: 'Please sign in to continue.',                        severity: 'error'   },
  'Request failed with status code 403': { title: 'Access Denied',         message: 'You don\'t have permission to do that.',             severity: 'error'   },
  'Request failed with status code 404': { title: 'Not Found',             message: 'The requested resource was not found.',              severity: 'error'   },
  'Request failed with status code 429': { title: 'Too Many Requests',     message: 'Sending requests too quickly. Please wait.',         severity: 'warning' },
  'Request failed with status code 500': { title: 'Something went wrong',  message: 'Something went wrong on our end. Please try again.',  severity: 'error'   },
  'Request failed with status code 502': { title: 'Temporarily unavailable', message: 'We\'re having trouble completing your request right now. Please try again in a few moments.', severity: 'warning' },
  'Request failed with status code 503': { title: 'Temporarily unavailable', message: 'We\'re having trouble completing your request right now. Please try again in a few moments.', severity: 'warning' },
  'Network Error':                        { title: 'Connection problem',    message: 'We\'re having trouble reaching our servers. Check your connection and try again.', severity: 'warning' },
};
