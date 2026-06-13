/** Fetches the authenticated user on mount and broadcasts a storage-ready event for user-scoped contexts. */

import { createContext, useContext, useState, useEffect, useCallback, useRef, type ReactNode } from 'react';
import { getSession, ensureLocalToken, type AuthUser } from '../api/authApi';
import { setActiveUserId } from '../utils/userStorage';

interface UserContextValue {
  user: AuthUser | null;
}

const UserContext = createContext<UserContextValue>({ user: null });

export function UserProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const userIdRef = useRef<string | null>(null);

  const refreshSession = useCallback(async () => {
    const session = await getSession();
    if (session?.user) {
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

  return <UserContext.Provider value={{ user }}>{children}</UserContext.Provider>;
}

export function useUser() {
  return useContext(UserContext);
}
