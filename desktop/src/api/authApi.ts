// api/authApi.ts

const AUTH_API_URL = 'http://localhost:3000/api/auth';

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
  token: string;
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
 * Parse better-auth error response into a typed AuthError
 */
const parseAuthError = async (response: Response, fallback: string): Promise<AuthError> => {
  try {
    const body = await response.text();
    const data = JSON.parse(body);
    const code = data?.code || data?.error?.code || '';
    const message = data?.message || data?.error?.message || '';

    // Map known better-auth error codes to user-friendly messages
    if (code === 'USER_NOT_FOUND' || message.toLowerCase().includes('user not found')) {
      return { code: 'USER_NOT_FOUND', message: "User doesn't exist" };
    }
    if (code === 'INVALID_PASSWORD' || message.toLowerCase().includes('invalid password')) {
      return { code: 'INVALID_PASSWORD', message: 'Incorrect password' };
    }
    if (code === 'INVALID_EMAIL_OR_PASSWORD' || message.toLowerCase().includes('invalid email or password')) {
      return { code: 'INVALID_EMAIL_OR_PASSWORD', message: 'Invalid email or password' };
    }
    if (code === 'USER_ALREADY_EXISTS' || message.toLowerCase().includes('already exists')) {
      return { code: 'USER_ALREADY_EXISTS', message: 'An account with this email already exists' };
    }
    if (code === 'INVALID_EMAIL' || message.toLowerCase().includes('invalid email')) {
      return { code: 'INVALID_EMAIL', message: 'Please enter a valid email' };
    }
    if (message.toLowerCase().includes('password') && message.toLowerCase().includes('length')) {
      return { code: 'WEAK_PASSWORD', message: 'Password must be at least 8 characters' };
    }

    return { code: code || 'UNKNOWN', message: message || fallback };
  } catch {
    return { code: 'UNKNOWN', message: fallback };
  }
};

/**
 * Sign up with name, email, and password
 */
export const signUp = async (
  name: string,
  email: string,
  password: string
): Promise<SessionResponse> => {
  const response = await fetch(`${AUTH_API_URL}/sign-up/email`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'include',
    body: JSON.stringify({ name, email, password }),
  });

  if (!response.ok) {
    const authError = await parseAuthError(response, 'Sign up failed');
    const err = new Error(authError.message);
    (err as any).code = authError.code;
    throw err;
  }

  return response.json();
};

/**
 * Sign in with email and password
 */
export const signIn = async (
  email: string,
  password: string
): Promise<SessionResponse> => {
  const response = await fetch(`${AUTH_API_URL}/sign-in/email`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'include',
    body: JSON.stringify({ email, password }),
  });

  if (!response.ok) {
    const authError = await parseAuthError(response, 'Sign in failed');
    const err = new Error(authError.message);
    (err as any).code = authError.code;
    throw err;
  }

  return response.json();
};

/**
 * Get current session (checks if user is logged in via cookie)
 */
export const getSession = async (): Promise<SessionResponse | null> => {
  try {
    const response = await fetch(`${AUTH_API_URL}/get-session`, {
      credentials: 'include',
    });

    if (!response.ok) return null;

    const data = await response.json();
    if (!data?.user) return null;
    return data;
  } catch {
    return null;
  }
};

/**
 * Sign out and clear session cookie
 */
export const signOut = async (): Promise<void> => {
  await fetch(`${AUTH_API_URL}/sign-out`, {
    method: 'POST',
    credentials: 'include',
  });
};

/**
 * Redirect to Google OAuth sign-in page
 */
export const googleSignIn = (): void => {
  window.location.href = `${AUTH_API_URL}/login/google`;
};
