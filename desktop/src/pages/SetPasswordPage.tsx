/**
 * Post-verification landing: user has clicked the magic link and been
 * redirected here with a single-use completion token. They choose a password
 * (with confirm) — the backend creates the User row and returns a session,
 * at which point we navigate into the authenticated app.
 */

import { useState, useCallback, useRef, memo } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import TitleBar from '../components/TitleBar';
import useIsMobile from '../hooks/useIsMobile';
import passwordIcon from '../assets/password.svg';
import openEye from '../assets/open-eye.svg';
import closedEye from '../assets/closed-eye.svg';
import AuthVisualPanel from '../components/auth/AuthVisualPanel';
import { completeSignup, ensureLocalToken } from '../api/authApi';
import { extractErrorMessage } from '../utils/errors';

interface PasswordRule {
  label: string;
  test: (p: string) => boolean;
}

const passwordRules: PasswordRule[] = [
  { label: 'At least 8 characters', test: (p) => p.length >= 8 },
  { label: 'One uppercase letter', test: (p) => /[A-Z]/.test(p) },
  { label: 'One lowercase letter', test: (p) => /[a-z]/.test(p) },
  { label: 'One number', test: (p) => /[0-9]/.test(p) },
  { label: 'One special character', test: (p) => /[!@#$%^&*()_+\-=[\]{}|;:',.<>?/`~"\\]/.test(p) },
];

const SetPasswordPage = () => {
  const navigate = useNavigate();
  const isMobile = useIsMobile();
  const [params] = useSearchParams();
  const token = params.get('token') || '';

  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showRules, setShowRules] = useState(false);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [success, setSuccess] = useState(false);
  const [firstName, setFirstName] = useState('');
  const [barFilled, setBarFilled] = useState(false);

  const clearError = () => setError('');
  const allRulesPass = passwordRules.every((r) => r.test(password));

  // Ref lock — guards against double-submit from rapid clicks or the Enter
  // key firing before React has flipped `loading`. The single-use token on
  // the backend would reject the second call anyway, but we'd rather never
  // show the user a confusing "invalid token" error after a real success.
  const submittingRef = useRef(false);

  const handleSubmit = useCallback(async (e: React.FormEvent) => {
    e.preventDefault();
    if (submittingRef.current) return;
    clearError();

    if (!token) {
      setError('Missing or invalid link. Please sign up again.');
      return;
    }
    if (!allRulesPass) {
      setShowRules(true);
      setError('Password does not meet requirements');
      return;
    }
    if (password !== confirmPassword) {
      setError('Passwords do not match');
      return;
    }

    submittingRef.current = true;
    setLoading(true);
    try {
      const res = await completeSignup(token, password, confirmPassword);
      // Greet by first name (the success screen is name-forward). Falls back to
      // a name-less headline if the response somehow carries no name.
      const fullName = ((res as { user?: { name?: string } } | undefined)?.user?.name || '').trim();
      setFirstName(fullName ? fullName.split(/\s+/)[0] : '');
      setSuccess(true);
      // Kick the progress hairline on the next frame so it animates from empty
      // to full over the ~1.2s before we navigate into the app.
      requestAnimationFrame(() => requestAnimationFrame(() => setBarFilled(true)));
      // Bridge JWT to the local backend if we're in Electron, then enter the app
      await ensureLocalToken();
      setTimeout(() => navigate('/', { replace: true }), 1200);
    } catch (err: unknown) {
      setError(extractErrorMessage(err, 'Failed to set password'));
      submittingRef.current = false;
    } finally {
      setLoading(false);
    }
  }, [token, password, confirmPassword, allRulesPass, navigate]);

  const inputBase =
    'w-full pl-12 py-3.5 rounded-xl border bg-white text-sm text-black font-family-satoshi placeholder:text-[#525252] outline-none transition-colors shadow-[0px_2px_6px_0px_rgba(0,0,0,0.06)]';
  const borderNormal = 'border-[#C0B6B6] focus:border-[#999]';
  const borderError = 'border-red-400';

  const missingToken = !token;

  return (
    <div className="auth-page flex flex-col h-screen w-screen font-family-satoshi bg-[#FAF9F5]">
      <TitleBar showTabs={false} />
      <div className="flex flex-1 overflow-hidden">
        {!isMobile && (
          <div className="p-4 shrink-0 w-[42%]">
            <AuthVisualPanel />
          </div>
        )}

        <div className={`flex-1 relative flex items-center justify-center overflow-y-auto ${isMobile ? 'px-5 py-8' : 'px-8'}`}>
          <div className="w-full max-w-md">
            {!success && (
              <>
                <h1 className={`font-bold text-black mb-3 font-family-satoshi ${isMobile ? 'text-3xl' : 'text-5xl'}`}>
                  Set Your Password
                </h1>
                <p className="text-sm text-[#525252] mb-8 font-family-satoshi">
                  Your email is verified. Choose a password to finish creating your account.
                </p>
              </>
            )}

            {success ? (
              <div className="flex flex-col">
                <h1
                  className={`font-extrabold text-black font-family-satoshi tracking-[-0.035em] leading-[1.04] [text-wrap:balance] ${isMobile ? 'text-[34px]' : 'text-[46px]'}`}
                >
                  {firstName ? `You're in, ${firstName}.` : `You're in.`}
                </h1>
                <p className="text-base text-[#525252] font-family-satoshi mt-4 leading-relaxed max-w-[34ch]">
                  Your account is ready. We're taking you to your workspace now.
                </p>
                <div className="flex items-center gap-2 mt-7">
                  <span className="w-1.5 h-1.5 rounded-full bg-[#6B655C] animate-pulse" />
                  <span className="text-sm text-[#525252] font-family-satoshi">Signing you in</span>
                </div>
                <div className="mt-3.5 h-[2px] w-[210px] rounded-full bg-[#E6E1D6] overflow-hidden">
                  <div
                    className={`h-full w-full bg-black origin-left transition-transform ease-out duration-[1100ms] ${barFilled ? 'scale-x-100' : 'scale-x-0'}`}
                  />
                </div>
              </div>
            ) : missingToken ? (
              <div className="text-center py-8">
                <p className="text-sm text-[#525252] font-family-satoshi mb-6">
                  This link is missing its verification token. Please start the signup again.
                </p>
                <button
                  onClick={() => navigate('/auth/signup', { replace: true })}
                  className="py-3 px-6 rounded-xl bg-black text-white text-sm font-semibold font-family-satoshi cursor-pointer hover:opacity-90 transition-opacity"
                >
                  Back to sign up
                </button>
              </div>
            ) : (
              <form onSubmit={handleSubmit} className="flex flex-col w-full">
                <div className="mb-4">
                  <div className="relative">
                    <img src={passwordIcon} alt="" className="absolute left-4 top-1/2 -translate-y-1/2 w-5.5 h-5.5 opacity-40" />
                    <input
                      type={showPassword ? 'text' : 'password'}
                      placeholder="New password"
                      value={password}
                      onChange={(e) => { setPassword(e.target.value); clearError(); setShowRules(true); }}
                      required
                      autoFocus
                      className={`${inputBase} pr-11 ${error && !error.includes('match') ? borderError : borderNormal}`}
                    />
                    {password.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setShowPassword(!showPassword)}
                        className="absolute right-3 top-1/2 -translate-y-1/2 cursor-pointer opacity-40 hover:opacity-70 transition-opacity"
                      >
                        <img src={showPassword ? openEye : closedEye} alt="Toggle password" className="w-5 h-5" />
                      </button>
                    )}
                  </div>

                  {showRules && password.length > 0 && (
                    <div className="flex flex-col gap-1 mt-2">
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

                <div className="relative mb-4">
                  <img src={passwordIcon} alt="" className="absolute left-4 top-1/2 -translate-y-1/2 w-5.5 h-5.5 opacity-40" />
                  <input
                    type={showPassword ? 'text' : 'password'}
                    placeholder="Confirm password"
                    value={confirmPassword}
                    onChange={(e) => { setConfirmPassword(e.target.value); clearError(); }}
                    required
                    className={`${inputBase} pr-4 ${error?.includes('match') ? borderError : borderNormal}`}
                  />
                </div>

                {error && <p className="text-red-500 text-xs font-family-satoshi mb-3 -mt-2">{error}</p>}

                <button
                  type="submit"
                  disabled={loading}
                  className="w-full py-3.5 rounded-xl bg-black text-white text-sm font-semibold font-family-satoshi cursor-pointer hover:opacity-90 transition-opacity disabled:opacity-50"
                >
                  {loading ? <span className="shimmer-on-dark">Creating account</span> : 'Set Password'}
                </button>
              </form>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

export default memo(SetPasswordPage);
