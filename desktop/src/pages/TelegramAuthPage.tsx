/**
 * Telegram link deeplink handler — invisible.
 *
 * The Electron deep-link router navigates here when the OS dispatches
 * `crux://telegram-auth/<token>`. We complete the link against the local
 * backend (using its already-authenticated session), broadcast the result
 * via a window event, then send the user back to `/` so the existing
 * WorkspaceProvider-scoped toast can render the confirmation.
 *
 * Renders nothing on purpose — channel linking is a background event, not
 * a destination, so the user's current screen shouldn't be replaced with a
 * full-page success card. The toast is delivered by AppShell in App.tsx.
 */

import { useEffect, useRef, memo } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { getSession } from '../api/authApi';
import { channelsApi } from '../api/channelsClient';
import { extractErrorMessage } from '../utils/errors';

export const TELEGRAM_LINK_RESULT_EVENT = 'crux:telegram-link-result';

export interface TelegramLinkResultDetail {
  success: boolean;
  displayName?: string;
  message?: string;
}

const TelegramAuthPage = () => {
  const { token } = useParams<{ token: string }>();
  const navigate = useNavigate();
  const calledRef = useRef(false);

  useEffect(() => {
    if (calledRef.current) return;
    calledRef.current = true;

    const dispatchResult = (detail: TelegramLinkResultDetail) => {
      window.dispatchEvent(new CustomEvent(TELEGRAM_LINK_RESULT_EVENT, { detail }));
    };

    const run = async () => {
      if (!token) {
        dispatchResult({ success: false, message: 'No link token provided.' });
        navigate('/', { replace: true });
        return;
      }

      const session = await getSession();
      if (!session) {
        // Cold-start case: deeplink fired before the user signed in. Stash
        // the redirect so login can resume the flow.
        sessionStorage.setItem('telegram_auth_redirect', `/telegram-auth/${token}`);
        navigate('/auth/login', { replace: true });
        return;
      }

      try {
        const { data } = await channelsApi.get('/channels/telegram/auth', {
          params: { token },
        });
        dispatchResult({ success: true, displayName: data.telegramDisplayName || '' });
      } catch (err: unknown) {
        dispatchResult({
          success: false,
          message: extractErrorMessage(err, 'Failed to link Telegram account.'),
        });
      } finally {
        navigate('/', { replace: true });
      }
    };

    run();
  }, [token, navigate]);

  return null;
};

export default memo(TelegramAuthPage);
