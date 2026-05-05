import hostedApi, { getHostedBaseUrl } from './hostedClient';
import api, { setLocalBearer } from './axiosClient';

type ElectronApi = {
  getJwt?: () => Promise<string | null>;
  setJwt?: (token: string) => Promise<boolean>;
  clearJwt?: () => Promise<boolean>;
};
const electronApi = (): ElectronApi | undefined => (window as any).electronAPI;

// Auth lives on the hosted backend (better-auth + Postgres + cookies). All
// /auth/* paths route through the hostedApi axios instance configured at
// startup by initHostedClient(). Use a path-prefixed wrapper so existing
// call shapes (`authClient.post('/sign-in/email', ...)`) keep working.
const authClient = {
  post: (path: string, body?: unknown) => hostedApi.post(`/api/auth${path}`, body),
  get:  (path: string) => hostedApi.get(`/api/auth${path}`),
};

const buildAuthUrl = (path: string) => `${getHostedBaseUrl()}/api/auth${path}`;

export interface AuthUser {
  id: string;
  name: string | null;
  email: string;
  emailVerified: boolean;
  image: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AuthSession {
  id: string;
  expiresAt: string;
  userId: string;
}

export interface SessionResponse {
  user: AuthUser;
  session: AuthSession;
}

export interface AuthError {
  message: string;
  code: string;
}

/**
 * Normalizes backend auth failures into stable codes and user-facing messages.
 */
const parseAuthError = (responseData: any, fallback: string): AuthError => {
  try {
    const rawCode = responseData?.code ?? responseData?.error?.code;
    const rawMessage = responseData?.message ?? responseData?.error?.message;
    // Coerce both to strings — an object payload would otherwise blow up the
    // downstream toLowerCase() checks and surface "[object Object]" upstream.
    const code = typeof rawCode === 'string' ? rawCode : '';
    const message = typeof rawMessage === 'string' ? rawMessage : '';

    if (code === 'INVALID_EMAIL_OR_PASSWORD' || message.toLowerCase().includes('invalid email or password')) {
      return { code: 'INVALID_EMAIL_OR_PASSWORD', message: 'Invalid email or password' };
    }
    if (code === 'USER_ALREADY_EXISTS' || message.toLowerCase().includes('already exists')) {
      return { code: 'USER_ALREADY_EXISTS', message: 'An account with this email already exists' };
    }
    // Preserve backend password validation feedback so the form can show the exact rule that failed.
    if (message.toLowerCase().includes('password must contain') || message.toLowerCase().includes('password must be at least')) {
      return { code: 'WEAK_PASSWORD', message };
    }
    if (code === 'EMAIL_NOT_VERIFIED' || message.toLowerCase().includes('verify your email')) {
      return { code: 'EMAIL_NOT_VERIFIED', message: message || 'Please verify your email address before signing in.' };
    }

    return { code: code || 'UNKNOWN', message: message || fallback };
  } catch {
    return { code: 'UNKNOWN', message: fallback };
  }
};

export interface SignupResponse {
  email: string;
  verificationRequired: boolean;
  verificationMethod?: 'otp' | 'link';
}

export const signUp = async (
  name: string,
  email: string
): Promise<SignupResponse> => {
  try {
    const { data } = await authClient.post('/sign-up/email', { name, email });
    return data;
  } catch (err: any) {
    const authError = parseAuthError(err.response?.data, 'Sign up failed');
    const error = new Error(authError.message);
    (error as any).code = authError.code;
    throw error;
  }
};

export const completeSignup = async (
  token: string,
  password: string,
  confirmPassword: string
): Promise<SessionResponse> => {
  try {
    const { data } = await authClient.post('/complete-signup', { token, password, confirmPassword });
    return data;
  } catch (err: any) {
    const authError = parseAuthError(err.response?.data, 'Failed to set password');
    const error = new Error(authError.message);
    (error as any).code = authError.code;
    throw error;
  }
};

export const verifySignupOtp = async (
  email: string,
  otp: string
): Promise<{ token: string }> => {
  try {
    const { data } = await authClient.post('/verify-signup-otp', { email, otp });
    return data;
  } catch (err: any) {
    const authError = parseAuthError(err.response?.data, 'Invalid or expired verification code');
    const error = new Error(authError.message);
    (error as any).code = authError.code;
    throw error;
  }
};

export const signIn = async (
  email: string,
  password: string
): Promise<SessionResponse> => {
  try {
    const { data } = await authClient.post('/sign-in/email', { email, password });
    return data;
  } catch (err: any) {
    const authError = parseAuthError(err.response?.data, 'Sign in failed');
    const error = new Error(authError.message);
    (error as any).code = authError.code;
    throw error;
  }
};

/**
 * Treats any failure as "not authenticated" so app bootstrap can handle missing
 * or expired cookies without special-case error handling.
 *
 * Deduped: concurrent callers (AuthGuard + UserProvider, StrictMode double-
 * effects, overlay window) share a single in-flight request instead of each
 * firing their own. Keeps hosted /api/auth/get-session calls to 1 per burst.
 */
let _getSessionPromise: Promise<SessionResponse | null> | null = null;
export const getSession = (): Promise<SessionResponse | null> => {
  if (!_getSessionPromise) {
    _getSessionPromise = authClient.get('/get-session')
      .then(({ data }) => (data?.user ? data : null))
      .catch(() => null)
      .finally(() => { _getSessionPromise = null; });
  }
  return _getSessionPromise;
};

/**
 * Ends the authenticated backend session, then resets the active-user marker
 * used to scope local storage to a signed-in account.
 */
export const signOut = async (): Promise<void> => {
  try {
    // Prefer the composite logout endpoint because it tears down OpenCode state as well as auth.
    await authClient.post('/logout');
  } catch {
    // Fall back to auth-only sign-out if the broader logout path is unavailable.
    await authClient.post('/sign-out');
  }
  // Wipe the local-token bridge so the bundled backend no longer trusts the
  // cached JWT after sign-out.
  await clearLocalToken();
  // Reset to shared storage keys so pre-auth screens read the default values again.
  const { setActiveUserId } = await import('../utils/userStorage');
  setActiveUserId(null);
};

/**
 * Hands the Google OAuth flow off to the user's default browser. The
 * desktop app receives the completed session via the `crux://signin`
 * deep link wired in electron/main.js — keeping the OAuth surface out
 * of our own webview (cookies, password autofill, MFA prompts all live
 * in the user's real browser, not Electron).
 *
 * Browser-only dev (no electronAPI) keeps the legacy in-page redirect
 * so storyboard/Vite previews still work without an Electron host.
 */
export const googleSignIn = (): void => {
  const url = buildAuthUrl('/login/google');
  const electron = electronApi() as { openExternalUrl?: (url: string) => void } | undefined;
  if (electron?.openExternalUrl) {
    electron.openExternalUrl(url);
    return;
  }
  window.location.href = url;
};

/**
 * Requests a new JWT from the hosted backend using the current better-auth
 * session cookie. Caller is responsible for persisting + forwarding it; see
 * ensureLocalToken() for the full acquire-store-push flow.
 */
export const issueLocalToken = async (): Promise<string | null> => {
  try {
    const { data } = await hostedApi.post('/api/local-token/issue');
    return typeof data?.token === 'string' ? data.token : null;
  } catch {
    return null;
  }
};

/**
 * End-to-end JWT bridge for the current session. Runs on every session
 * refresh — it is idempotent and cheap.
 *
 *   1. Read cached JWT from Electron safeStorage.
 *   2. If missing (or force=true), request one from hosted /api/local-token/issue
 *      (requires a valid better-auth cookie — getSession() just ran so we
 *      should have it).
 *   3. Push the JWT into the running local backend via /api/internal/set-token
 *      so subsequent local calls carry authorization via cachedBootstrapToken
 *      without every consumer needing to attach the header (C14 wires a
 *      belt-and-suspenders axios interceptor too).
 *
 * Pass { force: true } to bypass the safeStorage cache and mint a fresh
 * token — used after Crux Pro purchase so the new JWT carries `paid: true`
 * and the local backend's chat gate unlocks without restart.
 *
 * Silently no-ops in a plain-browser dev context where window.electronAPI
 * isn't present.
 */
export const ensureLocalToken = async (
  opts: { force?: boolean } = {},
): Promise<string | null> => {
  const electron = electronApi();
  if (!electron?.getJwt || !electron?.setJwt) return null;

  let token: string | null = null;
  if (!opts.force) {
    token = await electron.getJwt();
  }
  if (!token) {
    token = await issueLocalToken();
    if (!token) return null;
    await electron.setJwt(token);
  }

  // Update the request interceptor cache so every outbound local call
  // carries this as Authorization: Bearer — independent of the backend's
  // bootstrap-token cache, which can be stale across overlay windows or
  // restarts mid-session.
  setLocalBearer(token);

  try {
    await api.post('/internal/set-token', { token });
  } catch (err) {
    // Don't fail the session refresh if the local backend is briefly
    // unreachable — the axios interceptor above will retry with Bearer.
    console.warn('[auth] failed to push JWT to local backend:', err);
  }

  return token;
};

/**
 * Clear the JWT bridge — used during sign-out. Wipes safeStorage and
 * tells the local backend to drop its cached bootstrap token so further
 * requests without a Bearer header 401.
 */
export const clearLocalToken = async (): Promise<void> => {
  setLocalBearer(null);
  const electron = electronApi();
  if (electron?.clearJwt) await electron.clearJwt();
  try {
    await api.post('/internal/set-token', { token: '' });
  } catch {
    // Best-effort — if the local backend is gone there's nothing to clear
  }
};

// ── Email Verification ──

// Safely picks a string message off an axios-style error without letting
// object payloads leak through as "[object Object]".
const pickStringMessage = (err: unknown, fallback: string): string => {
  const data = (err as { response?: { data?: unknown } })?.response?.data;
  if (data && typeof data === 'object') {
    const msg = (data as { message?: unknown }).message;
    if (typeof msg === 'string' && msg) return msg;
  }
  return fallback;
};

export const resendVerification = async (email: string): Promise<{ message: string }> => {
  try {
    const { data } = await authClient.post('/resend-verification', { email });
    return data;
  } catch (err: unknown) {
    throw new Error(pickStringMessage(err, 'Failed to resend verification email'));
  }
};

// ── Forgot Password Flow ──

export const requestPasswordReset = async (email: string): Promise<{ message: string }> => {
  try {
    const { data } = await authClient.post('/forgot-password', { email });
    return data;
  } catch (err: unknown) {
    throw new Error(pickStringMessage(err, 'Failed to send reset code'));
  }
};

export const verifyOtp = async (email: string, otp: string): Promise<{ resetToken: string }> => {
  try {
    const { data } = await authClient.post('/verify-otp', { email, otp });
    return data;
  } catch (err: unknown) {
    throw new Error(pickStringMessage(err, 'Invalid or expired code'));
  }
};

export const resetPassword = async (
  email: string,
  resetToken: string,
  newPassword: string
): Promise<{ message: string }> => {
  try {
    const { data } = await authClient.post('/reset-password', { email, resetToken, newPassword });
    return data;
  } catch (err: any) {
    const authError = parseAuthError(err.response?.data, 'Password reset failed');
    throw new Error(authError.message);
  }
};
