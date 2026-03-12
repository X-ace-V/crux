import { createContext, useContext, useState, useEffect, useCallback } from 'react';
import type { ReactNode } from 'react';

type Theme = 'dark' | 'light';

// --- Palette definitions ---
// 10 = tint (lightest), 20 = hover, 30 = surface, 40 = accent (darkest)
export interface LightColors {
  10: string;
  20: string;
  30: string;
  40: string;
}

export interface Palette {
  id: string;
  name: string;
  light: LightColors;
}

export const PALETTES: Palette[] = [
  {
    id: 'default',
    name: 'Mint',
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

// --- Context ---
interface ThemeContextType {
  theme: Theme;
  toggleTheme: () => void;
  paletteId: string;
  setPaletteId: (id: string) => void;
}

const ThemeContext = createContext<ThemeContextType | undefined>(undefined);

/** Apply palette CSS variables to :root (light mode only for now) */
const applyPalette = (palette: Palette) => {
  const root = document.documentElement;
  root.style.setProperty('--color-accent-tint', palette.light[10]);
  root.style.setProperty('--color-accent-hover', palette.light[20]);
  root.style.setProperty('--color-accent-surface', palette.light[30]);
  root.style.setProperty('--color-accent', palette.light[40]);
};

export const ThemeProvider = ({ children }: { children: ReactNode }) => {
  const [theme, setTheme] = useState<Theme>(() => {
    try {
      return (localStorage.getItem('crux-theme') as Theme) || 'dark';
    } catch {
      return 'dark';
    }
  });

  const [paletteId, setPaletteIdState] = useState<string>(() => {
    try {
      return localStorage.getItem('crux-palette') || 'default';
    } catch {
      return 'default';
    }
  });

  // Apply dark/light class
  useEffect(() => {
    const root = document.documentElement;
    root.classList.remove('dark', 'light');
    root.classList.add(theme);
    try {
      localStorage.setItem('crux-theme', theme);
    } catch { /* ignore */ }
  }, [theme]);

  // Apply palette whenever it changes
  useEffect(() => {
    const palette = PALETTES.find((p) => p.id === paletteId) || PALETTES[0];
    applyPalette(palette);
    try {
      localStorage.setItem('crux-palette', paletteId);
    } catch { /* ignore */ }
  }, [paletteId]);

  const toggleTheme = () => {
    setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'));
  };

  const setPaletteId = useCallback((id: string) => {
    setPaletteIdState(id);
  }, []);

  return (
    <ThemeContext.Provider value={{ theme, toggleTheme, paletteId, setPaletteId }}>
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
