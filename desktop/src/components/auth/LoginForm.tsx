import { useState, useEffect, useCallback, memo } from 'react';
import { useNavigate } from 'react-router-dom';
import { signIn, verifyLoginOtp, resendLoginOtp, googleSignIn } from '../../api/authApi';
import { extractErrorMessage } from '../../utils/errors';
import OtpCodeInput from './otp/OtpCodeInput';
import googleIcon from '../../assets/google.svg';
import emailIcon from '../../assets/email.svg';
import passwordIcon from '../../assets/password.svg';
import openEye from '../../assets/open-eye.svg';
import closedEye from '../../assets/closed-eye.svg';

interface LoginFormProps {
  onSuccess: () => void;
  onFail?: () => void;
}

const RESEND_COOLDOWN_SECONDS = 60;
const OTP_LENGTH = 6;
const emptyOtp = () => Array<string>(OTP_LENGTH).fill('');

const LoginForm = ({ onSuccess, onFail }: LoginFormProps) => {
  const navigate = useNavigate();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState('');
  const [hasError, setHasError] = useState(false);
  const [loading, setLoading] = useState(false);
  const [otpRequired, setOtpRequired] = useState(false);
  const [otp, setOtp] = useState<string[]>(emptyOtp);
  const [verifyLoading, setVerifyLoading] = useState(false);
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
    setHasError(false);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    clearError();
    setLoading(true);

    try {
      const result = await signIn(email, password);
      if (result?.status === 'LOGIN_OTP_REQUIRED') {
        setOtp(emptyOtp());
        setResendCooldown(RESEND_COOLDOWN_SECONDS);
        setResendStatus('idle');
        setResendMessage('');
        setOtpRequired(true);
      } else {
        onSuccess();
      }
    } catch (err: unknown) {
      if ((err as { code?: string })?.code === 'EMAIL_NOT_VERIFIED') {
        navigate('/auth/verify-email', { state: { email } });
        return;
      }
      setError(extractErrorMessage(err, 'Invalid email or password'));
      setHasError(true);
      onFail?.();
    } finally {
      setLoading(false);
    }
  };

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
      await verifyLoginOtp(email, password, normalizedOtp);
      onSuccess();
    } catch (err: unknown) {
      setError(extractErrorMessage(err, 'Invalid or expired verification code'));
      onFail?.();
    } finally {
      setVerifyLoading(false);
    }
  }, [email, password, otp, onSuccess, onFail]);

  const handleResend = useCallback(async () => {
    if (resendCooldown > 0 || resendLoading) return;
    setResendLoading(true);
    setResendStatus('idle');
    setResendMessage('');
    try {
      await resendLoginOtp(email, password);
      setResendCooldown(RESEND_COOLDOWN_SECONDS);
      setResendStatus('success');
      setResendMessage('Verification code sent');
    } catch (err: unknown) {
      setResendStatus('error');
      setResendMessage(extractErrorMessage(err, 'Could not resend the verification code'));
    } finally {
      setResendLoading(false);
    }
  }, [email, password, resendCooldown, resendLoading]);

  const backToLogin = () => {
    setOtpRequired(false);
    setOtp(emptyOtp());
    setResendCooldown(0);
    setResendStatus('idle');
    setResendMessage('');
    clearError();
  };

  const inputBase =
    'w-full pl-12 py-3.5 rounded-xl border bg-white text-sm text-black font-family-satoshi placeholder:text-[#525252] outline-none transition-colors shadow-[0px_2px_6px_0px_rgba(0,0,0,0.06)]';
  const borderNormal = 'border-[#C0B6B6] focus:border-[#999]';
  const borderError = 'border-red-400';

  if (otpRequired) {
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
          We've sent a 6-digit sign-in code to
        </p>
        <p className="text-sm font-semibold text-black font-family-satoshi mb-6">
          {email}
        </p>
        <OtpCodeInput
          value={otp}
          onChange={(next) => { setOtp(next); clearError(); }}
          length={OTP_LENGTH}
          containerClassName="grid grid-cols-6 gap-1.5 mb-3"
          inputClassName="w-10 h-10 rounded-lg border border-light-sidebar bg-white text-center text-lg font-semibold text-black font-family-satoshi outline-none focus:border-black focus:ring-2 focus:ring-black/10 shadow-[0px_2px_6px_0px_rgba(0,0,0,0.06)] transition-colors"
          oneTimeCode
          maskFilled
        />
        {error && (
          <p className="text-red-500 text-xs font-family-satoshi mb-3">{error}</p>
        )}
        <p className="text-xs text-[#8A8A8A] font-family-satoshi mb-5">
          Enter the code to finish signing in.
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
              : 'Resend sign-in code'}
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
        <button
          type="button"
          onClick={backToLogin}
          className="mt-4 text-sm text-[#525252] font-family-satoshi cursor-pointer hover:text-black transition-colors"
        >
          Back to sign in
        </button>
      </form>
    );
  }

  return (
    <form onSubmit={handleSubmit} className="flex flex-col w-full">
      <button
        type="button"
        onClick={googleSignIn}
        className="w-full py-3.5 rounded-xl border border-light-sidebar-stroke bg-white text-sm font-medium text-black font-family-satoshi cursor-pointer hover:bg-black/3 transition-colors flex items-center justify-center gap-3 shadow-[0px_2px_6px_0px_rgba(0,0,0,0.06)]"
      >
        <img src={googleIcon} alt="Google" className="w-5 h-5" />
        Google
      </button>

      <div className="h-px bg-light-sidebar-stroke/40 my-6" />

      <p className="text-sm text-black font-family-satoshi mb-5">
        Or continue with email address
      </p>

      <div className="relative mb-4">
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
          className={`${inputBase} pr-4 ${hasError ? borderError : borderNormal}`}
        />
      </div>

      <div className="relative mb-4">
        <img
          src={passwordIcon}
          alt=""
          className="absolute left-4 top-1/2 -translate-y-1/2 w-5.5 h-5.5 opacity-40"
        />
        <input
          type={showPassword ? 'text' : 'password'}
          placeholder="••••••••••••••"
          value={password}
          onChange={(e) => {
            setPassword(e.target.value);
            clearError();
          }}
          required
          className={`${inputBase} pr-11 ${hasError ? borderError : borderNormal}`}
        />
        {password.length > 0 && (
          <button
            type="button"
            onClick={() => setShowPassword(!showPassword)}
            className="absolute right-3 top-1/2 -translate-y-1/2 cursor-pointer opacity-40 hover:opacity-70 transition-opacity"
          >
            <img
              src={showPassword ? openEye : closedEye}
              alt="Toggle password"
              className="w-5 h-5"
            />
          </button>
        )}
      </div>

      <div className="flex justify-end -mt-2 mb-3">
        <button
          type="button"
          onClick={() => navigate('/auth/forgot-password')}
          className="text-xs text-[#525252] font-family-satoshi cursor-pointer hover:text-black transition-colors"
        >
          Forgot password?
        </button>
      </div>

      {hasError && (
        <p className="text-red-500 text-xs font-family-satoshi mb-3">{error}</p>
      )}

      <button
        type="submit"
        disabled={loading}
        className="w-full py-3.5 rounded-xl bg-black text-white text-sm font-semibold font-family-satoshi cursor-pointer hover:opacity-90 transition-opacity disabled:opacity-50"
      >
        {loading ? <span className="shimmer-on-dark">Signing in</span> : 'Sign In'}
      </button>
    </form>
  );
};

export default memo(LoginForm);
