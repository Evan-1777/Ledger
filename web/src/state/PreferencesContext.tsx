import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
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
  const hasMountedRef = useRef(false);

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

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const handler = (e: MediaQueryListEvent) => setSystemDark(e.matches);
    mq.addEventListener?.('change', handler);
    return () => mq.removeEventListener?.('change', handler);
  }, []);

  const resolvedTheme: 'light' | 'dark' =
    themeMode === 'dark' || (themeMode === 'system' && systemDark) ? 'dark' : 'light';

  // Sync .ui-design v2.0.0 mono theme attributes with zero-flash theme switching
  useEffect(() => {
    const root = document.documentElement;
    const shouldSuppressTransitions = hasMountedRef.current;
    hasMountedRef.current = true;
    if (shouldSuppressTransitions) {
      root.dataset.themeSwitching = 'true';
    }
    root.dataset.theme = 'mono';
    if (themeMode === 'light' || themeMode === 'dark') {
      root.dataset.appearance = themeMode;
      root.classList.toggle('dark', themeMode === 'dark');
    } else {
      delete root.dataset.appearance;
      root.classList.remove('dark');
    }
    root.style.colorScheme = resolvedTheme;
    const bg = resolvedTheme === 'dark' ? '#1f1f1f' : '#ffffff';
    root.style.backgroundColor = bg;
    const meta = document.querySelector('meta[name="theme-color"]');
    meta?.setAttribute('content', bg);
    void lifecycle.syncStatusBar(resolvedTheme);
    if (shouldSuppressTransitions) {
      void root.offsetHeight;
      const raf = window.requestAnimationFrame(() => {
        delete root.dataset.themeSwitching;
      });
      return () => {
        window.cancelAnimationFrame(raf);
        delete root.dataset.themeSwitching;
      };
    }
  }, [themeMode, resolvedTheme]);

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
