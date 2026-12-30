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
import { ApiError, api, onUnauthorized, setHttpAuthToken } from '../lib/api';
import { readAllSnapshots, resolveServerKey } from '../lib/cache';
import type { ColdStartSnapshots } from '../lib/cache';
import { lifecycle } from '../native/lifecycle';
import { isMyGoPlatform } from '../native/mygo';
import { tokenStorage } from '../native/storage';

export type SessionPhase = 'booting' | 'locked' | 'authenticated';

export interface SessionContextValue {
  phase: SessionPhase;
  serverKey: string;
  initialSnapshots: ColdStartSnapshots | null;
  busy: boolean;
  loginError: string | null;
  clearLoginError: () => void;
  login: (password: string) => Promise<boolean>;
  logout: () => Promise<void>;
  expire: (reason?: string) => Promise<void>;
  revalidate: () => Promise<void>;
}

const SessionContext = createContext<SessionContextValue | null>(null);

export const SessionProvider: FC<{ children: ReactNode }> = ({ children }) => {
  const [phase, setPhase] = useState<SessionPhase>('booting');
  const [initialSnapshots, setInitialSnapshots] = useState<ColdStartSnapshots | null>(null);
  const [busy, setBusy] = useState(false);
  const [loginError, setLoginError] = useState<string | null>(null);

  const generationRef = useRef(0);
  const phaseRef = useRef<SessionPhase>('booting');
  phaseRef.current = phase;

  const serverKey = resolveServerKey(null);

  const expire = useCallback(async (reason?: string) => {
    generationRef.current += 1;
    setHttpAuthToken(null);
    await tokenStorage.removeToken();
    setInitialSnapshots(null);
    setBusy(false);
    setLoginError(reason ?? '登录已过期，请重新解锁');
    setPhase('locked');
  }, []);

  const logout = useCallback(async () => {
    generationRef.current += 1;
    setHttpAuthToken(null);
    await tokenStorage.removeToken();
    setInitialSnapshots(null);
    setBusy(false);
    setLoginError(null);
    setPhase('locked');
  }, []);

  const revalidate = useCallback(async () => {
    if (phaseRef.current !== 'authenticated') return;
    const gen = generationRef.current;
    try {
      await api.checkAuth();
    } catch (err) {
      if (gen !== generationRef.current) return;
      if (err instanceof ApiError && err.isUnauthorized) {
        await expire('登录已过期，请重新解锁');
      }
      // Network/timeout errors intentionally preserve the authenticated offline session.
    }
  }, [expire]);

  const restore = useCallback(async () => {
    const gen = ++generationRef.current;

    // MyGo Android runs an embedded local SQLite engine: enter authenticated offline-first immediately.
    if (isMyGoPlatform()) {
      setHttpAuthToken(null);
      setInitialSnapshots(null);
      setLoginError(null);
      setPhase('authenticated');
      return;
    }

    const storedToken = await tokenStorage.getToken();
    if (gen !== generationRef.current) return;

    if (!storedToken) {
      setHttpAuthToken(null);
      setInitialSnapshots(null);
      setPhase('locked');
      return;
    }

    setHttpAuthToken(storedToken);
    // Pre-read all 3 cold-start snapshots during booting before entering authenticated UI.
    const snapshots = await readAllSnapshots(serverKey);
    if (gen !== generationRef.current) return;

    setInitialSnapshots(snapshots);
    setLoginError(null);
    setPhase('authenticated');

    // Background auth verification: 401 locks, network errors keep optimistic offline session.
    try {
      await api.checkAuth();
    } catch (err) {
      if (gen !== generationRef.current) return;
      if (err instanceof ApiError && err.isUnauthorized) {
        await expire('登录已过期，请重新解锁');
      }
    }
  }, [expire, serverKey]);

  useEffect(() => {
    void restore();
  }, [restore]);

  useEffect(() => {
    const unsubUnauth = onUnauthorized(() => {
      if (phaseRef.current === 'authenticated') {
        void expire('登录已过期，请重新解锁');
      }
    });
    const unsubResume = lifecycle.onForegroundResume(() => {
      void revalidate();
    });
    return () => {
      unsubUnauth();
      unsubResume();
    };
  }, [expire, revalidate]);

  const login = useCallback(
    async (password: string): Promise<boolean> => {
      const trimmedPassword = password.trim();
      if (!trimmedPassword) {
        setLoginError('请输入管理员密码');
        return false;
      }

      const gen = ++generationRef.current;
      setBusy(true);
      setLoginError(null);

      try {
        const res = await api.login(trimmedPassword);
        if (gen !== generationRef.current) return false;

        setHttpAuthToken(res.token);
        await tokenStorage.setToken(res.token);
        if (gen !== generationRef.current) return false;

        const snapshots = await readAllSnapshots(serverKey);
        if (gen !== generationRef.current) return false;

        setInitialSnapshots(snapshots);
        setLoginError(null);
        setBusy(false);
        setPhase('authenticated');
        return true;
      } catch (err) {
        if (gen !== generationRef.current) return false;
        setBusy(false);
        setLoginError(err instanceof Error ? err.message : '解锁失败，请重试');
        return false;
      }
    },
    [serverKey]
  );

  const clearLoginError = useCallback(() => setLoginError(null), []);

  const value = useMemo<SessionContextValue>(
    () => ({
      phase,
      serverKey,
      initialSnapshots,
      busy,
      loginError,
      clearLoginError,
      login,
      logout,
      expire,
      revalidate,
    }),
    [phase, serverKey, initialSnapshots, busy, loginError, clearLoginError, login, logout, expire, revalidate]
  );

  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
};

export function useSession(): SessionContextValue {
  const ctx = useContext(SessionContext);
  if (!ctx) {
    throw new Error('useSession must be used within SessionProvider');
  }
  return ctx;
}
