// utils/authPages.ts
// Redirect helpers for OAuth/authorization callbacks.
// Redirects to the frontend AuthCallbackPage at /auth/callback.

import { getPrimaryCorsOrigin } from './corsOrigins.js';

const getFrontendUrl = (): string => getPrimaryCorsOrigin();

export const authSuccessRedirect = (): string => {
  return `${getFrontendUrl()}/auth/callback?status=success`;
};

export const authErrorRedirect = (message: string): string => {
  return `${getFrontendUrl()}/auth/callback?status=error&message=${encodeURIComponent(message)}`;
};
