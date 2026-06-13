/**
 * Login / Signup page — left panel shows an animated dithered field; right
 * panel renders the auth form. Mobile hides the left panel.
 */

import { useCallback, useRef, memo} from 'react';
import { useNavigate } from 'react-router-dom';
import LoginForm from '../components/auth/LoginForm';
import SignupForm from '../components/auth/SignupForm';
import TitleBar from '../components/TitleBar';
import useIsMobile from '../hooks/useIsMobile';
import AuthVisualPanel from '../components/auth/AuthVisualPanel';

interface AuthPageProps {
  mode: 'login' | 'signup';
}

const AuthPage = ({ mode }: AuthPageProps) => {
  const navigate = useNavigate();
  const successNavigated = useRef(false);
  const isMobile = useIsMobile();

  const handleSuccess = useCallback(() => {
    successNavigated.current = true;
    setTimeout(() => {
      if (successNavigated.current) {
        const telegramRedirect = sessionStorage.getItem('telegram_auth_redirect');
        if (telegramRedirect) {
          sessionStorage.removeItem('telegram_auth_redirect');
          navigate(telegramRedirect, { replace: true });
        } else {
          navigate('/', { replace: true });
        }
      }
    }, 1500);
  }, [navigate]);

  const handleFail = useCallback(() => {}, []);

  return (
    <div className="auth-page flex flex-col h-screen w-screen font-family-satoshi bg-[#FAF9F5]">
      <TitleBar showTabs={false} forceLight />
      <div className="flex flex-1 overflow-hidden">
        {!isMobile && (
          <div className="p-4 shrink-0 w-[42%]">
            <AuthVisualPanel />
          </div>
        )}

        <div className={`flex-1 relative flex items-center justify-center overflow-y-auto ${isMobile ? 'px-5 py-8' : 'px-8'}`}>
          <div className={`absolute ${isMobile ? 'top-4 right-5' : 'top-5 right-8'}`}>
            <span className="text-sm text-[#525252] font-family-satoshi">
              {mode === 'login' ? "Don't have an account? " : 'Already have an account? '}
              <button
                onClick={() => navigate(mode === 'login' ? '/auth/signup' : '/auth/login')}
                className="text-black font-semibold cursor-pointer hover:underline"
              >
                {mode === 'login' ? 'Sign up' : 'Sign in'}
              </button>
            </span>
          </div>

          <div className="w-full max-w-md">
            <h1 className={`font-bold text-black mb-6 font-family-satoshi ${isMobile ? 'text-3xl' : 'text-5xl'}`}>
              {mode === 'login' ? 'Sign In' : 'Sign Up'}
            </h1>
            <p className="text-sm text-black mb-8 font-family-satoshi">
              {mode === 'login' ? 'Sign in with Open account' : 'Create a new account'}
            </p>

            {mode === 'login' ? (
              <LoginForm onSuccess={handleSuccess} onFail={handleFail} />
            ) : (
              <SignupForm onSuccess={handleSuccess} onFail={handleFail} />
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

export default memo(AuthPage);
