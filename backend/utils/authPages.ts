// utils/authPages.ts
// Redirect helpers for OAuth/authorization callbacks.
// Redirects to the frontend AuthCallbackPage at /auth/callback.

const getFrontendUrl = (): string =>
  process.env.CORS_ORIGIN || 'http://localhost:5173';

export const authSuccessRedirect = (): string => {
  return `${getFrontendUrl()}/auth/callback?status=success`;
};

export const authErrorRedirect = (message: string): string => {
  return `${getFrontendUrl()}/auth/callback?status=error&message=${encodeURIComponent(message)}`;
};
