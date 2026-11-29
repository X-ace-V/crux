/**
 * Full-page "verify your email" screen — shown when a user tries to sign in
 * with an unverified email address. Same layout as ForgotPasswordPage.
 */

import { useState, useEffect, useCallback, memo } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import TitleBar from '../components/TitleBar';
import useIsMobile from '../hooks/useIsMobile';
import AuthVisualPanel from '../components/auth/AuthVisualPanel';
import { resendVerification } from '../api/authApi';

const RESEND_COOLDOWN_SECONDS = 60;

const VerifyEmailPage = () => {
  const navigate = useNavigate();
  const location = useLocation();
  const isMobile = useIsMobile();

  const email = (location.state as any)?.email || '';

  const [resendCooldown, setResendCooldown] = useState(0);
  const [resendLoading, setResendLoading] = useState(false);
  const [resendSuccess, setResendSuccess] = useState(false);

  useEffect(() => {
    if (resendCooldown <= 0) return;
    const timer = setInterval(() => setResendCooldown((prev) => prev - 1), 1000);
    return () => clearInterval(timer);
  }, [resendCooldown]);

  // No email means the user navigated here directly — send them back
  useEffect(() => {
    if (!email) navigate('/auth/login', { replace: true });
  }, [email, navigate]);

  const handleResend = useCallback(async () => {
    if (resendCooldown > 0 || resendLoading) return;
    setResendLoading(true);
    setResendSuccess(false);
    try {
      await resendVerification(email);
      setResendCooldown(RESEND_COOLDOWN_SECONDS);
      setResendSuccess(true);
    } catch {
      // Silently fail — generic backend response prevents enumeration
    } finally {
      setResendLoading(false);
    }
  }, [email, resendCooldown, resendLoading]);

  if (!email) return null;

  return (
    <div className="auth-page flex flex-col h-screen w-screen font-family-satoshi bg-[#FAF9F5]">
      <TitleBar showTabs={false} />
      <div className="flex flex-1 overflow-hidden">
        {!isMobile && (
          <div className="p-4 shrink-0 w-[42%]">
            <AuthVisualPanel />
          </div>
        )}

        <div className={`flex-1 relative flex items-center justify-center overflow-y-auto ${isMobile ? 'px-5 py-8' : 'px-8'}`}>
          <div className={`absolute ${isMobile ? 'top-4 right-5' : 'top-5 right-8'}`}>
            <span className="text-sm text-[#525252] font-family-satoshi">
              Already verified?{' '}
              <button
                onClick={() => navigate('/auth/login')}
                className="text-black font-semibold cursor-pointer hover:underline"
              >
                Sign in
              </button>
            </span>
          </div>

          <div className="w-full max-w-md">
            <div className="flex flex-col items-center text-center">
              <div className="w-16 h-16 rounded-full bg-[#F0EDE8] flex items-center justify-center mb-6">
                <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="#141414" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                  <rect x="2" y="4" width="20" height="16" rx="2" />
                  <path d="M22 4L12 13L2 4" />
                </svg>
              </div>

              <h1 className={`font-bold text-black mb-3 font-family-satoshi ${isMobile ? 'text-3xl' : 'text-5xl'}`}>
                Verify Your Email
              </h1>
              <p className="text-sm text-[#525252] font-family-satoshi mb-2">
                We've sent a verification code to
              </p>
              <p className="text-sm font-semibold text-black font-family-satoshi mb-6">
                {email}
              </p>
              <p className="text-xs text-[#8A8A8A] font-family-satoshi mb-8 max-w-xs">
                Start signup again and enter the latest code to verify your account.
              </p>

              {resendSuccess && resendCooldown > 0 && (
                <p className="text-xs text-green-600 font-family-satoshi mb-4">
                  Verification code sent!
                </p>
              )}

              <button
                type="button"
                onClick={handleResend}
                disabled={resendCooldown > 0 || resendLoading}
                className="w-full max-w-xs py-3.5 rounded-xl bg-black text-white text-sm font-semibold font-family-satoshi cursor-pointer hover:opacity-90 transition-opacity disabled:opacity-50"
              >
                {resendLoading
                  ? <span className="shimmer-on-dark">Sending</span>
                  : resendCooldown > 0
                    ? `Resend in ${resendCooldown}s`
                    : 'Resend Verification Code'}
              </button>

              <button
                type="button"
                onClick={() => navigate('/auth/login')}
                className="mt-4 text-sm text-[#525252] font-family-satoshi cursor-pointer hover:text-black transition-colors"
              >
                Back to Sign In
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

export default memo(VerifyEmailPage);
