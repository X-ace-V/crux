import * as userStorage from './userStorage';

const webpModules = import.meta.glob(
  '/src/assets/avatars/**/*.webp',
  { eager: true, import: 'default' }
) as Record<string, string>;

export const AVATAR_OPTIONS = [
  'Merchant Marco', 'Bazaar Betty', 'Haggle Hans',
  'Big Sal', 'Bloodhoof', 'Bloodmaw', 'Captain Voss', 'Countess Nyx', 'Crimson Edge',
  'Euryale', 'Fist of Shadow', 'Frostclaw', 'Hellfire Wraith', 'Ink Rebel', 'Ironhorn',
  'Medusa', 'Mystic Drifter', 'Nightfang', 'Old Rusty', 'Pale Specter', 'Patch',
  'Phantom Strike', 'Private Storm', 'Pyro Sage', 'Ronin Blade', 'Scarlet Fang',
  'Sergeant Rex', 'Shadow Phantom', 'Shogun Kael', 'Silent Arrow', 'Slick Vito',
  'Spray Nova', 'Stheno', 'Stone Charger', 'Tag Master', 'The Turned',
  'Tommy Knuckles', 'Volt Arcanus', 'Wanderer Joe',
  'Marmalade', 'Shadow Paws', 'Snowwhisker',
  'Bun Bun', 'Duskwing', 'Golden Boy',
] as const;

export type AvatarName = (typeof AVATAR_OPTIONS)[number];
export type AvatarState = 'idle' | 'typing' | 'working';

const AVATAR_STORAGE_KEY = 'crux-avatar';

/** Avatars that stay fixed at the right end and don't walk/run. */
const STATIONARY_AVATARS: ReadonlySet<string> = new Set([
  'Merchant Marco', 'Bazaar Betty', 'Haggle Hans',
]);

export function isStationaryAvatar(name: string): boolean {
  return STATIONARY_AVATARS.has(name);
}

/** Build idle-cycle frame list dynamically from webp assets.
 *  Returns all frames except typing/working for any webp-based avatar. */
const _idleCycleCache = new Map<string, string[] | null>();

export function getIdleCycleFrames(name: string): string[] | null {
  if (_idleCycleCache.has(name)) return _idleCycleCache.get(name)!;

  const prefix = `/src/assets/avatars/${name}/`;
  const frames = Object.keys(webpModules)
    .filter(k => k.startsWith(prefix))
    .map(k => k.slice(prefix.length).replace('.webp', ''))
    .filter(f => f !== 'typing' && f !== 'working' && !f.startsWith('Dead') && !f.startsWith('Hurt'));

  const result = frames.length > 1 ? frames : null;
  _idleCycleCache.set(name, result);
  return result;
}

export function getAvatarGif(name: string, state: AvatarState | 'display' | string): string {
  const webpKey = `/src/assets/avatars/${name}/${state}.webp`;
  return webpModules[webpKey] || '';
}

export function getStoredAvatar(): AvatarName | null {
  const stored = userStorage.getItem(AVATAR_STORAGE_KEY);
  if (stored && (AVATAR_OPTIONS as readonly string[]).includes(stored)) {
    return stored as AvatarName;
  }
  return null;
}

export function setStoredAvatar(name: AvatarName | null): void {
  if (name) userStorage.setItem(AVATAR_STORAGE_KEY, name);
  else userStorage.removeItem(AVATAR_STORAGE_KEY);
}
