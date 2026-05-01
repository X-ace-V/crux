// utils/authPages.ts
// Redirect helpers for OAuth/authorization callbacks. Every flow (Discord,
// GitHub, Notion, Telegram, email-verify, ...) lands the user on the same
// /auth/callback page so the success/error UX is consistent across providers.
//
// Anchored on getPublicBackendUrl(), not getFrontendBaseUrl(): the backend
// itself serves /auth/callback now (see routes/authCallbackPage.ts), so the
// redirect target must be the backend's own URL regardless of what
// FRONTEND_URL is set to. Without this, a Render deployment with
// FRONTEND_URL=https://analytics.crux.org.in (or the CORS list ordering)
// would dump every authenticated user on the analytics admin login.

import { getPublicBackendUrl } from './publicBackendUrl.js';

const getFrontendUrl = (): string => getPublicBackendUrl();

const buildCallbackUrl = (
  status: 'success' | 'error',
  extra: Record<string, string | undefined>,
): string => {
  const params = new URLSearchParams({ status });
  for (const [key, value] of Object.entries(extra)) {
    if (value !== undefined && value !== '') params.set(key, value);
  }
  return `${getFrontendUrl()}/auth/callback?${params.toString()}`;
};

export const authSuccessRedirect = (
  extra: Record<string, string | undefined> = {},
): string => buildCallbackUrl('success', extra);

export const authErrorRedirect = (
  message: string,
  extra: Record<string, string | undefined> = {},
): string => buildCallbackUrl('error', { ...extra, message });
