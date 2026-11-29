/** Provides the single local user and broadcasts a storage-ready event for user-scoped contexts. */

import { createContext, useContext, useEffect, useMemo, type ReactNode } from 'react';
import { setActiveUserId } from '../utils/userStorage';
import { getSettingsProfile } from '../api/settingsProfileApi';
import { useSettingsResource } from '../lib/settingsCache';

/** No accounts: the id only scopes this install's localStorage prefs. */
export interface LocalUser {
  id: string;
  name: string | null;
}

interface UserContextValue {
  user: LocalUser | null;
  /** Gates background loops (SSE reconnect, status polls). Always true locally. */
  authActive: boolean;
}

const LOCAL_USER_ID_KEY = 'crux_local_user_id';
// Hosted-login builds scoped prefs as `crux:<32-char account id>:<key>`.
const LEGACY_SCOPED_KEY = /^crux:([A-Za-z0-9]{32}):/;

/** Reuses the old account id when upgrading so theme/model/etc. prefs carry over; else 'local'. */
const resolveLocalUserId = (): string => {
  try {
    const saved = localStorage.getItem(LOCAL_USER_ID_KEY);
    if (saved) return saved;
    const counts = new Map<string, number>();
    for (let i = 0; i < localStorage.length; i++) {
      const id = localStorage.key(i)?.match(LEGACY_SCOPED_KEY)?.[1];
      if (id) counts.set(id, (counts.get(id) ?? 0) + 1);
    }
    // Several old accounts on this machine: keep the one with the most prefs.
    const legacyId = [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
    const id = legacyId ?? 'local';
    localStorage.setItem(LOCAL_USER_ID_KEY, id);
    return id;
  } catch {
    return 'local';
  }
};

const localUser: LocalUser = { id: resolveLocalUserId(), name: null };
setActiveUserId(localUser.id);

const UserContext = createContext<UserContextValue>({ user: localUser, authActive: true });

export function UserProvider({ children }: { children: ReactNode }) {
  // Name comes from Settings → General ("What should Crux call you?"); same cache key, so saves show up live.
  const { data: profile } = useSettingsResource('settings:profile', getSettingsProfile, { persist: true, revalidate: true });
  const name = profile?.preferredName.trim() || null;
  const user = useMemo(() => ({ ...localUser, name }), [name]);

  // Signal other contexts (Theme, Workspace) that user-scoped storage keys are ready.
  useEffect(() => {
    window.dispatchEvent(new Event('user-storage-ready'));
  }, []);

  return <UserContext.Provider value={{ user, authActive: true }}>{children}</UserContext.Provider>;
}

export function useUser() {
  return useContext(UserContext);
}
