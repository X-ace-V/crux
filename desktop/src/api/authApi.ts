// api/authApi.ts

import axios from 'axios';
import { API_BASE_URL } from './axiosClient';

const AUTH_API_URL = `${API_BASE_URL}/auth`;

const authClient = axios.create({
  baseURL: AUTH_API_URL,
  withCredentials: true,
});

export interface AuthUser {
  id: string;
  name: string | null;
  email: string;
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
 * Parse better-auth error response into a typed AuthError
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
    // Password strength errors from our custom backend validation
    if (message.toLowerCase().includes('password must contain') || message.toLowerCase().includes('password must be at least')) {
      return { code: 'WEAK_PASSWORD', message };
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

/**
 * Sign in with email and password
 */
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
 * Get current session (checks if user is logged in via cookie)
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
 * Sign out: stops user's backend sessions, clears auth cookie
 */
export const signOut = async (): Promise<void> => {
  try {
    // Call logout endpoint which stops OpenCode sessions + signs out
    await authClient.post('/logout');
  } catch {
    // Fallback: direct sign-out if logout endpoint fails
    await authClient.post('/sign-out');
  }
  // Clear active user so storage falls back to global keys (login page defaults)
  const { setActiveUserId } = await import('../utils/userStorage');
  setActiveUserId(null);
};

/**
 * Redirect to Google OAuth sign-in page
 */
export const googleSignIn = (): void => {
  window.location.href = `${AUTH_API_URL}/login/google`;
};
