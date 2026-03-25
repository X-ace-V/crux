import { createContext, useContext, useState, useEffect, type ReactNode } from 'react';
import { getSession, type AuthUser } from '../api/authApi';

interface UserContextValue {
  user: AuthUser | null;
}

const UserContext = createContext<UserContextValue>({ user: null });

export function UserProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);

  useEffect(() => {
    getSession().then((session) => {
      if (session?.user) setUser(session.user);
    });
  }, []);

  return <UserContext.Provider value={{ user }}>{children}</UserContext.Provider>;
}

export function useUser() {
  return useContext(UserContext);
}
