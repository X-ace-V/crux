/**
 * Auth callback landing page — the backend redirects here after authorization.
 * For OAuth: shows success/error and auto-closes the popup window.
 * For email verification: shows success/error and redirects to login.
 */

import { useSearchParams, useNavigate } from 'react-router-dom';
import logoBlack from '../assets/logo-black.svg';
import { useEffect, memo } from 'react';

const AuthCallbackPage = () => {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const status = params.get('status') || 'success';
  const message = params.get('message');
  const type = params.get('type');
  const isSuccess = status === 'success';
  const isEmailVerify = type === 'email-verify';

  useEffect(() => {
    if (isEmailVerify) {
      // Email verification — redirect to login after a short delay
      const timeout = setTimeout(() => navigate('/auth/login', { replace: true }), 2000);
      return () => clearTimeout(timeout);
    }
    // OAuth popup — auto-close
    const timeout = setTimeout(() => window.close(), isSuccess ? 1500 : 3000);
    return () => clearTimeout(timeout);
  }, [isSuccess, isEmailVerify, navigate]);

  const heading = isEmailVerify
    ? (isSuccess ? 'Email Verified' : 'Verification Failed')
    : (isSuccess ? 'Authorization Successful' : 'Authorization Failed');

  const subtitle = message
    || (isEmailVerify
      ? (isSuccess
        ? 'Your email has been verified. Redirecting to sign in...'
        : 'The verification link is invalid or expired. Please request a new one.')
      : (isSuccess
        ? 'You can close this window and return to Crux app.'
        : 'Something went wrong. Please try again.'));

  return (
    <div className="flex flex-col min-h-screen bg-[#FAF9F5] font-family-satoshi">
      <div className="p-6">
        <img src={logoBlack} alt="Crux" className="h-11" />
      </div>
      <div className="flex-1 flex flex-col items-center justify-center pb-20">
        <h1 className="text-[34px] font-black text-[#1A1A1A] mb-2 text-center">
          {heading}
        </h1>
        <p className="text-[15px] text-[#6B6B6B] text-center">
          {subtitle}
        </p>
      </div>
    </div>
  );
};

export default memo(AuthCallbackPage);
