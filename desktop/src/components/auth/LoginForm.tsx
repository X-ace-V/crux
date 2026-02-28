import { useState } from 'react';
import { signIn, googleSignIn } from '../../api/authApi';
import googleIcon from '../../assets/google.svg';
import openEye from '../../assets/open-eye.svg';
import closedEye from '../../assets/closed-eye.svg';

interface LoginFormProps {
  onSwitch: () => void;
  onSuccess: () => void;
  onFail?: () => void;
  onFieldFocus?: (isPassword: boolean) => void;
  onFieldBlur?: () => void;
  onInputChange?: (charCount: number) => void;
  onPasswordVisibilityChange?: (visible: boolean) => void;
}

const LoginForm = ({ onSwitch, onSuccess, onFail, onFieldFocus, onFieldBlur, onInputChange, onPasswordVisibilityChange }: LoginFormProps) => {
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
    } catch (err: any) {
      setError(err.message || 'Invalid email or password');
      setHasError(true);
      onFail?.();
    } finally {
      setLoading(false);
    }
  };

  const handleTogglePassword = () => {
    const next = !showPassword;
    setShowPassword(next);
    onPasswordVisibilityChange?.(next);
  };

  const inputBase = "w-full px-4 py-3 rounded-[15px] bg-[#FAF9F5] text-sm text-black font-family-satoshi placeholder:text-[#b2acac] outline-none shadow-[0px_4px_4px_0px_rgba(0,0,0,0.15)] transition-colors";
  const inputNormal = `${inputBase} border border-transparent focus:border-[#d4d4d4]`;
  const inputError = `${inputBase} border border-red-400 ring-1 ring-red-400`;

  return (
    <form onSubmit={handleSubmit} className="flex flex-col gap-4 w-full">
      {/* Email */}
      <div className="flex flex-col gap-1.5">
        <label className="text-sm font-normal text-black font-family-satoshi">
          Email
        </label>
        <input
          type="email"
          placeholder="example@gmail.com"
          value={email}
          onChange={(e) => { setEmail(e.target.value); clearError(); onInputChange?.(e.target.value.length); }}
          onFocus={() => onFieldFocus?.(false)}
          onBlur={() => onFieldBlur?.()}
          required
          className={hasError ? inputError : inputNormal}
        />
      </div>

      {/* Password */}
      <div className="flex flex-col gap-1.5">
        <label className="text-sm font-normal text-black font-family-satoshi">
          Password
        </label>
        <div className="relative">
          <input
            type={showPassword ? 'text' : 'password'}
            placeholder="••••••••"
            value={password}
            onChange={(e) => { setPassword(e.target.value); clearError(); }}
            onFocus={() => onFieldFocus?.(true)}
            onBlur={() => onFieldBlur?.()}
            required
            className={`${hasError ? inputError : inputNormal} pr-11`}
          />
          {password.length > 0 && (
            <button
              type="button"
              onClick={handleTogglePassword}
              className="absolute right-3 top-1/2 -translate-y-1/2 cursor-pointer opacity-60 hover:opacity-100 transition-opacity"
            >
              <img src={showPassword ? openEye : closedEye} alt="Toggle password" className="w-5 h-5" />
            </button>
          )}
        </div>
      </div>

      {/* Error message */}
      {hasError && (
        <p className="text-red-500 text-xs font-family-satoshi -mt-1">{error}</p>
      )}

      {/* Sign In Button */}
      <button
        type="submit"
        disabled={loading}
        className="w-full py-3 rounded-[15px] bg-black text-white text-sm font-semibold font-family-satoshi cursor-pointer hover:opacity-90 transition-opacity disabled:opacity-50 shadow-[0px_4px_4px_0px_rgba(0,0,0,0.15)] mt-1"
      >
        {loading ? 'Signing in...' : 'Sign In'}
      </button>

      {/* OR Divider */}
      <div className="flex items-center gap-3">
        <div className="flex-1 h-px bg-[#b2acac]" />
        <span className="text-sm text-black font-family-satoshi">OR</span>
        <div className="flex-1 h-px bg-[#b2acac]" />
      </div>

      {/* Google Button */}
      <button
        type="button"
        onClick={googleSignIn}
        className="w-full py-3 rounded-[15px] bg-black text-white text-sm font-semibold font-family-satoshi cursor-pointer hover:opacity-90 transition-opacity flex items-center justify-center gap-2.5 shadow-[0px_4px_4px_0px_rgba(0,0,0,0.15)]"
      >
        <img src={googleIcon} alt="Google" className="w-5 h-5" />
        Google
      </button>

      {/* Switch to Sign Up */}
      <p className="text-center text-sm font-thin text-black/70 font-family-satoshi mt-1">
        Don't have an account?{' '}
        <button
          type="button"
          onClick={onSwitch}
          className="text-[#0096FF] font-semibold cursor-pointer hover:underline"
        >
          Sign Up
        </button>
      </p>
    </form>
  );
};

export default LoginForm;
