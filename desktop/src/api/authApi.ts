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

// Generic, cause-agnostic copy for any auth attempt that fails because the
// backend is unreachable (network error, 5xx, or our SERVICE_UNAVAILABLE).
const SERVICE_UNAVAILABLE_AUTH_MESSAGE =
  "We're having trouble reaching our servers. Please try again in a few moments.";

const isServiceUnavailable = (err: any): boolean => {
  const status = err?.response?.status;
  return (
    err?.response?.data?.code === 'SERVICE_UNAVAILABLE' ||
    err?.code === 'ERR_NETWORK' ||
    err?.code === 'ECONNABORTED' ||
    (typeof status === 'number' && status >= 500)
  );
};

// Prefer the "servers unavailable" message over a misleading credential error
// when the request never reached a healthy backend.
const toAuthError = (err: any, fallback: string): AuthError =>
  isServiceUnavailable(err)
    ? { code: 'SERVICE_UNAVAILABLE', message: SERVICE_UNAVAILABLE_AUTH_MESSAGE }
    : parseAuthError(err?.response?.data, fallback);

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
    const authError = toAuthError(err, 'Sign up failed');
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
    const authError = toAuthError(err, 'Failed to set password');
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
    const authError = toAuthError(err, 'Invalid or expired verification code');
    const error = new Error(authError.message);
    (error as any).code = authError.code;
    throw error;
  }
};

// Password-valid sign-ins no longer return a session directly — the backend
// withholds it until the emailed login code is verified via verifyLoginOtp.
export interface SignInResponse {
  status?: 'LOGIN_OTP_REQUIRED';
}

export const signIn = async (
  email: string,
  password: string
): Promise<SignInResponse> => {
  try {
    const { data } = await authClient.post('/sign-in/email', { email, password });
    return data;
  } catch (err: any) {
    const authError = toAuthError(err, 'Sign in failed');
    const error = new Error(authError.message);
    (error as any).code = authError.code;
    throw error;
  }
};

export const verifyLoginOtp = async (
  email: string,
  password: string,
  otp: string
): Promise<SessionResponse> => {
  try {
    const { data } = await authClient.post('/verify-login-otp', { email, password, otp });
    return data;
  } catch (err: any) {
    const authError = toAuthError(err, 'Invalid or expired verification code');
    const error = new Error(authError.message);
    (error as any).code = authError.code;
    throw error;
  }
};

export const resendLoginOtp = async (
  email: string,
  password: string
): Promise<{ message: string }> => {
  try {
    const { data } = await authClient.post('/resend-login-otp', { email, password });
    return data;
  } catch (err: unknown) {
    throw new Error(pickStringMessage(err, 'Failed to resend the verification code'));
  }
};

// Three distinct outcomes a session check can have. The split matters during a
// backend outage: an `unavailable` result must NOT be treated as logged-out,
// or a transient blip would bounce a signed-in user to a login they also can't
// complete.
export type SessionState =
  | { status: 'authenticated'; session?: SessionResponse }
  | { status: 'unauthenticated' }
  | { status: 'unavailable' };

/**
 * Resolves the current session into authenticated / unauthenticated /
 * unavailable. Goes through the backend's /api/session-state probe rather than
 * better-auth's /get-session, because the latter can't distinguish "logged out"
 * from "DB down" (it returns 200 + null for both). The probe folds in an
 * explicit DB health check and the stateless token so the verdict is reliable.
 * `session` is absent in the degraded (DB-down, token-only) case.
 *
 * Deduped: concurrent callers (AuthGuard + UserProvider, StrictMode double-
 * effects, overlay window) share a single in-flight request instead of each
 * firing their own.
 */
let _sessionStatePromise: Promise<SessionState> | null = null;
export const resolveSessionState = (): Promise<SessionState> => {
  if (!_sessionStatePromise) {
    _sessionStatePromise = hostedApi.get('/api/session-state')
      .then(({ data }): SessionState => {
        if (data?.status === 'authenticated') return { status: 'authenticated', session: data.session };
        if (data?.status === 'unauthenticated') return { status: 'unauthenticated' };
        return { status: 'unavailable' };
      })
      // The probe itself being unreachable (network/5xx) is itself an outage.
      .catch((): SessionState => ({ status: 'unavailable' }))
      .finally(() => { _sessionStatePromise = null; });
  }
  return _sessionStatePromise;
};

/**
 * Back-compat accessor for callers that only care "do we have a session or
 * not" and treat both unauthenticated and unavailable as null.
 */
export const getSession = async (): Promise<SessionResponse | null> => {
  const state = await resolveSessionState();
  return state.status === 'authenticated' ? (state.session ?? null) : null;
};

/** True if a JWT is cached in safeStorage — i.e. this user has signed in before. */
export const hasStoredToken = async (): Promise<boolean> => {
  const electron = electronApi();
  if (!electron?.getJwt) return false;
  try {
    return !!(await electron.getJwt());
  } catch {
    return false;
  }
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
// Push the JWT into the running local backend. The backend signature-verifies
// it, so 'invalid' distinguishes a dead cached token (e.g. issued under a
// rotated signing key) from the backend simply being unreachable.
const pushTokenToLocalBackend = async (token: string): Promise<'ok' | 'invalid' | 'unreachable'> => {
  try {
    await api.post('/internal/set-token', { token });
    return 'ok';
  } catch (err) {
    const status = (err as { response?: { status?: number } })?.response?.status;
    return status === 401 ? 'invalid' : 'unreachable';
  }
};

export const ensureLocalToken = async (
  opts: { force?: boolean } = {},
): Promise<string | null> => {
  const electron = electronApi();
  if (!electron?.getJwt || !electron?.setJwt) return null;

  let token: string | null = null;
  let fromCache = false;
  if (!opts.force) {
    token = await electron.getJwt();
    fromCache = token !== null && token.length > 0;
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

  let push = await pushTokenToLocalBackend(token);

  // A cached token the local backend rejects can never become valid again —
  // without this re-mint the app would retry it forever (the zombie-device
  // failure mode: a pre-key-rotation token storming hosted with 401s).
  if (push === 'invalid' && fromCache) {
    if (electron.clearJwt) await electron.clearJwt();
    token = await issueLocalToken();
    if (!token) return null;
    await electron.setJwt(token);
    setLocalBearer(token);
    push = await pushTokenToLocalBackend(token);
  }

  if (push === 'unreachable') {
    // Don't fail the session refresh if the local backend is briefly
    // unreachable — the axios interceptor above will retry with Bearer.
    console.warn('[auth] failed to push JWT to local backend');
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
    const authError = toAuthError(err, 'Password reset failed');
    throw new Error(authError.message);
  }
};
