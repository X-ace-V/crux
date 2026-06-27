import { useState, useEffect, useCallback, useRef, memo } from 'react';
import { useNavigate } from 'react-router-dom';
import { signUp, resendVerification, verifySignupOtp } from '../../api/authApi';
import { extractErrorMessage } from '../../utils/errors';
import { validateEmail } from '../../utils/validateEmail';
import profileIcon from '../../assets/profile-black.svg';
import emailIcon from '../../assets/email.svg';

interface SignupFormProps {
  onSuccess: () => void;
  onFail?: () => void;
}

type ErrorField = 'name' | 'email' | null;

const RESEND_COOLDOWN_SECONDS = 60;
const OTP_LENGTH = 6;
const emptyOtp = () => Array<string>(OTP_LENGTH).fill('');

const SignupForm = ({ onSuccess, onFail }: SignupFormProps) => {
  const navigate = useNavigate();
  const otpInputRefs = useRef<Array<HTMLInputElement | null>>([]);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [otp, setOtp] = useState<string[]>(emptyOtp);
  const [emailSuggestion, setEmailSuggestion] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [errorField, setErrorField] = useState<ErrorField>(null);
  const [loading, setLoading] = useState(false);
  const [verifyLoading, setVerifyLoading] = useState(false);
  const [verificationSent, setVerificationSent] = useState(false);
  const [resendCooldown, setResendCooldown] = useState(0);
  const [resendLoading, setResendLoading] = useState(false);
  const [resendStatus, setResendStatus] = useState<'idle' | 'success' | 'error'>('idle');
  const [resendMessage, setResendMessage] = useState('');

  useEffect(() => {
    if (resendCooldown <= 0) return;
    const timer = setInterval(() => setResendCooldown((prev) => prev - 1), 1000);
    return () => clearInterval(timer);
  }, [resendCooldown]);

  const clearError = () => {
    setError('');
    setErrorField(null);
    setEmailSuggestion(null);
  };

  const applySuggestion = () => {
    if (!emailSuggestion) return;
    setEmail(emailSuggestion);
    clearError();
  };

  const updateOtpAt = (index: number, value: string) => {
    const digit = value.replace(/\D/g, '').slice(-1);
    const nextOtp = [...otp];
    nextOtp[index] = digit;
    setOtp(nextOtp);
    clearError();
    if (digit && index < OTP_LENGTH - 1) {
      otpInputRefs.current[index + 1]?.focus();
    }
  };

  const handleOtpKeyDown = (index: number, e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== 'Backspace') return;
    if (otp[index]) return;
    if (index > 0) {
      e.preventDefault();
      otpInputRefs.current[index - 1]?.focus();
    }
  };

  const handleOtpPaste = (e: React.ClipboardEvent<HTMLInputElement>) => {
    e.preventDefault();
    const pastedOtp = e.clipboardData.getData('text').replace(/\D/g, '').slice(0, OTP_LENGTH);
    if (!pastedOtp) return;
    const nextOtp = emptyOtp();
    pastedOtp.split('').forEach((digit, index) => {
      nextOtp[index] = digit;
    });
    setOtp(nextOtp);
    clearError();
    const focusIndex = Math.min(pastedOtp.length, OTP_LENGTH - 1);
    requestAnimationFrame(() => otpInputRefs.current[focusIndex]?.focus());
  };

  const handleResend = useCallback(async () => {
    if (resendCooldown > 0 || resendLoading) return;
    setResendLoading(true);
    setResendStatus('idle');
    setResendMessage('');
    try {
      await resendVerification(email);
      setResendCooldown(RESEND_COOLDOWN_SECONDS);
      setResendStatus('success');
      setResendMessage('Verification code sent');
    } catch (err: unknown) {
      setResendStatus('error');
      setResendMessage(extractErrorMessage(err, 'Could not resend the verification code'));
    } finally {
      setResendLoading(false);
    }
  }, [email, resendCooldown, resendLoading]);

  const handleVerifyOtp = useCallback(async (e: React.FormEvent) => {
    e.preventDefault();
    clearError();

    const normalizedOtp = otp.join('');
    if (!/^\d{6}$/.test(normalizedOtp)) {
      setError('Enter the 6-digit verification code');
      return;
    }

    setVerifyLoading(true);
    try {
      const { token } = await verifySignupOtp(email, normalizedOtp);
      navigate(`/auth/set-password?token=${encodeURIComponent(token)}`, { replace: true });
    } catch (err: unknown) {
      setError(extractErrorMessage(err, 'Invalid or expired verification code'));
      onFail?.();
    } finally {
      setVerifyLoading(false);
    }
  }, [email, otp, navigate, onFail]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    clearError();

    const emailCheck = validateEmail(email);
    if (!emailCheck.ok) {
      setError(emailCheck.message || 'Please enter a valid email address');
      setErrorField('email');
      setEmailSuggestion(emailCheck.suggestion ?? null);
      onFail?.();
      return;
    }

    setLoading(true);

    try {
      const result = await signUp(name, email);
      if (result.verificationRequired) {
        setVerificationSent(true);
        setOtp(emptyOtp());
        setResendCooldown(RESEND_COOLDOWN_SECONDS);
      } else {
        onSuccess();
      }
    } catch (err: unknown) {
      const code = (err as { code?: string })?.code || '';
      const message = extractErrorMessage(err, 'Sign up failed');
      if (code === 'USER_ALREADY_EXISTS') {
        setError('An account with this email already exists');
        setErrorField('email');
      } else {
        setError(message);
        setErrorField('email');
      }
      onFail?.();
    } finally {
      setLoading(false);
    }
  };

  const inputBase =
    'w-full pl-12 py-3.5 rounded-xl border bg-white text-sm text-black font-family-satoshi placeholder:text-[#525252] outline-none transition-colors shadow-[0px_2px_6px_0px_rgba(0,0,0,0.06)]';
  const borderNormal = 'border-[#C0B6B6] focus:border-[#999]';
  const borderError = 'border-red-400';

  if (verificationSent) {
    return (
      <form onSubmit={handleVerifyOtp} className="flex flex-col items-center text-center">
        <div className="w-16 h-16 rounded-full bg-[#F0EDE8] flex items-center justify-center mb-5">
          <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="#141414" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
            <rect x="2" y="4" width="20" height="16" rx="2" />
            <path d="M22 4L12 13L2 4" />
          </svg>
        </div>
        <h3 className="text-xl font-bold text-black font-family-satoshi mb-2">Check your email</h3>
        <p className="text-sm text-[#525252] font-family-satoshi mb-1">
          We've sent a 6-digit verification code to
        </p>
        <p className="text-sm font-semibold text-black font-family-satoshi mb-6">
          {email}
        </p>
        <div className="grid grid-cols-6 gap-1.5 mb-3" aria-label="Verification code">
          {Array.from({ length: OTP_LENGTH }).map((_, index) => (
            <input
              key={index}
              ref={(el) => { otpInputRefs.current[index] = el; }}
              type="text"
              inputMode="numeric"
              autoComplete={index === 0 ? 'one-time-code' : 'off'}
              pattern="[0-9]*"
              maxLength={1}
              value={otp[index]}
              onChange={(e) => updateOtpAt(index, e.target.value)}
              onKeyDown={(e) => handleOtpKeyDown(index, e)}
              onPaste={handleOtpPaste}
              autoFocus={index === 0}
              aria-label={`Digit ${index + 1}`}
              className="w-10 h-10 rounded-lg border border-light-sidebar bg-white text-center text-lg font-semibold text-black font-family-satoshi outline-none focus:border-black focus:ring-2 focus:ring-black/10 shadow-[0px_2px_6px_0px_rgba(0,0,0,0.06)] transition-colors"
              style={{ WebkitTextSecurity: otp[index] ? 'disc' : 'none' } as React.CSSProperties}
            />
          ))}
        </div>
        {error && (
          <p className="text-red-500 text-xs font-family-satoshi mb-3">{error}</p>
        )}
        <p className="text-xs text-[#8A8A8A] font-family-satoshi mb-5">
          Enter the code, then choose a password to finish setting up your account.
        </p>
        <button
          type="submit"
          disabled={verifyLoading || otp.join('').length !== OTP_LENGTH}
          className="w-full py-3.5 rounded-xl bg-black text-white text-sm font-semibold font-family-satoshi cursor-pointer hover:opacity-90 transition-opacity disabled:opacity-50 mb-4"
        >
          {verifyLoading ? <span className="shimmer-on-dark">Verifying</span> : 'Verify Code'}
        </button>
        <button
          type="button"
          onClick={handleResend}
          disabled={resendCooldown > 0 || resendLoading}
          className="text-sm font-medium text-black font-family-satoshi cursor-pointer hover:underline disabled:opacity-40 disabled:cursor-default disabled:no-underline transition-opacity"
        >
          {resendLoading
            ? <span className="shimmer-text">Sending</span>
            : resendCooldown > 0
              ? `Resend in ${resendCooldown}s`
              : 'Resend verification code'}
        </button>
        {resendStatus !== 'idle' && resendMessage && (
          <p
            className={`text-xs font-family-satoshi mt-3 ${
              resendStatus === 'success' ? 'text-green-600' : 'text-red-500'
            }`}
          >
            {resendMessage}
          </p>
        )}
      </form>
    );
  }

  return (
    <form onSubmit={handleSubmit} className="flex flex-col w-full">
      <div className="relative mb-4">
        <img
          src={profileIcon}
          alt=""
          className="absolute left-4 top-1/2 -translate-y-1/2 w-5 h-5 opacity-40"
        />
        <input
          type="text"
          placeholder="John Doe"
          value={name}
          onChange={(e) => {
            setName(e.target.value);
            clearError();
          }}
          required
          className={`${inputBase} pr-4 ${errorField === 'name' ? borderError : borderNormal}`}
        />
      </div>

      <div className="mb-4">
        <div className="relative">
          <img
            src={emailIcon}
            alt=""
            className="absolute left-4 top-1/2 -translate-y-1/2 w-5 h-5 opacity-40"
          />
          <input
            type="email"
            placeholder="test@gmail.com"
            value={email}
            onChange={(e) => {
              setEmail(e.target.value);
              clearError();
            }}
            required
            className={`${inputBase} pr-4 ${errorField === 'email' ? borderError : borderNormal}`}
          />
        </div>
        {errorField === 'email' && (
          <p className="text-red-500 text-xs font-family-satoshi mt-1.5">
            {error}
            {emailSuggestion && (
              <>
                {' '}
                <button
                  type="button"
                  onClick={applySuggestion}
                  className="underline font-semibold text-black cursor-pointer hover:opacity-70"
                >
                  Use it
                </button>
              </>
            )}
          </p>
        )}
      </div>

      <button
        type="submit"
        disabled={loading}
        className="w-full py-3.5 rounded-xl bg-black text-white text-sm font-semibold font-family-satoshi cursor-pointer hover:opacity-90 transition-opacity disabled:opacity-50"
      >
        {loading ? <span className="shimmer-on-dark">Sending code</span> : 'Sign Up'}
      </button>
    </form>
  );
};

export default memo(SignupForm);
