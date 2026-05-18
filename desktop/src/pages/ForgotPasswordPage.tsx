import { useState, useCallback, useEffect, memo } from 'react';
import { useNavigate } from 'react-router-dom';
import TitleBar from '../components/TitleBar';
import useIsMobile from '../hooks/useIsMobile';
import logoWhite from '../assets/logo-white.svg';
import emailIcon from '../assets/email.svg';
import passwordIcon from '../assets/password.svg';
import openEye from '../assets/open-eye.svg';
import closedEye from '../assets/closed-eye.svg';
import { requestPasswordReset, verifyOtp, resetPassword } from '../api/authApi';
import { extractErrorMessage } from '../utils/errors';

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

type Step = 'email' | 'otp' | 'reset';

interface PasswordRule {
  label: string;
  test: (p: string) => boolean;
}

const passwordRules: PasswordRule[] = [
  { label: 'At least 8 characters', test: (p) => p.length >= 8 },
  { label: 'One uppercase letter', test: (p) => /[A-Z]/.test(p) },
  { label: 'One lowercase letter', test: (p) => /[a-z]/.test(p) },
  { label: 'One number', test: (p) => /[0-9]/.test(p) },
  { label: 'One special character', test: (p) => /[!@#$%^&*()_+\-=\[\]{}|;:',.<>?/`~"\\]/.test(p) },
];

const ForgotPasswordPage = () => {
  const navigate = useNavigate();
  const isMobile = useIsMobile();

  const [step, setStep] = useState<Step>('email');
  const [email, setEmail] = useState('');
  const [otp, setOtp] = useState('');
  const [resetToken, setResetToken] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showRules, setShowRules] = useState(false);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [success, setSuccess] = useState(false);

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

  const clearError = () => setError('');

  const allRulesPass = passwordRules.every((r) => r.test(newPassword));

  const handleRequestOtp = useCallback(async (e: React.FormEvent) => {
    e.preventDefault();
    clearError();
    setLoading(true);
    try {
      await requestPasswordReset(email);
      setStep('otp');
    } catch (err: unknown) {
      setError(extractErrorMessage(err, 'Failed to send reset code'));
    } finally {
      setLoading(false);
    }
  }, [email]);

  const handleVerifyOtp = useCallback(async (e: React.FormEvent) => {
    e.preventDefault();
    clearError();
    setLoading(true);
    try {
      const { resetToken: token } = await verifyOtp(email, otp);
      setResetToken(token);
      setStep('reset');
    } catch (err: unknown) {
      setError(extractErrorMessage(err, 'Invalid verification code'));
    } finally {
      setLoading(false);
    }
  }, [email, otp]);

  const handleResetPassword = useCallback(async (e: React.FormEvent) => {
    e.preventDefault();
    clearError();

    if (!allRulesPass) {
      setShowRules(true);
      setError('Password does not meet requirements');
      return;
    }
    if (newPassword !== confirmPassword) {
      setError('Passwords do not match');
      return;
    }

    setLoading(true);
    try {
      await resetPassword(email, resetToken, newPassword);
      setSuccess(true);
      setTimeout(() => navigate('/auth/login', { replace: true }), 2000);
    } catch (err: unknown) {
      setError(extractErrorMessage(err, 'Failed to reset password'));
    } finally {
      setLoading(false);
    }
  }, [email, resetToken, newPassword, confirmPassword, allRulesPass, navigate]);

  const inputBase =
    'w-full pl-12 py-3.5 rounded-xl border bg-white text-sm text-black font-family-satoshi placeholder:text-[#525252] outline-none transition-colors shadow-[0px_2px_6px_0px_rgba(0,0,0,0.06)]';
  const borderNormal = 'border-[#C0B6B6] focus:border-[#999]';
  const borderError = 'border-red-400';

  const stepTitles: Record<Step, string> = {
    email: 'Forgot Password',
    otp: 'Enter Code',
    reset: 'New Password',
  };
  const stepDescriptions: Record<Step, string> = {
    email: 'Enter your email and we\'ll send you a verification code',
    otp: `We sent a 6-digit code to ${email}`,
    reset: 'Set a new password for your account',
  };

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
              Remember your password?{' '}
              <button
                onClick={() => navigate('/auth/login')}
                className="text-black font-semibold cursor-pointer hover:underline"
              >
                Sign in
              </button>
            </span>
          </div>

          <div className="w-full max-w-md">
            <h1 className={`font-bold text-black mb-3 font-family-satoshi ${isMobile ? 'text-3xl' : 'text-5xl'}`}>
              {stepTitles[step]}
            </h1>
            <p className="text-sm text-[#525252] mb-8 font-family-satoshi">
              {stepDescriptions[step]}
            </p>

            {/* Step indicators */}
            <div className="flex gap-2 mb-8">
              {(['email', 'otp', 'reset'] as Step[]).map((s, i) => (
                <div
                  key={s}
                  className={`h-1 flex-1 rounded-full transition-colors ${
                    i <= ['email', 'otp', 'reset'].indexOf(step) ? 'bg-black' : 'bg-[#e0dcd6]'
                  }`}
                />
              ))}
            </div>

            {success ? (
              <div className="text-center py-8">
                <div className="w-16 h-16 rounded-full bg-green-100 flex items-center justify-center mx-auto mb-4">
                  <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="#22c55e" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M20 6L9 17l-5-5" />
                  </svg>
                </div>
                <p className="text-lg font-semibold text-black font-family-satoshi mb-2">Password Reset!</p>
                <p className="text-sm text-[#525252] font-family-satoshi">Redirecting to sign in...</p>
              </div>
            ) : (
              <>
                {/* ── Step 1: Email ── */}
                {step === 'email' && (
                  <form onSubmit={handleRequestOtp} className="flex flex-col w-full">
                    <div className="relative mb-4">
                      <img src={emailIcon} alt="" className="absolute left-4 top-1/2 -translate-y-1/2 w-5 h-5 opacity-40" />
                      <input
                        type="email"
                        placeholder="Enter your email"
                        value={email}
                        onChange={(e) => { setEmail(e.target.value); clearError(); }}
                        required
                        autoFocus
                        className={`${inputBase} pr-4 ${error ? borderError : borderNormal}`}
                      />
                    </div>

                    {error && <p className="text-red-500 text-xs font-family-satoshi mb-3 -mt-2">{error}</p>}

                    <button
                      type="submit"
                      disabled={loading}
                      className="w-full py-3.5 rounded-xl bg-black text-white text-sm font-semibold font-family-satoshi cursor-pointer hover:opacity-90 transition-opacity disabled:opacity-50"
                    >
                      {loading ? 'Sending...' : 'Send Reset Code'}
                    </button>
                  </form>
                )}

                {/* ── Step 2: OTP ── */}
                {step === 'otp' && (
                  <form onSubmit={handleVerifyOtp} className="flex flex-col w-full">
                    <div className="flex justify-center gap-3 mb-6">
                      {Array.from({ length: 6 }).map((_, i) => (
                        <input
                          key={i}
                          type="text"
                          inputMode="numeric"
                          maxLength={1}
                          value={otp[i] || ''}
                          autoFocus={i === 0}
                          onChange={(e) => {
                            const val = e.target.value.replace(/\D/, '');
                            const newOtp = otp.split('');
                            newOtp[i] = val;
                            setOtp(newOtp.join(''));
                            clearError();
                            // Auto-focus next input
                            if (val && i < 5) {
                              const next = e.target.parentElement?.children[i + 1] as HTMLInputElement;
                              next?.focus();
                            }
                          }}
                          onKeyDown={(e) => {
                            // Backspace: clear and move to previous
                            if (e.key === 'Backspace' && !otp[i] && i > 0) {
                              const prev = (e.target as HTMLElement).parentElement?.children[i - 1] as HTMLInputElement;
                              prev?.focus();
                            }
                          }}
                          onPaste={(e) => {
                            e.preventDefault();
                            const pasted = e.clipboardData.getData('text').replace(/\D/g, '').slice(0, 6);
                            setOtp(pasted);
                            clearError();
                            // Focus the last filled input or the next empty one
                            const targetIdx = Math.min(pasted.length, 5);
                            const target = (e.target as HTMLElement).parentElement?.children[targetIdx] as HTMLInputElement;
                            target?.focus();
                          }}
                          className={`w-12 h-14 text-center text-xl font-semibold rounded-xl border bg-white text-black font-family-satoshi outline-none transition-colors shadow-[0px_2px_6px_0px_rgba(0,0,0,0.06)] ${
                            error ? borderError : 'border-light-sidebar-stroke focus:border-[#999]'
                          }`}
                        />
                      ))}
                    </div>

                    {error && <p className="text-red-500 text-xs font-family-satoshi mb-3 text-center">{error}</p>}

                    <button
                      type="submit"
                      disabled={loading || otp.length < 6}
                      className="w-full py-3.5 rounded-xl bg-black text-white text-sm font-semibold font-family-satoshi cursor-pointer hover:opacity-90 transition-opacity disabled:opacity-50"
                    >
                      {loading ? 'Verifying...' : 'Verify Code'}
                    </button>

                    <button
                      type="button"
                      onClick={() => { setOtp(''); setStep('email'); clearError(); }}
                      className="mt-3 text-sm text-[#525252] font-family-satoshi cursor-pointer hover:text-black transition-colors"
                    >
                      Didn't receive the code? Try again
                    </button>
                  </form>
                )}

                {/* ── Step 3: New Password ── */}
                {step === 'reset' && (
                  <form onSubmit={handleResetPassword} className="flex flex-col w-full">
                    <div className="mb-4">
                      <div className="relative">
                        <img src={passwordIcon} alt="" className="absolute left-4 top-1/2 -translate-y-1/2 w-5.5 h-5.5 opacity-40" />
                        <input
                          type={showPassword ? 'text' : 'password'}
                          placeholder="New password"
                          value={newPassword}
                          onChange={(e) => { setNewPassword(e.target.value); clearError(); setShowRules(true); }}
                          required
                          autoFocus
                          className={`${inputBase} pr-11 ${error && !error.includes('match') ? borderError : borderNormal}`}
                        />
                        {newPassword.length > 0 && (
                          <button
                            type="button"
                            onClick={() => setShowPassword(!showPassword)}
                            className="absolute right-3 top-1/2 -translate-y-1/2 cursor-pointer opacity-40 hover:opacity-70 transition-opacity"
                          >
                            <img src={showPassword ? openEye : closedEye} alt="Toggle password" className="w-5 h-5" />
                          </button>
                        )}
                      </div>

                      {showRules && newPassword.length > 0 && (
                        <div className="flex flex-col gap-1 mt-2">
                          {passwordRules.map((rule) => {
                            const passes = rule.test(newPassword);
                            return (
                              <div key={rule.label} className="flex items-center gap-1.5">
                                {passes ? (
                                  <svg width="12" height="12" viewBox="0 0 12 12" fill="none">
                                    <circle cx="6" cy="6" r="6" fill="#22c55e" />
                                    <path d="M3.5 6L5.5 8L8.5 4.5" stroke="white" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" />
                                  </svg>
                                ) : (
                                  <svg width="12" height="12" viewBox="0 0 12 12" fill="none">
                                    <circle cx="6" cy="6" r="6" fill="#ef4444" />
                                    <path d="M4 4L8 8M8 4L4 8" stroke="white" strokeWidth="1.2" strokeLinecap="round" />
                                  </svg>
                                )}
                                <span className={`text-xs font-family-satoshi ${passes ? 'text-green-600' : 'text-red-500'}`}>
                                  {rule.label}
                                </span>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>

                    <div className="relative mb-4">
                      <img src={passwordIcon} alt="" className="absolute left-4 top-1/2 -translate-y-1/2 w-5.5 h-5.5 opacity-40" />
                      <input
                        type={showPassword ? 'text' : 'password'}
                        placeholder="Confirm password"
                        value={confirmPassword}
                        onChange={(e) => { setConfirmPassword(e.target.value); clearError(); }}
                        required
                        className={`${inputBase} pr-4 ${error?.includes('match') ? borderError : borderNormal}`}
                      />
                    </div>

                    {error && <p className="text-red-500 text-xs font-family-satoshi mb-3 -mt-2">{error}</p>}

                    <button
                      type="submit"
                      disabled={loading}
                      className="w-full py-3.5 rounded-xl bg-black text-white text-sm font-semibold font-family-satoshi cursor-pointer hover:opacity-90 transition-opacity disabled:opacity-50"
                    >
                      {loading ? 'Resetting...' : 'Reset Password'}
                    </button>
                  </form>
                )}
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

export default memo(ForgotPasswordPage);
