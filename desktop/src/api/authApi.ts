import hostedApi, { getHostedBaseUrl } from './hostedClient';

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
    const code = responseData?.code || responseData?.error?.code || '';
    const message = responseData?.message || responseData?.error?.message || '';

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
  user: AuthUser;
  verificationRequired?: boolean;
  session?: AuthSession;
}

export const signUp = async (
  name: string,
  email: string,
  password: string
): Promise<SignupResponse> => {
  try {
    const { data } = await authClient.post('/sign-up/email', { name, email, password });
    return data;
  } catch (err: any) {
    const authError = parseAuthError(err.response?.data, 'Sign up failed');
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
 */
export const getSession = async (): Promise<SessionResponse | null> => {
  try {
    const { data } = await authClient.get('/get-session');
    if (!data?.user) return null;
    return data;
  } catch {
    return null;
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
  // Reset to shared storage keys so pre-auth screens read the default values again.
  const { setActiveUserId } = await import('../utils/userStorage');
  setActiveUserId(null);
};

/**
 * Performs a full-page redirect to the backend OAuth entrypoint.
 */
export const googleSignIn = (): void => {
  window.location.href = buildAuthUrl('/login/google');
};

// ── Email Verification ──

export const resendVerification = async (email: string): Promise<{ message: string }> => {
  try {
    const { data } = await authClient.post('/resend-verification', { email });
    return data;
  } catch (err: any) {
    const message = err.response?.data?.message || 'Failed to resend verification email';
    throw new Error(message);
  }
};

// ── Forgot Password Flow ──

export const requestPasswordReset = async (email: string): Promise<{ message: string }> => {
  try {
    const { data } = await authClient.post('/forgot-password', { email });
    return data;
  } catch (err: any) {
    const message = err.response?.data?.message || 'Failed to send reset code';
    throw new Error(message);
  }
};

export const verifyOtp = async (email: string, otp: string): Promise<{ resetToken: string }> => {
  try {
    const { data } = await authClient.post('/verify-otp', { email, otp });
    return data;
  } catch (err: any) {
    const message = err.response?.data?.message || 'Invalid or expired code';
    throw new Error(message);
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
