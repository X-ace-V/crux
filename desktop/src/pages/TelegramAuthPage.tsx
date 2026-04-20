/**
 * Telegram account linking page — opened via a unique token URL.
 * Verifies the user is logged in, links the Telegram account, then shows next steps.
 */

import { useEffect, useRef, useState, memo} from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { getSession } from '../api/authApi';
import { channelsApi } from '../api/channelsClient';
import { extractErrorMessage } from '../utils/errors';
import logoBlack from '../assets/logo-black.svg';

type AuthState = 'checking' | 'linking' | 'success' | 'error';

const TelegramAuthPage = () => {
  const { token } = useParams<{ token: string }>();
  const navigate = useNavigate();
  const [state, setState] = useState<AuthState>('checking');
  const [errorMessage, setErrorMessage] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [botUsername, setBotUsername] = useState('');
  const calledRef = useRef(false);

  useEffect(() => {
    if (!token) {
      setState('error');
      setErrorMessage('No token provided.');
      return;
    }

    if (calledRef.current) return;
    calledRef.current = true;

    const linkAccount = async () => {
      const session = await getSession();
      if (!session) {
        sessionStorage.setItem('telegram_auth_redirect', `/telegram-auth/${token}`);
        navigate('/auth/login', { replace: true });
        return;
      }

      setState('linking');
      try {
        const { data } = await channelsApi.get('/channels/telegram/auth', {
          params: { token },
        });
        setDisplayName(data.telegramDisplayName || '');
        setBotUsername(data.botUsername || '');
        setState('success');
      } catch (err: unknown) {
        setErrorMessage(extractErrorMessage(err, 'Failed to link account.'));
        setState('error');
      }
    };

    linkAccount();
  }, [token, navigate]);

  const telegramLink = botUsername ? `https://t.me/${botUsername}` : '';

  return (
    <div className="flex flex-col min-h-screen bg-[#FAF9F5] font-family-satoshi">
      <div className="p-6">
        <img src={logoBlack} alt="Crux" className="h-11" />
      </div>
      <div className="flex-1 flex flex-col items-center justify-center pb-20">
        {(state === 'checking' || state === 'linking') && (
          <p className="text-[15px] text-[#6B6B6B]">
            {state === 'checking' ? 'Checking authentication...' : 'Linking your Telegram account...'}
          </p>
        )}

        {state === 'success' && (
          <>
            <h1 className="text-[34px] font-black text-[#1A1A1A] mb-2 text-center">
              Telegram Linked!
            </h1>
            <p className="text-[15px] text-[#6B6B6B] text-center mb-1">
              {displayName
                ? `Your account "${displayName}" is now connected.`
                : 'Your Telegram account is now connected.'}
            </p>
            <p className="text-[15px] text-[#6B6B6B] text-center mb-8">
              Go back to Telegram and start chatting.
            </p>
            <div className="flex flex-col gap-3 items-center">
              {telegramLink && (
                <a
                  href={telegramLink}
                  className="px-6 py-3 bg-[#229ED9] text-white rounded-lg font-semibold hover:bg-[#1a8bc4] transition-colors inline-block"
                >
                  Open Telegram
                </a>
              )}
              <button
                onClick={() => navigate('/', { replace: true })}
                className="px-6 py-3 bg-black text-white rounded-lg font-semibold hover:bg-black/80 transition-colors cursor-pointer"
              >
                Go to Dashboard
              </button>
            </div>
          </>
        )}

        {state === 'error' && (
          <>
            <h1 className="text-[34px] font-black text-[#1A1A1A] mb-2 text-center">
              Authorization Failed
            </h1>
            <p className="text-[15px] text-red-600 text-center mb-8">{errorMessage}</p>
            <button
              onClick={() => navigate('/', { replace: true })}
              className="px-6 py-3 bg-black text-white rounded-lg font-semibold hover:bg-black/80 transition-colors cursor-pointer"
            >
              Go to Dashboard
            </button>
          </>
        )}
      </div>
    </div>
  );
};

export default memo(TelegramAuthPage);
