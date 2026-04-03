// utils/userStorage.ts
// Per-user localStorage wrapper — prefixes keys with active user ID for isolation.
// Before a user is identified (e.g., login page), reads/writes fall back to global keys.
// On first user-scoped read, migrates any existing global value automatically.

let activeUserId: string | null = null;

const PREFIX = 'crux';

function scopedKey(key: string): string {
  return activeUserId ? `${PREFIX}:${activeUserId}:${key}` : key;
}

export function setActiveUserId(id: string | null): void {
  activeUserId = id;
}

export function getActiveUserId(): string | null {
  return activeUserId;
}

export function getItem(key: string): string | null {
  try {
    if (activeUserId) {
      const userValue = localStorage.getItem(scopedKey(key));
      if (userValue !== null) return userValue;
      // Migration: copy old global key into user-scoped slot on first access
      const globalValue = localStorage.getItem(key);
      if (globalValue !== null) {
        localStorage.setItem(scopedKey(key), globalValue);
        return globalValue;
      }
      return null;
    }
    // No user yet — read global key (login page, initial render)
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function setItem(key: string, value: string): void {
  try {
    localStorage.setItem(scopedKey(key), value);
  } catch { /* SSR / private browsing */ }
}

export function removeItem(key: string): void {
  try {
    localStorage.removeItem(scopedKey(key));
  } catch { /* SSR / private browsing */ }
}
