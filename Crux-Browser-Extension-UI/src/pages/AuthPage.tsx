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

export default function AuthPage() {
  const { signIn, signUp, error, clearError } = useAuth();
  const [mode, setMode] = useState<Mode>('login');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const toggleMode = useCallback(() => {
    setMode((m) => (m === 'login' ? 'signup' : 'login'));
    clearError();
    setPassword('');
  }, [clearError]);

  const handleSubmit = useCallback(async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSubmitting(true);
    try {
      if (mode === 'login') {
        await signIn(email, password);
      } else {
        await signUp(name, email, password);
      }
    } catch {
      // error is set via context
    } finally {
      setIsSubmitting(false);
    }
  }, [mode, name, email, password, signIn, signUp]);

  const isSignupValid = mode === 'signup'
    ? PASSWORD_RULES.every((r) => r.test(password)) && name.trim() && email.trim()
    : true;
  const canSubmit = email.trim() && password.trim() && (mode === 'login' || isSignupValid);

  return (
    <div className="h-full flex flex-col bg-light-bg dark:bg-dark-bg overflow-y-auto">
      <div className="flex-1 flex items-center justify-center px-5 py-8">
        <div className="w-full max-w-md">
          {/* Logo */}
          <div className="flex items-center justify-center mb-8">
            <img src="/assets/logo-black.svg" alt="Crux" className="w-8 h-8 dark:hidden" />
            <img src="/assets/logo-white.svg" alt="Crux" className="w-8 h-8 hidden dark:block" />
            <span className="ml-2 text-xl font-bold font-satoshi text-light-text-primary dark:text-white">
              Crux
            </span>
          </div>

          <h1 className="text-2xl font-bold font-satoshi text-center mb-1 text-light-text-primary dark:text-white">
            {mode === 'login' ? 'Welcome back' : 'Create your account'}
          </h1>
          <p className="text-sm text-center mb-6 text-light-text-secondary dark:text-dark-text-secondary">
            {mode === 'login' ? 'Sign in to continue' : 'Get started with Crux'}
          </p>

          <form onSubmit={handleSubmit} className="space-y-4">
            {/* Name (signup only) */}
            {mode === 'signup' && (
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Full name"
                className="w-full px-4 py-3 rounded-xl text-sm font-satoshi bg-white dark:bg-dark-input text-light-text-primary dark:text-white placeholder:text-light-text-secondary dark:placeholder:text-dark-text-secondary border border-light-stroke dark:border-dark-stroke outline-none focus:border-accent transition-colors"
              />
            )}

            {/* Email */}
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="Email address"
              className="w-full px-4 py-3 rounded-xl text-sm font-satoshi bg-white dark:bg-dark-input text-light-text-primary dark:text-white placeholder:text-light-text-secondary dark:placeholder:text-dark-text-secondary border border-light-stroke dark:border-dark-stroke outline-none focus:border-accent transition-colors"
            />

            {/* Password */}
            <div className="relative">
              <input
                type={showPassword ? 'text' : 'password'}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Password"
                className="w-full px-4 py-3 pr-12 rounded-xl text-sm font-satoshi bg-white dark:bg-dark-input text-light-text-primary dark:text-white placeholder:text-light-text-secondary dark:placeholder:text-dark-text-secondary border border-light-stroke dark:border-dark-stroke outline-none focus:border-accent transition-colors"
              />
              <button
                type="button"
                onClick={() => setShowPassword(!showPassword)}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-xs text-light-text-secondary dark:text-dark-text-secondary cursor-pointer hover:opacity-70"
              >
                {showPassword ? 'Hide' : 'Show'}
              </button>
            </div>

            {/* Password rules (signup only) */}
            {mode === 'signup' && password && (
              <div className="space-y-1 px-1">
                {PASSWORD_RULES.map((rule, i) => {
                  const pass = rule.test(password);
                  return (
                    <div key={i} className="flex items-center gap-2 text-xs">
                      <span className={pass ? 'text-green-500' : 'text-red-400'}>
                        {pass ? '✓' : '✗'}
                      </span>
                      <span className={pass ? 'text-green-600 dark:text-green-400' : 'text-light-text-secondary dark:text-dark-text-secondary'}>
                        {rule.label}
                      </span>
                    </div>
                  );
                })}
              </div>
            )}

            {/* Error */}
            {error && (
              <div className="px-3 py-2 text-xs rounded-lg bg-red-500/10 text-red-400 border border-red-500/20">
                {error}
              </div>
            )}

            {/* Submit */}
            <button
              type="submit"
              disabled={!canSubmit || isSubmitting}
              className="w-full py-3.5 rounded-xl text-sm font-medium font-satoshi bg-accent dark:bg-white text-dark-bg dark:text-dark-bg cursor-pointer hover:opacity-90 transition-opacity disabled:opacity-40 disabled:cursor-not-allowed"
            >
              {isSubmitting
                ? 'Loading...'
                : mode === 'login' ? 'Sign In' : 'Create Account'}
            </button>
          </form>

          {/* Toggle mode */}
          <p className="text-center text-sm mt-6 text-light-text-secondary dark:text-dark-text-secondary">
            {mode === 'login' ? "Don't have an account? " : 'Already have an account? '}
            <button
              onClick={toggleMode}
              className="text-accent dark:text-white font-medium cursor-pointer hover:underline"
            >
              {mode === 'login' ? 'Sign Up' : 'Sign In'}
            </button>
          </p>
        </div>
      </div>
    </div>
  );
}
