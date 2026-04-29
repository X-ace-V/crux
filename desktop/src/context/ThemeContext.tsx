/**
 * Theme context — manages light/dark/system mode, light and dark accent palettes,
 * and applies the corresponding CSS variables to :root.
 */

import { createContext, useContext, useState, useEffect, useCallback, useMemo, useRef } from 'react';
import type { ReactNode } from 'react';
import * as userStorage from '../utils/userStorage';

type Theme = 'dark' | 'light';
type ThemeMode = 'dark' | 'light' | 'system';

// Palette shades: 10 = tint (lightest), 20 = hover, 30 = surface, 40 = accent (darkest)
export interface PaletteColors {
  10: string;
  20: string;
  30: string;
  40: string;
}

export interface Palette {
  id: string;
  name: string;
  light: PaletteColors;
}

export interface DarkPalette {
  id: string;
  name: string;
  dark: PaletteColors;
}

export const PALETTES: Palette[] = [
  {
    id: 'default',
    name: 'Default',
    light: { 10: '#E6FADE', 20: '#ddf6d2', 30: '#CAE8BD', 40: '#b9e0a6' },
  },
  {
    id: 'cyan',
    name: 'Cyan',
    light: { 10: '#E3FDFD', 20: '#CBF1F5', 30: '#A6E3E9', 40: '#71C9CE' },
  },
  {
    id: 'stone',
    name: 'Stone',
    light: { 10: '#FBF0F0', 20: '#DFD3D3', 30: '#B8B0B0', 40: '#7C7575' },
  },
  {
    id: 'lavender',
    name: 'Lavender',
    light: { 10: '#F1EAFF', 20: '#E5D4FF', 30: '#DCBFFF', 40: '#D0A2F7' },
  },
  {
    id: 'sand',
    name: 'Sand',
    light: { 10: '#F8F3D9', 20: '#EBE5C2', 30: '#D4CEA8', 40: '#A89F72' },
  },
];

// Dark shades: 10 = tint, 20 = hover, 30 = surface, 40 = accent
export const DARK_PALETTES: DarkPalette[] = [
  {
    id: 'dark-default',
    name: 'Default',
    dark: { 10: '#1E1E1E', 20: '#262626', 30: '#3B3B3B', 40: '#FFFFFF' },
  },
  {
    id: 'dark-rose',
    name: 'Rose',
    dark: { 10: '#412B33', 20: '#53353F', 30: '#6E4352', 40: '#C8728F' },
  },
  {
    id: 'dark-lavender',
    name: 'Lavender',
    dark: { 10: '#3C3643', 20: '#4C4456', 30: '#645872', 40: '#B39CD0' },
  },
  {
    id: 'dark-ember',
    name: 'Ember',
    dark: { 10: '#4F200F', 20: '#66250D', 30: '#8A2D0A', 40: '#FF4500' },
  },
  {
    id: 'dark-coral',
    name: 'Coral',
    dark: { 10: '#4F2B27', 20: '#66342F', 30: '#8A423B', 40: '#FF6F61' },
  },
];

export interface FontOption {
  id: string;
  name: string;
  family: string;
}

export const FONT_OPTIONS: FontOption[] = [
  { id: 'satoshi', name: 'Satoshi', family: 'Satoshi' },
  { id: 'geist-mono', name: 'Geist Mono', family: 'GeistMono' },
  { id: 'geist-pixel', name: 'Geist Pixel', family: 'GeistPixel' },
  { id: 'montserrat', name: 'Montserrat', family: 'Montserrat' },
  { id: 'courier', name: 'Courier', family: "'Courier New', Courier" },
];

interface ThemeContextType {
  theme: Theme;
  themeMode: ThemeMode;
  setThemeMode: (mode: ThemeMode) => void;
  paletteId: string;
  setPaletteId: (id: string) => void;
  darkPaletteId: string;
  setDarkPaletteId: (id: string) => void;
  fontId: string;
  setFontId: (id: string) => void;
}

const ThemeContext = createContext<ThemeContextType | undefined>(undefined);

/** Resolve system preference to light/dark */
const getSystemTheme = (): Theme =>
  window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';

/** Apply light palette CSS variables to :root */
const applyLightPalette = (palette: Palette) => {
  const root = document.documentElement;
  root.style.setProperty('--color-accent-tint', palette.light[10]);
  root.style.setProperty('--color-accent-hover', palette.light[20]);
  root.style.setProperty('--color-accent-surface', palette.light[30]);
  root.style.setProperty('--color-accent', palette.light[40]);
};

/** Apply dark palette CSS variables to :root */
const applyDarkPalette = (palette: DarkPalette) => {
  const root = document.documentElement;
  root.style.setProperty('--color-accent-dark-tint', palette.dark[10]);
  root.style.setProperty('--color-accent-dark-hover', palette.dark[20]);
  root.style.setProperty('--color-accent-dark-surface', palette.dark[30]);
  root.style.setProperty('--color-accent-dark', palette.dark[40]);
};

