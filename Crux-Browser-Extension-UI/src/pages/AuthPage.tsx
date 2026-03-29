import { useState, useCallback } from 'react';
import { useAuth } from '../context/AuthContext';

type Mode = 'login' | 'signup';

const PASSWORD_RULES = [
  { label: 'At least 8 characters', test: (p: string) => p.length >= 8 },
  { label: 'One uppercase letter', test: (p: string) => /[A-Z]/.test(p) },
  { label: 'One lowercase letter', test: (p: string) => /[a-z]/.test(p) },
  { label: 'One number', test: (p: string) => /[0-9]/.test(p) },
  { label: 'One special character', test: (p: string) => /[!@#$%^&*()_+\-=[\]{}|;:',.<>?/`~"]/.test(p) },
];

const inputBase =
  'w-full pl-12 py-3.5 rounded-xl border bg-white text-sm text-black font-satoshi placeholder:text-[#525252] outline-none transition-colors shadow-[0px_2px_6px_0px_rgba(0,0,0,0.06)]';
const borderNormal = 'border-[#C0B6B6] focus:border-[#999]';
const borderError = 'border-red-400';

export default function AuthPage() {
  const { signIn, signUp, googleSignIn, error, clearError } = useAuth();
  const [mode, setMode] = useState<Mode>('login');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showRules, setShowRules] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [hasError, setHasError] = useState(false);

  const toggleMode = useCallback(() => {
    setMode((m) => (m === 'login' ? 'signup' : 'login'));
    clearError();
    setPassword('');
    setShowPassword(false);
    setShowRules(false);
    setHasError(false);
  }, [clearError]);

  const handleClearError = () => {
    clearError();
    setHasError(false);
  };

  const allRulesPass = PASSWORD_RULES.every((r) => r.test(password));

  const handleSubmit = useCallback(async (e: React.FormEvent) => {
    e.preventDefault();

    if (mode === 'signup' && !allRulesPass) {
      setShowRules(true);
      return;
    }

    setIsSubmitting(true);
    try {
      if (mode === 'login') {
        await signIn(email, password);
      } else {
        await signUp(name, email, password);
      }
    } catch {
      setHasError(true);
    } finally {
      setIsSubmitting(false);
    }
  }, [mode, name, email, password, allRulesPass, signIn, signUp]);

  return (
    <div className="h-full flex flex-col bg-[#FAF9F5] overflow-y-auto">
      {/* Top-right toggle */}
      <div className="flex justify-end px-5 pt-4">
        <span className="text-sm text-[#525252] font-satoshi">
          {mode === 'login' ? "Don't have an account? " : 'Already have an account? '}
          <button
            onClick={toggleMode}
            className="text-black font-semibold cursor-pointer hover:underline"
          >
            {mode === 'login' ? 'Sign up' : 'Sign in'}
          </button>
        </span>
      </div>

      {/* Form content */}
      <div className="flex-1 flex items-center justify-center px-6 pb-8">
        <div className="w-full max-w-md">
          {/* Heading */}
          <h1 className="text-3xl font-bold font-satoshi text-black mb-3">
            {mode === 'login' ? 'Sign In' : 'Sign Up'}
          </h1>
          <p className="text-sm text-black font-satoshi mb-6">
            {mode === 'login' ? 'Sign in with Open account' : 'Create a new account'}
          </p>

          {/* Google button (login only) */}
          {mode === 'login' && (
            <>
              <button
                type="button"
                onClick={googleSignIn}
                className="w-full py-3.5 rounded-xl border border-[#C0B6B6] bg-white text-sm font-medium text-black font-satoshi cursor-pointer hover:bg-black/[0.03] transition-colors flex items-center justify-center gap-3 shadow-[0px_2px_6px_0px_rgba(0,0,0,0.06)]"
              >
                <img src="/assets/google.svg" alt="Google" className="w-5 h-5" />
                Google
              </button>

              {/* Separator */}
              <div className="h-px bg-[#C0B6B6]/40 my-6" />
              <p className="text-sm text-black font-satoshi mb-5">
                Or continue with email address
              </p>
            </>
          )}

          <form onSubmit={handleSubmit} className="flex flex-col w-full">
            {/* Name (signup only) */}
            {mode === 'signup' && (
              <div className="relative mb-4">
                <img
                  src="/assets/profile-black.svg"
                  alt=""
                  className="absolute left-4 top-1/2 -translate-y-1/2 w-5 h-5 opacity-40"
                />
                <input
                  type="text"
                  placeholder="John Doe"
                  value={name}
                  onChange={(e) => { setName(e.target.value); handleClearError(); }}
                  required
                  className={`${inputBase} pr-4 ${borderNormal}`}
                />
              </div>
            )}

            {/* Email */}
            <div className="relative mb-4">
              <img
                src="/assets/email.svg"
                alt=""
                className="absolute left-4 top-1/2 -translate-y-1/2 w-5 h-5 opacity-40"
              />
              <input
                type="email"
                placeholder="test@gmail.com"
                value={email}
                onChange={(e) => { setEmail(e.target.value); handleClearError(); }}
                required
                className={`${inputBase} pr-4 ${hasError ? borderError : borderNormal}`}
              />
            </div>

            {/* Password */}
            <div className="mb-4">
              <div className="relative">
                <img
                  src="/assets/password.svg"
                  alt=""
                  className="absolute left-4 top-1/2 -translate-y-1/2 w-[22px] h-[22px] opacity-40"
                />
                <input
                  type={showPassword ? 'text' : 'password'}
                  placeholder="••••••••••••••"
                  value={password}
                  onChange={(e) => {
                    setPassword(e.target.value);
                    handleClearError();
                    if (mode === 'signup') setShowRules(true);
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
                      src={showPassword ? '/assets/open-eye.svg' : '/assets/closed-eye.svg'}
                      alt="Toggle password"
                      className="w-5 h-5"
                    />
                  </button>
                )}
              </div>

              {/* Password rules (signup only) */}
              {mode === 'signup' && showRules && password.length > 0 && (
                <div className="flex flex-col gap-1 mt-2">
                  {PASSWORD_RULES.map((rule) => {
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
                        <span className={`text-xs font-satoshi ${passes ? 'text-green-600' : 'text-red-500'}`}>
                          {rule.label}
                        </span>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Error */}
            {hasError && error && (
              <p className="text-red-500 text-xs font-satoshi mb-3 -mt-2">{error}</p>
            )}

            {/* Submit */}
            <button
              type="submit"
              disabled={isSubmitting}
              className="w-full py-3.5 rounded-xl bg-black text-white text-sm font-semibold font-satoshi cursor-pointer hover:opacity-90 transition-opacity disabled:opacity-50"
            >
              {isSubmitting
                ? (mode === 'login' ? 'Signing in...' : 'Signing up...')
                : (mode === 'login' ? 'Sign In' : 'Sign Up')}
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}
