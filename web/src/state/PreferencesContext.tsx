import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react';
import type { FC, ReactNode } from 'react';
import { kvStorage } from '../native/storage';
import { lifecycle } from '../native/lifecycle';

export type ThemeMode = 'system' | 'light' | 'dark';

const THEME_KEY = 'ledger_theme';
const ASSETS_HIDDEN_KEY = 'ledger_assets_hidden';

function getSystemPrefersDark(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  return window.matchMedia('(prefers-color-scheme: dark)').matches;
}

function readSyncInitialThemeMode(): ThemeMode {
  try {
    const raw = window.localStorage.getItem(THEME_KEY);
    if (raw === 'light' || raw === 'dark' || raw === 'system') return raw;
  } catch {
    // Ignore storage read error
  }
  return 'system';
}

function readSyncInitialAssetsHidden(): boolean {
  try {
    return window.localStorage.getItem(ASSETS_HIDDEN_KEY) === '1';
  } catch {
    return false;
  }
}

export interface PreferencesContextValue {
  themeMode: ThemeMode;
  resolvedTheme: 'light' | 'dark';
  setThemeMode: (mode: ThemeMode) => void;
  assetsHidden: boolean;
  setAssetsHidden: (hidden: boolean) => void;
  toggleAssetsHidden: () => void;
}

const PreferencesContext = createContext<PreferencesContextValue | null>(null);

export const PreferencesProvider: FC<{ children: ReactNode }> = ({ children }) => {
  const [themeMode, setThemeModeState] = useState<ThemeMode>(readSyncInitialThemeMode);
  const [systemDark, setSystemDark] = useState<boolean>(getSystemPrefersDark);
  const [assetsHidden, setAssetsHiddenState] = useState<boolean>(readSyncInitialAssetsHidden);

  // Hydrate async preferences (e.g. Capacitor Preferences on Android)
  useEffect(() => {
    let active = true;
    void Promise.all([kvStorage.get(THEME_KEY), kvStorage.get(ASSETS_HIDDEN_KEY)]).then(
      ([storedTheme, storedHidden]) => {
        if (!active) return;
        if (storedTheme === 'light' || storedTheme === 'dark' || storedTheme === 'system') {
          setThemeModeState(storedTheme);
        }
        if (storedHidden === '1' || storedHidden === '0') {
          setAssetsHiddenState(storedHidden === '1');
        }
      }
    );
    return () => {
      active = false;
    };
  }, []);

  // Track OS color scheme changes
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const handler = (e: MediaQueryListEvent) => setSystemDark(e.matches);
    mq.addEventListener?.('change', handler);
    return () => mq.removeEventListener?.('change', handler);
  }, []);

  const resolvedTheme: 'light' | 'dark' =
    themeMode === 'dark' || (themeMode === 'system' && systemDark) ? 'dark' : 'light';

  // Apply theme to DOM, theme-color meta, and native status bar
  useEffect(() => {
    const root = document.documentElement;
    root.dataset.theme = resolvedTheme;
    root.style.colorScheme = resolvedTheme;
    root.style.backgroundColor = resolvedTheme === 'dark' ? '#0B0D14' : '#F8F6F2';
    const meta = document.querySelector('meta[name="theme-color"]');
    meta?.setAttribute('content', resolvedTheme === 'dark' ? '#0B0D14' : '#F8F6F2');
    void lifecycle.syncStatusBar(resolvedTheme);
  }, [resolvedTheme]);

  const setThemeMode = useCallback((mode: ThemeMode) => {
    setThemeModeState(mode);
    void kvStorage.set(THEME_KEY, mode);
  }, []);

  const setAssetsHidden = useCallback((hidden: boolean) => {
    setAssetsHiddenState(hidden);
    void kvStorage.set(ASSETS_HIDDEN_KEY, hidden ? '1' : '0');
  }, []);

  const toggleAssetsHidden = useCallback(() => {
    setAssetsHiddenState((prev) => {
      const next = !prev;
      void kvStorage.set(ASSETS_HIDDEN_KEY, next ? '1' : '0');
      return next;
    });
  }, []);

  const value = useMemo<PreferencesContextValue>(
    () => ({
      themeMode,
      resolvedTheme,
      setThemeMode,
      assetsHidden,
      setAssetsHidden,
      toggleAssetsHidden,
    }),
    [themeMode, resolvedTheme, setThemeMode, assetsHidden, setAssetsHidden, toggleAssetsHidden]
  );

  return <PreferencesContext.Provider value={value}>{children}</PreferencesContext.Provider>;
};

export function usePreferences(): PreferencesContextValue {
  const ctx = useContext(PreferencesContext);
  if (!ctx) {
    throw new Error('usePreferences must be used within PreferencesProvider');
  }
  return ctx;
}
