import { useState, useEffect, useCallback, memo } from 'react';
import { signUp, resendVerification } from '../../api/authApi';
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

const SignupForm = ({ onSuccess, onFail }: SignupFormProps) => {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [emailSuggestion, setEmailSuggestion] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [errorField, setErrorField] = useState<ErrorField>(null);
  const [loading, setLoading] = useState(false);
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

  const handleResend = useCallback(async () => {
    if (resendCooldown > 0 || resendLoading) return;
    setResendLoading(true);
    setResendStatus('idle');
    setResendMessage('');
    try {
      await resendVerification(email);
      setResendCooldown(RESEND_COOLDOWN_SECONDS);
      setResendStatus('success');
      setResendMessage('Verification email sent');
    } catch (err: unknown) {
      setResendStatus('error');
      setResendMessage(extractErrorMessage(err, 'Could not resend the verification email'));
    } finally {
      setResendLoading(false);
    }
  }, [email, resendCooldown, resendLoading]);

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
      <div className="flex flex-col items-center text-center">
        <div className="w-16 h-16 rounded-full bg-[#F0EDE8] flex items-center justify-center mb-5">
          <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="#141414" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
            <rect x="2" y="4" width="20" height="16" rx="2" />
            <path d="M22 4L12 13L2 4" />
          </svg>
        </div>
        <h3 className="text-xl font-bold text-black font-family-satoshi mb-2">Check your email</h3>
        <p className="text-sm text-[#525252] font-family-satoshi mb-1">
          We've sent a verification link to
        </p>
        <p className="text-sm font-semibold text-black font-family-satoshi mb-6">
          {email}
        </p>
        <p className="text-xs text-[#8A8A8A] font-family-satoshi mb-6">
          Click the link in the email, then choose a password to finish setting up your account.
        </p>
        <button
          type="button"
          onClick={handleResend}
          disabled={resendCooldown > 0 || resendLoading}
          className="text-sm font-medium text-black font-family-satoshi cursor-pointer hover:underline disabled:opacity-40 disabled:cursor-default disabled:no-underline transition-opacity"
        >
          {resendLoading
            ? 'Sending...'
            : resendCooldown > 0
              ? `Resend in ${resendCooldown}s`
              : 'Resend verification email'}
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
      </div>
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
        {loading ? 'Sending verification...' : 'Sign Up'}
      </button>
    </form>
  );
};

export default memo(SignupForm);
