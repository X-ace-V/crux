// pages/TelegramAuthPage.tsx

import { useEffect, useRef, useState } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { getSession } from '../api/authApi';

const API_URL = 'http://localhost:3000/api';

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

    // Guard against React strict mode double-mount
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
        const res = await fetch(`${API_URL}/channels/telegram/auth?token=${encodeURIComponent(token)}`, {
          credentials: 'include',
        });

        if (!res.ok) {
          const data = await res.json().catch(() => ({}));
          setErrorMessage(data.error || 'Failed to link account.');
          setState('error');
          return;
        }

        const data = await res.json();
        setDisplayName(data.telegramDisplayName || '');
        setBotUsername(data.botUsername || '');
        setState('success');
      } catch {
        setErrorMessage('Network error. Please try again.');
        setState('error');
      }
    };

    linkAccount();
  }, [token, navigate]);

  const telegramLink = botUsername ? `https://t.me/${botUsername}` : '';

  return (
    <div className="flex items-center justify-center h-screen w-screen bg-[#FAF9F5] font-family-satoshi">
      <div className="w-full max-w-md p-8 text-center">
        {state === 'checking' && (
          <p className="text-lg text-[#525252]">Checking authentication...</p>
        )}

        {state === 'linking' && (
          <p className="text-lg text-[#525252]">Linking your Telegram account...</p>
        )}

        {state === 'success' && (
          <div>
            <div className="text-5xl mb-4">&#x2705;</div>
            <h1 className="text-3xl font-bold text-black mb-4">Telegram Linked!</h1>
            <p className="text-[#525252] mb-2">
              {displayName
                ? `Your account "${displayName}" is now connected.`
                : 'Your Telegram account is now connected.'}
            </p>
            <p className="text-[#525252] mb-8">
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
          </div>
        )}

        {state === 'error' && (
          <div>
            <div className="text-5xl mb-4">&#x274C;</div>
            <h1 className="text-3xl font-bold text-black mb-4">Link Failed</h1>
            <p className="text-red-600 mb-8">{errorMessage}</p>
            <button
              onClick={() => navigate('/', { replace: true })}
              className="px-6 py-3 bg-black text-white rounded-lg font-semibold hover:bg-black/80 transition-colors cursor-pointer"
            >
              Go to Dashboard
            </button>
          </div>
        )}
      </div>
    </div>
  );
};

export default TelegramAuthPage;