export const ThemeProvider = ({ children }: { children: ReactNode }) => {
  const [themeMode, setThemeModeState] = useState<ThemeMode>(() => {
    return (userStorage.getItem('crux-theme-mode') as ThemeMode) || 'dark';
  });

  const [theme, setTheme] = useState<Theme>(() => {
    const mode = (userStorage.getItem('crux-theme-mode') as ThemeMode) || 'dark';
    if (mode === 'system') return getSystemTheme();
    return mode;
  });

  const [paletteId, setPaletteIdState] = useState<string>(() => {
    return userStorage.getItem('crux-palette') || 'default';
  });

  const [darkPaletteId, setDarkPaletteIdState] = useState<string>(() => {
    return userStorage.getItem('crux-dark-palette') || 'dark-default';
  });

  const [fontId, setFontIdState] = useState<string>(() => {
    return userStorage.getItem('crux-font') || 'satoshi';
  });

  // Re-read preferences once the user identity resolves (keys are user-scoped)
  useEffect(() => {
    const handleUserReady = () => {
      const savedMode = (userStorage.getItem('crux-theme-mode') as ThemeMode) || 'dark';
      setThemeModeState(savedMode);
      setPaletteIdState(userStorage.getItem('crux-palette') || 'default');
      setDarkPaletteIdState(userStorage.getItem('crux-dark-palette') || 'dark-default');
      setFontIdState(userStorage.getItem('crux-font') || 'satoshi');
    };
    window.addEventListener('user-storage-ready', handleUserReady);
    return () => window.removeEventListener('user-storage-ready', handleUserReady);
  }, []);

  // Resolve effective theme from mode and listen for OS-level changes
  useEffect(() => {
    if (themeMode === 'system') {
      setTheme(getSystemTheme());
      const mq = window.matchMedia('(prefers-color-scheme: dark)');
      const handler = (e: MediaQueryListEvent) => setTheme(e.matches ? 'dark' : 'light');
      mq.addEventListener('change', handler);
      return () => mq.removeEventListener('change', handler);
    } else {
      setTheme(themeMode);
    }
  }, [themeMode]);

  // Toggle the root dark/light class for Tailwind. When the theme actually
  // flips (not on the initial mount, not on a no-op re-render), animate the
  // change via the View Transitions API: dark drops down from the top,
  // light wipes up from the bottom. CSS lives in src/index.css; we just
  // tag <html> with a data-attribute so the right keyframe runs.
  const prevAppliedThemeRef = useRef<Theme | null>(null);
  useEffect(() => {
    const root = document.documentElement;
    const previous = prevAppliedThemeRef.current;

    const applySync = () => {
      root.classList.remove('dark', 'light');
      root.classList.add(theme);
      userStorage.setItem('crux-theme', theme);
    };

    // Skip animation on first mount, no-op changes, or when the browser
    // doesn't support View Transitions (Electron Chromium always does, this
    // guard is defensive).
    const canAnimate =
      previous !== null &&
      previous !== theme &&
      typeof (document as any).startViewTransition === 'function';

    if (!canAnimate) {
      applySync();
      prevAppliedThemeRef.current = theme;
      return;
    }

    // Going dark → "down" (drop in from top). Going light → "up" (wipe up
    // from bottom). The CSS in index.css reads this attribute.
    const direction = theme === 'dark' ? 'down' : 'up';
    root.setAttribute('data-theme-transition', direction);

    const transition = (document as any).startViewTransition(() => {
      applySync();
    });
    transition.finished.finally(() => {
      root.removeAttribute('data-theme-transition');
    });

    prevAppliedThemeRef.current = theme;
  }, [theme]);

  // Push palette CSS variables whenever the selection changes
  useEffect(() => {
    const palette = PALETTES.find((p) => p.id === paletteId) || PALETTES[0];
    applyLightPalette(palette);
    userStorage.setItem('crux-palette', paletteId);
  }, [paletteId]);

  useEffect(() => {
    const palette = DARK_PALETTES.find((p) => p.id === darkPaletteId) || DARK_PALETTES[0];
    applyDarkPalette(palette);
    userStorage.setItem('crux-dark-palette', darkPaletteId);
  }, [darkPaletteId]);

  // Apply selected font to :root CSS variable
  useEffect(() => {
    const font = FONT_OPTIONS.find((f) => f.id === fontId) || FONT_OPTIONS[0];
    document.documentElement.style.setProperty('--font-app', font.family);
    userStorage.setItem('crux-font', fontId);
  }, [fontId]);

  const setThemeMode = useCallback((mode: ThemeMode) => {
    setThemeModeState(mode);
    userStorage.setItem('crux-theme-mode', mode);
  }, []);

  const setPaletteId = useCallback((id: string) => {
    setPaletteIdState(id);
  }, []);

  const setDarkPaletteId = useCallback((id: string) => {
    setDarkPaletteIdState(id);
  }, []);

  const setFontId = useCallback((id: string) => {
    setFontIdState(id);
  }, []);

  return (
    <ThemeContext.Provider value={useMemo(() => ({ theme, themeMode, setThemeMode, paletteId, setPaletteId, darkPaletteId, setDarkPaletteId, fontId, setFontId }), [theme, themeMode, setThemeMode, paletteId, setPaletteId, darkPaletteId, setDarkPaletteId, fontId, setFontId])}>
      {children}
    </ThemeContext.Provider>
  );
};

export const useTheme = () => {
  const context = useContext(ThemeContext);
  if (!context) {
    throw new Error('useTheme must be used within a ThemeProvider');
  }
  return context;
};
