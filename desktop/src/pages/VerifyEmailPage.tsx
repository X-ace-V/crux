/**
 * Full-page "verify your email" screen — shown when a user tries to sign in
 * with an unverified email address. Same layout as ForgotPasswordPage.
 */

import { useState, useEffect, useCallback, memo } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import TitleBar from '../components/TitleBar';
import useIsMobile from '../hooks/useIsMobile';
import logoWhite from '../assets/logo-white.svg';
import { resendVerification } from '../api/authApi';

import gifFire from '../assets/Gifs/motioned-fire.gif';
import gifWheel from '../assets/Gifs/motioned-wheel.gif';
import gifScroll from '../assets/Gifs/motioned-scroll.gif';
import gifLightBulb from '../assets/Gifs/motioned-light-bulb.gif';
import gifRocket from '../assets/Gifs/motioned-rocket.gif';
import gifComputer from '../assets/Gifs/motioned-computer.gif';
import gifChip from '../assets/Gifs/motioned-chip.gif';
import gifMobile from '../assets/Gifs/motioned-mobile.gif';
import gifAI from '../assets/Gifs/motioned-ai.gif';

const timeline = [
  { gif: gifFire, era: 'Dawn of Man' },
  { gif: gifWheel, era: 'Rise of Civilization' },
  { gif: gifScroll, era: 'Rise of Script' },
  { gif: gifLightBulb, era: 'Age of Light' },
  { gif: gifRocket, era: 'Age of Exploration' },
  { gif: gifComputer, era: 'Digital Revolution' },
  { gif: gifChip, era: 'Silicon Age' },
  { gif: gifMobile, era: 'Connected World' },
  { gif: gifAI, era: 'Age of Intelligence' },
];

const Typewriter = ({ text, speed = 60 }: { text: string; speed?: number }) => {
  const [displayed, setDisplayed] = useState('');

  useEffect(() => {
    setDisplayed('');
    let i = 0;
    const interval = setInterval(() => {
      i++;
      setDisplayed(text.slice(0, i));
      if (i >= text.length) clearInterval(interval);
    }, speed);
    return () => clearInterval(interval);
  }, [text, speed]);

  return <span>{displayed}</span>;
};

const RESEND_COOLDOWN_SECONDS = 60;

const VerifyEmailPage = () => {
  const navigate = useNavigate();
  const location = useLocation();
  const isMobile = useIsMobile();

  const email = (location.state as any)?.email || '';

  const [resendCooldown, setResendCooldown] = useState(0);
  const [resendLoading, setResendLoading] = useState(false);
  const [resendSuccess, setResendSuccess] = useState(false);

  const [gifIndex, setGifIndex] = useState(0);
  const [gifPhase, setGifPhase] = useState<'visible' | 'out' | 'in'>('visible');

  useEffect(() => {
    timeline.forEach(({ gif }) => {
      const img = new Image();
      img.src = gif;
    });
  }, []);

  useEffect(() => {
    if (gifPhase === 'visible') {
      const t = setTimeout(() => setGifPhase('out'), 4000);
      return () => clearTimeout(t);
    }
    if (gifPhase === 'out') {
      const t = setTimeout(() => {
        setGifIndex((prev) => (prev + 1) % timeline.length);
        setGifPhase('in');
      }, 600);
      return () => clearTimeout(t);
    }
    if (gifPhase === 'in') {
      const t = setTimeout(() => setGifPhase('visible'), 600);
      return () => clearTimeout(t);
    }
  }, [gifPhase]);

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
            <div className="auth-visual-panel relative h-full bg-[#141414] rounded-3xl flex flex-col items-center justify-center overflow-hidden">
              <img src={logoWhite} alt="Crux" className="absolute top-6 left-6 h-7" />

              <div
                className="text-white/70 text-sm tracking-widest font-family-satoshi mb-6 h-5 transition-opacity duration-600 ease-in-out"
                style={{ opacity: gifPhase === 'out' ? 0 : 1 }}
              >
                <Typewriter key={gifIndex} text={timeline[gifIndex].era} speed={50} />
              </div>

              <div className="relative w-52 h-52">
                <img
                  src={timeline[gifIndex].gif}
                  alt=""
                  className="w-full h-full object-contain transition-opacity duration-600 ease-in-out"
                  style={{ opacity: gifPhase === 'out' ? 0 : 1 }}
                />
              </div>

              <p className="text-white text-sm mt-8 tracking-wider font-family-satoshi">
                ~ 𒊕 𒂔 𒄑𒉋
              </p>
            </div>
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
                  ? 'Sending...'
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
