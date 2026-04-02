const avatarModules = import.meta.glob(
  '/src/assets/avatars/**/*.gif',
  { eager: true, import: 'default' }
) as Record<string, string>;

export const AVATAR_OPTIONS = [
  'chicken', 'crab', 'deno', 'dog', 'fox', 'horse', 'monkey', 'panda', 'rat', 'snake',
] as const;

export type AvatarName = (typeof AVATAR_OPTIONS)[number];
export type AvatarState = 'idle' | 'typing' | 'working';

const AVATAR_STORAGE_KEY = 'crux-avatar';

export function getAvatarGif(name: string, state: AvatarState | 'display'): string {
  const key = `/src/assets/avatars/${name}/${state}.gif`;
  return avatarModules[key] || '';
}

export function getStoredAvatar(): AvatarName | null {
  try {
    const stored = localStorage.getItem(AVATAR_STORAGE_KEY);
    if (stored && (AVATAR_OPTIONS as readonly string[]).includes(stored)) {
      return stored as AvatarName;
    }
  } catch { /* SSR / private browsing */ }
  return null;
}

export function setStoredAvatar(name: AvatarName | null): void {
  try {
    if (name) localStorage.setItem(AVATAR_STORAGE_KEY, name);
    else localStorage.removeItem(AVATAR_STORAGE_KEY);
  } catch { /* SSR / private browsing */ }
}
