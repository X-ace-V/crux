import { useState } from 'react';
import { signUp } from '../../api/authApi';

interface SignupFormProps {
  onSwitch: () => void;
  onSuccess: () => void;
}

type ErrorField = 'name' | 'email' | 'password' | null;

const SignupForm = ({ onSwitch, onSuccess }: SignupFormProps) => {
  const [name, setName] = useState('');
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
      await signUp(name, email, password);
      onSuccess();
    } catch (err: any) {
      const code = err.code || '';
      if (code === 'USER_ALREADY_EXISTS') {
        setError('An account with this email already exists');
        setErrorField('email');
      } else if (code === 'INVALID_EMAIL') {
        setError('Please enter a valid email');
        setErrorField('email');
      } else if (code === 'WEAK_PASSWORD') {
        setError('Password must be at least 8 characters');
        setErrorField('password');
      } else {
        setError(err.message || 'Sign up failed');
        setErrorField('email');
      }
    } finally {
      setLoading(false);
    }
  };

  const inputBase = "w-full px-4 py-3 rounded-[15px] bg-[#FAF9F5] text-sm text-black font-family-satoshi placeholder:text-[#b2acac] outline-none shadow-[0px_4px_4px_0px_rgba(0,0,0,0.15)] transition-colors";
  const inputNormal = `${inputBase} border border-transparent focus:border-[#d4d4d4]`;
  const inputError = `${inputBase} border border-red-400 ring-1 ring-red-400`;

  return (
    <form onSubmit={handleSubmit} className="flex flex-col gap-4 w-full">
      {/* Name */}
      <div className="flex flex-col gap-1.5">
        <label className="text-sm font-normal text-black font-family-satoshi">
          Name
        </label>
        <input
          type="text"
          placeholder="John Doe"
          value={name}
          onChange={(e) => { setName(e.target.value); clearError(); }}
          required
          className={errorField === 'name' ? inputError : inputNormal}
        />
      </div>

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
          className={errorField === 'email' ? inputError : inputNormal}
        />
        {errorField === 'email' && (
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
          minLength={8}
          className={errorField === 'password' ? inputError : inputNormal}
        />
        {errorField === 'password' && (
          <p className="text-red-500 text-xs font-family-satoshi mt-0.5">{error}</p>
        )}
      </div>

      {/* Sign Up Button */}
      <button
        type="submit"
        disabled={loading}
        className="w-full py-3 rounded-[15px] bg-black text-white text-sm font-semibold font-family-satoshi cursor-pointer hover:opacity-90 transition-opacity disabled:opacity-50 shadow-[0px_4px_4px_0px_rgba(0,0,0,0.15)] mt-1"
      >
        {loading ? 'Signing up...' : 'Sign Up'}
      </button>

      {/* Switch to Sign In */}
      <p className="text-center text-sm font-thin text-black/70 font-family-satoshi mt-1">
        Already have an account?{' '}
        <button
          type="button"
          onClick={onSwitch}
          className="text-[#0096FF] font-semibold cursor-pointer hover:underline"
        >
          Sign In
        </button>
      </p>
    </form>
  );
};

export default SignupForm;
