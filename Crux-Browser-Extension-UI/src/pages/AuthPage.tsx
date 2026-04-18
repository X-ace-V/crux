import { useState, useCallback, useRef, useEffect } from 'react';
import { useAuth } from '../context/AuthContext';
import { runPairing, PairingCancelledError, PairingTimeoutError } from '../lib/pairing';

const inputBase =
  'w-full pl-12 py-3.5 rounded-xl border bg-white text-sm text-black font-satoshi placeholder:text-[#525252] outline-none transition-colors shadow-[0px_2px_6px_0px_rgba(0,0,0,0.06)]';
const borderNormal = 'border-[#C0B6B6] focus:border-[#999]';
const borderError = 'border-red-400';

export default function AuthPage() {
  const { signIn, googleSignIn, finalizePairedSignIn, error, clearError } = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [hasError, setHasError] = useState(false);
  const [pairingStatus, setPairingStatus] = useState<'idle' | 'waiting' | 'error'>('idle');
  const [pairingMessage, setPairingMessage] = useState<string | null>(null);
  const pairingAbortRef = useRef<AbortController | null>(null);

  // If the user navigates away mid-pairing, abort the in-flight poll.
  useEffect(() => {
    return () => {
      pairingAbortRef.current?.abort();
    };
  }, []);

  const handleClearError = () => {
    clearError();
    setHasError(false);
  };

  const handlePairWithDesktop = useCallback(async () => {
    if (pairingStatus === 'waiting') return;
    pairingAbortRef.current?.abort();
    const controller = new AbortController();
    pairingAbortRef.current = controller;
    setPairingStatus('waiting');
    setPairingMessage('Check your desktop app to authorize');

    try {
      const { token, user: pairedUser } = await runPairing(controller.signal);
      if (!pairedUser) {
        // Token minted but user object missing — pair/complete's prisma
        // lookup failed. We can't render WelcomeScreen without a name, so
        // fall back to asking the user to finish signing in the normal way.
        throw new Error('Could not resolve account details — sign in manually');
      }
      await finalizePairedSignIn({ token, user: pairedUser });
    } catch (err) {
      if (err instanceof PairingCancelledError) {
        setPairingStatus('idle');
        setPairingMessage(null);
        return;
      }
      const msg = err instanceof PairingTimeoutError
        ? err.message
        : err instanceof Error
          ? err.message
          : 'Pairing failed';
      setPairingStatus('error');
      setPairingMessage(msg);
    }
  }, [pairingStatus, finalizePairedSignIn]);

  const handleCancelPairing = useCallback(() => {
    pairingAbortRef.current?.abort();
    setPairingStatus('idle');
    setPairingMessage(null);
  }, []);

  const handleSubmit = useCallback(async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSubmitting(true);
    try {
      await signIn(email, password);
    } catch {
      setHasError(true);
    } finally {
      setIsSubmitting(false);
    }
  }, [email, password, signIn]);

  return (
    <div className="h-full flex flex-col bg-light-bg overflow-y-auto">
      {/* Form content */}
      <div className="flex-1 flex items-center justify-center px-6 pb-8">
        <div className="w-full max-w-md">
          {/* Heading */}
          <h1 className="text-3xl font-bold font-satoshi text-black mb-3">
            Sign In
          </h1>
          <p className="text-sm text-black font-satoshi mb-6">
            Sign in with Open account
          </p>

          {/* Pair with desktop — primary CTA for users who already have Crux
              installed. Skips the second sign-in by asking the desktop app
              to mint a token for us via the crux:// deep link. */}
          <button
            type="button"
            onClick={handlePairWithDesktop}
            disabled={pairingStatus === 'waiting'}
            className="w-full py-3.5 rounded-xl bg-black text-white text-sm font-medium font-satoshi cursor-pointer hover:opacity-90 transition-opacity disabled:opacity-60 disabled:cursor-wait flex items-center justify-center gap-2 mb-3"
          >
            {pairingStatus === 'waiting' ? (
              <>
                <svg className="animate-spin w-4 h-4" viewBox="0 0 24 24" fill="none">
                  <circle cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="3" strokeOpacity="0.25" />
                  <path d="M12 2a10 10 0 0 1 10 10" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
                </svg>
                Waiting for desktop…
              </>
            ) : (
              <>Already using Crux on this computer?</>
            )}
          </button>

          {pairingStatus === 'waiting' && (
            <div className="mb-3 flex items-center justify-between text-xs font-satoshi">
              <span className="text-black/70">{pairingMessage}</span>
              <button
                type="button"
                onClick={handleCancelPairing}
                className="underline text-black/70 hover:text-black cursor-pointer"
              >
                Cancel
              </button>
            </div>
          )}

          {pairingStatus === 'error' && pairingMessage && (
            <p className="mb-3 text-xs text-red-500 font-satoshi">{pairingMessage}</p>
          )}

          {/* Google button */}
          <button
            type="button"
            onClick={googleSignIn}
            className="w-full py-3.5 rounded-xl border border-[#C0B6B6] bg-white text-sm font-medium text-black font-satoshi cursor-pointer hover:bg-black/3 transition-colors flex items-center justify-center gap-3 shadow-[0px_2px_6px_0px_rgba(0,0,0,0.06)]"
          >
            <img src="/assets/google.svg" alt="Google" className="w-5 h-5" />
            Google
          </button>

          {/* Separator */}
          <div className="h-px bg-[#C0B6B6]/40 my-6" />
          <p className="text-sm text-black font-satoshi mb-5">
            Or continue with email address
          </p>

          <form onSubmit={handleSubmit} className="flex flex-col w-full">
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
                  className="absolute left-4 top-1/2 -translate-y-1/2 w-5.5 h-5.5 opacity-40"
                />
                <input
                  type={showPassword ? 'text' : 'password'}
                  placeholder="••••••••••••••"
                  value={password}
                  onChange={(e) => {
                    setPassword(e.target.value);
                    handleClearError();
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
              {isSubmitting ? 'Signing in...' : 'Sign In'}
            </button>
          </form>

          {/* Download hint — the extension is a companion to the desktop app,
              so a subset of new users land here without having Crux installed. */}
          <p className="text-xs text-black/60 font-satoshi mt-6 text-center">
            Don't have the desktop app?{' '}
            <a
              href="https://crux.org.in"
              target="_blank"
              rel="noreferrer"
              className="underline hover:text-black cursor-pointer"
            >
              Download Crux
            </a>
          </p>
        </div>
      </div>
    </div>
  );
}
