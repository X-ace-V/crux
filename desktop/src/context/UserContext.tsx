import { createContext, useContext, useState, useEffect, type ReactNode } from 'react';
import { getSession, type AuthUser } from '../api/authApi';
import { setActiveUserId } from '../utils/userStorage';

interface UserContextValue {
  user: AuthUser | null;
}

const UserContext = createContext<UserContextValue>({ user: null });

export function UserProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);

  useEffect(() => {
    getSession().then((session) => {
      if (session?.user) {
        setUser(session.user);
        setActiveUserId(session.user.id);
        // Notify contexts that user-scoped storage is now available
        window.dispatchEvent(new Event('user-storage-ready'));
      }
    });
  }, []);

  return <UserContext.Provider value={{ user }}>{children}</UserContext.Provider>;
}

export function useUser() {
  return useContext(UserContext);
}
