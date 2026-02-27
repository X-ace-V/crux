import { useState } from 'react';
import { signIn, googleSignIn } from '../../api/authApi';
import googleIcon from '../../assets/google.svg';

interface LoginFormProps {
  onSwitch: () => void;
  onSuccess: () => void;
}

type ErrorField = 'email' | 'password' | 'both' | null;

const LoginForm = ({ onSwitch, onSuccess }: LoginFormProps) => {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [errorField, setErrorField] = useState<ErrorField>(null);
  const [loading, setLoading] = useState(false);

  const clearError = () => {
    setError('');
    setErrorField(null);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    clearError();
    setLoading(true);

    try {
      await signIn(email, password);
      onSuccess();
    } catch (err: any) {
      const code = err.code || '';
      if (code === 'USER_NOT_FOUND') {
        setError("User doesn't exist");
        setErrorField('email');
      } else if (code === 'INVALID_PASSWORD') {
        setError('Incorrect password');
        setErrorField('password');
      } else if (code === 'INVALID_EMAIL') {
        setError('Please enter a valid email');
        setErrorField('email');
      } else {
        setError(err.message || 'Invalid email or password');
        setErrorField('both');
      }
    } finally {
      setLoading(false);
    }
  };

  const inputBase = "w-full px-4 py-3 rounded-[15px] bg-[#FAF9F5] text-sm text-black font-family-satoshi placeholder:text-[#b2acac] outline-none shadow-[0px_4px_4px_0px_rgba(0,0,0,0.15)] transition-colors";
  const inputNormal = `${inputBase} border border-transparent focus:border-[#d4d4d4]`;
  const inputError = `${inputBase} border border-red-400 ring-1 ring-red-400`;

  const isEmailError = errorField === 'email' || errorField === 'both';
  const isPasswordError = errorField === 'password' || errorField === 'both';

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
          onChange={(e) => { setEmail(e.target.value); clearError(); }}
          required
          className={isEmailError ? inputError : inputNormal}
        />
        {isEmailError && !isPasswordError && (
          <p className="text-red-500 text-xs font-family-satoshi mt-0.5">{error}</p>
        )}
      </div>

      {/* Password */}
      <div className="flex flex-col gap-1.5">
        <label className="text-sm font-normal text-black font-family-satoshi">
          Password
        </label>
        <input
          type="password"
          placeholder="••••••••"
          value={password}
          onChange={(e) => { setPassword(e.target.value); clearError(); }}
          required
          className={isPasswordError ? inputError : inputNormal}
        />
        {isPasswordError && !isEmailError && (
          <p className="text-red-500 text-xs font-family-satoshi mt-0.5">{error}</p>
        )}
      </div>

      {/* General error (when both fields are wrong) */}
      {errorField === 'both' && (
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
