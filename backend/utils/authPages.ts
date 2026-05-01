// utils/authPages.ts
// Redirect helpers for OAuth/authorization callbacks. Every flow (Discord,
// GitHub, Notion, Telegram, email-verify, ...) lands the user on the same
// /auth/callback page so the success/error UX is consistent across providers.

import { getFrontendBaseUrl } from './corsOrigins.js';

const getFrontendUrl = (): string => getFrontendBaseUrl();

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
