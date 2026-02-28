import { useState } from 'react';
import { signUp } from '../../api/authApi';
import openEye from '../../assets/open-eye.svg';
import closedEye from '../../assets/closed-eye.svg';

interface SignupFormProps {
  onSwitch: () => void;
  onSuccess: () => void;
  onFail?: () => void;
  onFieldFocus?: (isPassword: boolean) => void;
  onFieldBlur?: () => void;
  onInputChange?: (charCount: number) => void;
  onPasswordVisibilityChange?: (visible: boolean) => void;
}

type ErrorField = 'name' | 'email' | 'password' | null;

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

const SignupForm = ({ onSwitch, onSuccess, onFail, onFieldFocus, onFieldBlur, onInputChange, onPasswordVisibilityChange }: SignupFormProps) => {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showRules, setShowRules] = useState(false);
  const [error, setError] = useState('');
  const [errorField, setErrorField] = useState<ErrorField>(null);
  const [loading, setLoading] = useState(false);

  const clearError = () => {
    setError('');
    setErrorField(null);
  };

  const allRulesPass = passwordRules.every((r) => r.test(password));

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    clearError();

    if (!allRulesPass) {
      setErrorField('password');
      setShowRules(true);
      onFail?.();
      return;
    }

    setLoading(true);

    try {
      await signUp(name, email, password);
      onSuccess();
    } catch (err: any) {
      const code = err.code || '';
      if (code === 'USER_ALREADY_EXISTS') {
        setError('An account with this email already exists');
        setErrorField('email');
      } else if (code === 'WEAK_PASSWORD') {
        setError(err.message);
        setErrorField('password');
        setShowRules(true);
      } else {
        setError(err.message || 'Sign up failed');
        setErrorField('email');
      }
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
      {/* Name */}
      <div className="flex flex-col gap-1.5">
        <label className="text-sm font-normal text-black font-family-satoshi">
          Name
        </label>
        <input
          type="text"
          placeholder="John Doe"
          value={name}
          onChange={(e) => { setName(e.target.value); clearError(); onInputChange?.(e.target.value.length); }}
          onFocus={() => onFieldFocus?.(false)}
          onBlur={() => onFieldBlur?.()}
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
          onChange={(e) => { setEmail(e.target.value); clearError(); onInputChange?.(e.target.value.length); }}
          onFocus={() => onFieldFocus?.(false)}
          onBlur={() => onFieldBlur?.()}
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
        <div className="relative">
          <input
            type={showPassword ? 'text' : 'password'}
            placeholder="••••••••"
            value={password}
            onChange={(e) => { setPassword(e.target.value); clearError(); setShowRules(true); }}
            onFocus={() => { onFieldFocus?.(true); setShowRules(true); }}
            onBlur={() => onFieldBlur?.()}
            required
            className={`${errorField === 'password' ? inputError : inputNormal} pr-11`}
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

        {/* Password Rules - show all at once */}
        {showRules && password.length > 0 && (
          <div className="flex flex-col gap-1 mt-1">
            {passwordRules.map((rule) => {
              const passes = rule.test(password);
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
