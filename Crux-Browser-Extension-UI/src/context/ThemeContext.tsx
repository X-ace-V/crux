import { createContext, useContext, useState, useEffect, useCallback, type ReactNode } from 'react';
import * as userStorage from '../lib/userStorage';

type Theme = 'dark' | 'light';

interface ThemeContextValue {
  theme: Theme;
  toggleTheme: () => void;
}

const ThemeContext = createContext<ThemeContextValue>({
  theme: 'dark',
  toggleTheme: () => {},
});

const THEME_KEY = 'crux-theme-mode';

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [theme, setTheme] = useState<Theme>(() => {
    const stored = userStorage.getItem(THEME_KEY);
    return stored === 'light' ? 'light' : 'dark';
  });

  // Re-read theme when user identity becomes available
  useEffect(() => {
    const handleUserReady = () => {
      const stored = userStorage.getItem(THEME_KEY);
      setTheme(stored === 'light' ? 'light' : 'dark');
    };
    window.addEventListener('user-storage-ready', handleUserReady);
    return () => window.removeEventListener('user-storage-ready', handleUserReady);
  }, []);

  const toggleTheme = useCallback(() => {
    setTheme((prev) => {
      const next = prev === 'dark' ? 'light' : 'dark';
      userStorage.setItem(THEME_KEY, next);
      return next;
    });
  }, []);

  // Apply dark class on <html>
  useEffect(() => {
    const html = document.documentElement;
    if (theme === 'dark') {
      html.classList.add('dark');
    } else {
      html.classList.remove('dark');
    }
    document.body.style.background = theme === 'dark' ? '#141414' : '#FAF9F5';
  }, [theme]);

  // Expose globals for extension compat
  useEffect(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (window as any).__cruxToggleTheme = () => {
      toggleTheme();
      return theme !== 'dark';
    };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (window as any).__cruxIsDark = () => theme === 'dark';
  }, [theme, toggleTheme]);

  return (
    <ThemeContext.Provider value={{ theme, toggleTheme }}>
      {children}
    </ThemeContext.Provider>
  );
}

export function useTheme() {
  return useContext(ThemeContext);
}
