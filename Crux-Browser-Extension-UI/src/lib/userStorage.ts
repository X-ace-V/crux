// lib/userStorage.ts
// Per-user localStorage wrapper for the extension UI.
// Prefixes keys with active user ID for isolation between accounts.

let activeUserId: string | null = null;

const PREFIX = 'crux';

function scopedKey(key: string): string {
  return activeUserId ? `${PREFIX}:${activeUserId}:${key}` : key;
}

export function setActiveUserId(id: string | null): void {
  activeUserId = id;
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
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function setItem(key: string, value: string): void {
  try {
    localStorage.setItem(scopedKey(key), value);
  } catch { /* private browsing */ }
}

export function removeItem(key: string): void {
  try {
    localStorage.removeItem(scopedKey(key));
  } catch { /* private browsing */ }
}
