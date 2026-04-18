import { createContext, useContext, useState, useEffect, useCallback, type ReactNode } from 'react';
import { HOSTED_URL } from '../lib/constants';
import { setActiveUserId } from '../lib/userStorage';
import { refreshLocalToken, clearLocalToken, setLocalToken } from '../lib/localToken';

interface User {
  id: string;
  name: string;
  email: string;
  slug?: string;
}

interface PairingSignIn {
  token: string;
  user: User;
}

interface AuthContextValue {
  user: User | null;
  isAuthenticated: boolean;
  isLoading: boolean;
  error: string | null;
  signIn: (email: string, password: string) => Promise<void>;
  signOut: () => Promise<void>;
  googleSignIn: () => void;
  /** Completes auth state after a successful desktop pairing handshake —
   *  caller passes the minted JWT + user object; we install them without
   *  going through the hosted cookie flow. */
  finalizePairedSignIn: (payload: PairingSignIn) => Promise<void>;
  clearError: () => void;
}

const AuthContext = createContext<AuthContextValue>(null!);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Check session on mount
  useEffect(() => {
    (async () => {
      try {
        const res = await fetch(`${HOSTED_URL}/api/auth/get-session`, {
          credentials: 'include',
        });
        if (res.ok) {
          const data = await res.json();
          if (data.user) {
            setUser(data.user);
            setActiveUserId(data.user.id);
            // Mint a local-backend JWT while the session cookie is still warm.
            // Without this every /agent/* call would 401 until the first
            // request-driven refresh lands.
            refreshLocalToken().catch(() => {});
            window.dispatchEvent(new Event('user-storage-ready'));
          }
        }
      } catch {
        // Not authenticated
      } finally {
        setIsLoading(false);
      }
    })();
  }, []);

  const signIn = useCallback(async (email: string, password: string) => {
    setError(null);
    try {
      const res = await fetch(`${HOSTED_URL}/api/auth/sign-in/email`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ email, password }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.message || data.error || 'Sign in failed');
      }
      setUser(data.user);
      setActiveUserId(data.user.id);
      await refreshLocalToken();
      window.dispatchEvent(new Event('user-storage-ready'));
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Sign in failed';
      setError(msg);
      throw err;
    }
  }, []);

  const signOut = useCallback(async () => {
    try {
      await fetch(`${HOSTED_URL}/api/auth/sign-out`, {
        method: 'POST',
        credentials: 'include',
      });
    } catch {
      // ignore
    }
    await clearLocalToken();
    setUser(null);
    setActiveUserId(null);
  }, []);

  const googleSignIn = useCallback(() => {
    window.location.href = `${HOSTED_URL}/api/auth/login/google`;
  }, []);

  const finalizePairedSignIn = useCallback(async ({ token, user: pairedUser }: PairingSignIn) => {
    await setLocalToken(token);
    setUser(pairedUser);
    setActiveUserId(pairedUser.id);
    window.dispatchEvent(new Event('user-storage-ready'));
  }, []);

  const clearError = useCallback(() => setError(null), []);

  return (
    <AuthContext.Provider value={{
      user,
      isAuthenticated: !!user,
      isLoading,
      error,
      signIn,
      signOut,
      googleSignIn,
      finalizePairedSignIn,
      clearError,
    }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  return useContext(AuthContext);
}
