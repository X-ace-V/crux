import { createContext, useContext, useState, useEffect, useCallback, type ReactNode } from 'react';
import { HOSTED_URL } from '../lib/constants';
import { setActiveUserId } from '../lib/userStorage';
import { refreshLocalToken, clearLocalToken, setLocalToken, decodeTokenPaid } from '../lib/localToken';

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
  /** Crux Pro entitlement, read from the local-token `paid` claim. Gates the
   *  entire agent surface — false means the sidepanel shows the upgrade prompt
   *  and the backend 402s every /agent/* call. */
  isPaid: boolean;
  isLoading: boolean;
  error: string | null;
  signIn: (email: string, password: string) => Promise<void>;
  signOut: () => Promise<void>;
  googleSignIn: () => void;
  /** Completes auth state after a successful desktop pairing handshake —
   *  caller passes the minted JWT + user object; we install them without
   *  going through the hosted cookie flow. */
  finalizePairedSignIn: (payload: PairingSignIn) => Promise<void>;
  /** Re-mint the local token from hosted and re-read its `paid` claim. Called
   *  by the upgrade prompt's "I've upgraded" button so a fresh purchase lifts
   *  the gate without a manual reload. Returns the new paid state. */
  recheckPaid: () => Promise<boolean>;
  clearError: () => void;
}

const AuthContext = createContext<AuthContextValue>(null!);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [isPaid, setIsPaid] = useState(false);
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
            // request-driven refresh lands. The fresh token also carries the
            // current `paid` claim, which drives the upgrade gate.
            const token = await refreshLocalToken().catch(() => null);
            setIsPaid(decodeTokenPaid(token));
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
      const token = await refreshLocalToken();
      setIsPaid(decodeTokenPaid(token));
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
    setIsPaid(false);
    setActiveUserId(null);
  }, []);

  const googleSignIn = useCallback(() => {
    window.location.href = `${HOSTED_URL}/api/auth/login/google`;
  }, []);

  const finalizePairedSignIn = useCallback(async ({ token, user: pairedUser }: PairingSignIn) => {
    await setLocalToken(token);
    setIsPaid(decodeTokenPaid(token));
    setUser(pairedUser);
    setActiveUserId(pairedUser.id);
    window.dispatchEvent(new Event('user-storage-ready'));
  }, []);

  // Hosted-session users get a fresh `paid` claim straight from /issue. Paired
  // users have no hosted cookie here, so re-issue is a no-op for them — they
  // re-pair from the desktop app (which mints a token with the new claim) to
  // unlock. Either way this reflects the latest known entitlement.
  const recheckPaid = useCallback(async (): Promise<boolean> => {
    const token = await refreshLocalToken().catch(() => null);
    const paid = decodeTokenPaid(token);
    setIsPaid(paid);
    return paid;
  }, []);

  const clearError = useCallback(() => setError(null), []);

  return (
    <AuthContext.Provider value={{
      user,
      isAuthenticated: !!user,
      isPaid,
      isLoading,
      error,
      signIn,
      signOut,
      googleSignIn,
      finalizePairedSignIn,
      recheckPaid,
      clearError,
    }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  return useContext(AuthContext);
}
