import { useState, memo } from 'react';
import { useNavigate } from 'react-router-dom';
import { signIn, googleSignIn } from '../../api/authApi';
import { extractErrorMessage } from '../../utils/errors';
import googleIcon from '../../assets/google.svg';
import emailIcon from '../../assets/email.svg';
import passwordIcon from '../../assets/password.svg';
import openEye from '../../assets/open-eye.svg';
import closedEye from '../../assets/closed-eye.svg';

interface LoginFormProps {
  onSuccess: () => void;
  onFail?: () => void;
}

const LoginForm = ({ onSuccess, onFail }: LoginFormProps) => {
  const navigate = useNavigate();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState('');
  const [hasError, setHasError] = useState(false);
  const [loading, setLoading] = useState(false);

  const clearError = () => {
    setError('');
    setHasError(false);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    clearError();
    setLoading(true);

    try {
      await signIn(email, password);
      onSuccess();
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

  const inputBase =
    'w-full pl-12 py-3.5 rounded-xl border bg-white text-sm text-black font-family-satoshi placeholder:text-[#525252] outline-none transition-colors shadow-[0px_2px_6px_0px_rgba(0,0,0,0.06)]';
  const borderNormal = 'border-[#C0B6B6] focus:border-[#999]';
  const borderError = 'border-red-400';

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
