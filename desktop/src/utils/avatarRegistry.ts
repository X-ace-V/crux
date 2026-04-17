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
  'Mischief Meow',
] as const;

export type AvatarName = (typeof AVATAR_OPTIONS)[number];
export type AvatarState = 'idle' | 'typing' | 'working';

const AVATAR_STORAGE_KEY = 'crux-avatar';

/** Fired on the window when the stored avatar changes. Consumers that rendered before
 *  auth resolved (notably the pre-login overlay window) also listen to `user-storage-ready`. */
export const AVATAR_CHANGE_EVENT = 'crux-avatar-change';

/** Avatars that stay fixed at the right end and don't walk/run. */
const STATIONARY_AVATARS: ReadonlySet<string> = new Set([
  'Merchant Marco', 'Bazaar Betty', 'Haggle Hans',
  'Mischief Meow',
]);

export function isStationaryAvatar(name: string): boolean {
  return STATIONARY_AVATARS.has(name);
}

/** Per-avatar render layout. Normalizes visual size across webp source files
 *  whose native canvas dimensions vary (32x40 → 256x256) and compensates for
 *  transparent padding below the sprite's feet. `offsetY` is applied as CSS
 *  `bottom` on the img — negative pushes the sprite down onto the bar. */
export type AvatarLayout = {
  width: number;
  height: number;
  offsetY: number;
  /** True if the sprite's default pose faces left. Flips the walk-direction transform. */
  facesLeft?: boolean;
};

const DEFAULT_LAYOUT: AvatarLayout = { width: 70, height: 70, offsetY: 0 };

const AVATAR_LAYOUT: Partial<Record<string, AvatarLayout>> = {
  // 256x256 canvas — sprite occupies a small region, upscale the render box.
  'Ink Rebel':   { width: 130, height: 130, offsetY: 0 },
  'Spray Nova':  { width: 130, height: 130, offsetY: 0 },
  'Tag Master':  { width: 130, height: 130, offsetY: 0 },

  // 64x64 canvas with ~17/64 transparent padding below feet → ~15px at 55 render height.
  'Marmalade':   { width: 55, height: 55, offsetY: -15, facesLeft: true },
  'Shadow Paws': { width: 55, height: 55, offsetY: -15, facesLeft: true },
  'Snowwhisker': { width: 55, height: 55, offsetY: -15, facesLeft: true },
  'Duskwing':    { width: 55, height: 55, offsetY: -16 },

  // 45x64 canvas — ~4/64 padding below feet.
  'Bun Bun':     { width: 39, height: 55, offsetY: -5 },

  // 32x40 canvas with ~8/40 padding below feet → ~11px at 55 render height.
  'Golden Boy':  { width: 44, height: 55, offsetY: -12, facesLeft: true },

  'Mischief Meow': { width: 45, height: 45, offsetY: 0 },
};

export function getAvatarLayout(name: string): AvatarLayout {
  return AVATAR_LAYOUT[name] ?? DEFAULT_LAYOUT;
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
  if (webpModules[webpKey]) return webpModules[webpKey];
  // Fallback: single-state avatars only ship `idle.webp` — use it for every state
  // so the sprite stays visible during typing/working instead of disappearing.
  const idleKey = `/src/assets/avatars/${name}/idle.webp`;
  return webpModules[idleKey] || '';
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
  try { window.dispatchEvent(new Event(AVATAR_CHANGE_EVENT)); } catch { /* SSR */ }
}
