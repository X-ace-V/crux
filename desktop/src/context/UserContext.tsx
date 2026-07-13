/** Fetches the authenticated user on mount and broadcasts a storage-ready event for user-scoped contexts. */

import { createContext, useContext, useState, useEffect, useCallback, useRef, type ReactNode } from 'react';
import { getSession, ensureLocalToken, hasStoredToken, type AuthUser } from '../api/authApi';
import { setActiveUserId } from '../utils/userStorage';

interface UserContextValue {
  user: AuthUser | null;
  /** Gates authenticated background loops (SSE reconnect, status polls).
   *  False while genuinely signed out — no hosted session AND no stored JWT.
   *  Stays true in degraded mode (hosted unreachable but a JWT is cached) so
   *  local-backend features keep working through hosted outages. The overlay
   *  window is pre-created at boot and never unmounts, so this flag — not
   *  unmounting — is what stops its loops after sign-out. */
  authActive: boolean;
}

const UserContext = createContext<UserContextValue>({ user: null, authActive: true });

export function UserProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [authActive, setAuthActive] = useState(true);
  const userIdRef = useRef<string | null>(null);

  const refreshSession = useCallback(async () => {
    const session = await getSession();
    if (session?.user) {
      setAuthActive(true);
      // Skip work if the same user is already loaded (overlay re-activation case)
      if (userIdRef.current === session.user.id) return;
      userIdRef.current = session.user.id;
      setUser(session.user);
      setActiveUserId(session.user.id);
      // Bridge the hosted-issued JWT into the local backend's bootstrap token
      // cache. Runs on every fresh session (new login, cold boot with existing
      // cookie, OAuth return). Idempotent and silent on failure — the axios
      // interceptor is the belt-and-suspenders fallback.
      void ensureLocalToken();
      // Signal other contexts (Theme, Workspace) that user-scoped storage keys are ready
      window.dispatchEvent(new Event('user-storage-ready'));
    } else {
      // No session: a cached JWT means degraded mode (keep loops alive);
      // no JWT means signed out (park them). Covers the overlay window's
      // pre-login boot, where there is neither.
      setAuthActive(await hasStoredToken());
    }
  }, []);

  useEffect(() => {
    refreshSession();
  }, [refreshSession]);

  // Overlay window is pre-created at app startup (before login), so its initial
  // getSession() may return null. Re-check whenever the overlay activates so the
  // user is identified once they've signed in via the desktop window.
  useEffect(() => {
    const cleanup = window.electronAPI?.onOverlayActivate?.(() => {
      refreshSession();
    });
    return () => cleanup?.();
  }, [refreshSession]);

  // Sign-in/sign-out happen in the main window's renderer; the overlay window
  // only learns about them through these main-process broadcasts.
  useEffect(() => {
    const cleanupSignedIn = window.electronAPI?.onAuthSignedIn?.(() => {
      void refreshSession();
    });
    const cleanupSignedOut = window.electronAPI?.onAuthSignedOut?.(() => {
      userIdRef.current = null;
      setUser(null);
      setActiveUserId(null);
      setAuthActive(false);
    });
    return () => {
      cleanupSignedIn?.();
      cleanupSignedOut?.();
    };
  }, [refreshSession]);

  return <UserContext.Provider value={{ user, authActive }}>{children}</UserContext.Provider>;
}

export function useUser() {
  return useContext(UserContext);
}
