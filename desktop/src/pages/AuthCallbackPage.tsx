/**
 * Auth callback landing page — the backend redirects here after authorization.
 * For OAuth: shows success/error and auto-closes the popup window.
 * For email verification:
 *   - Inside Electron, jumps straight to the set-password form.
 *   - In an external browser (the common Gmail-click case), fires the
 *     `crux://set-password?token=…` deep link so the user completes signup
 *     inside the installed Crux app rather than the browser tab.
 */

import { useSearchParams, useNavigate } from 'react-router-dom';
import logoBlack from '../assets/logo-black.svg';
import { useEffect, memo } from 'react';

const buildDeepLink = (token: string) =>
  `crux://set-password?token=${encodeURIComponent(token)}`;

const AuthCallbackPage = () => {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const status = params.get('status') || 'success';
  const message = params.get('message');
  const type = params.get('type');
  const token = params.get('token');
  const isSuccess = status === 'success';
  const isEmailVerify = type === 'email-verify';
  const isSignupContinue = type === 'signup-continue';

  const isElectron = typeof window !== 'undefined' && Boolean((window as any).electronAPI);

  useEffect(() => {
    if (isSignupContinue) {
      if (isSuccess && token) {
        // Electron: stay in-app, jump straight to the set-password form.
        if (isElectron) {
          const timeout = setTimeout(
            () => navigate(`/auth/set-password?token=${token}`, { replace: true }),
            1200
          );
          return () => clearTimeout(timeout);
        }
        // Browser: hand off to the installed Crux app via the custom protocol.
        // Using window.location (not an anchor click) triggers the OS handler
        // without any user gesture — works on Chrome/Safari/Firefox.
        window.location.href = buildDeepLink(token);
        return;
      }
      // Failure — nudge the user back to signup.
      const timeout = setTimeout(() => navigate('/auth/signup', { replace: true }), 2500);
      return () => clearTimeout(timeout);
    }

    // Legacy email-verify flow
    if (isEmailVerify) {
      const timeout = setTimeout(() => navigate('/auth/login', { replace: true }), 2000);
      return () => clearTimeout(timeout);
    }

    // OAuth popup — auto-close
    const timeout = setTimeout(() => window.close(), isSuccess ? 1500 : 3000);
    return () => clearTimeout(timeout);
  }, [isSuccess, isEmailVerify, isSignupContinue, token, navigate, isElectron]);

  const openAppManually = () => {
    if (token) window.location.href = buildDeepLink(token);
  };

  const heading = isSignupContinue
    ? (isSuccess ? 'Email Verified' : 'Verification Failed')
    : isEmailVerify
      ? (isSuccess ? 'Email Verified' : 'Verification Failed')
      : (isSuccess ? 'Authorization Successful' : 'Authorization Failed');

  const subtitle = message
    || (isSignupContinue
      ? (isSuccess
        ? (isElectron ? 'Taking you to set your password' : 'Opening the Crux app to finish your signup')
        : 'The verification link is invalid or expired. Please sign up again.')
      : isEmailVerify
        ? (isSuccess
          ? 'Your email has been verified. Redirecting to sign in'
          : 'The verification link is invalid or expired. Please request a new one.')
        : (isSuccess
          ? 'You can close this window and return to Crux app.'
          : 'Something went wrong. Please try again.'));

  // The redirect/"taking you" messages are transient loading states — shimmer
  // them instead of a spinner. Terminal messages (errors, "you can close this
  // window") stay static.
  const isProgress = !message && isSuccess && (isSignupContinue || isEmailVerify);

  const showOpenAppFallback = isSignupContinue && isSuccess && token && !isElectron;

  return (
    <div className="flex flex-col min-h-screen bg-[#FAF9F5] font-family-satoshi">
      <div className="p-6">
        <img src={logoBlack} alt="Crux" className="h-11" />
      </div>
      <div className="flex-1 flex flex-col items-center justify-center pb-20">
        <h1 className="text-[34px] font-black text-[#1A1A1A] mb-2 text-center">
          {heading}
        </h1>
        <p className="text-[15px] text-[#6B6B6B] text-center max-w-md">
          {isProgress ? <span className="shimmer-muted">{subtitle}</span> : subtitle}
        </p>
        {showOpenAppFallback && (
          <>
            <button
              type="button"
              onClick={openAppManually}
              className="mt-8 py-3 px-6 rounded-xl bg-black text-white text-sm font-semibold cursor-pointer hover:opacity-90 transition-opacity"
            >
              Open Crux App
            </button>
            <p className="mt-3 text-xs text-[#8A8A8A] text-center max-w-xs">
              If nothing happens, make sure the Crux app is installed, then click the button above.
            </p>
          </>
        )}
      </div>
    </div>
  );
};

export default memo(AuthCallbackPage);
