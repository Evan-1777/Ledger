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
import {
  ApiError,
  api,
  onUnauthorized,
  setHttpAuthToken,
  setHttpServerUrl,
} from '../lib/api';
import { readAllSnapshots, resolveServerKey } from '../lib/cache';
import type { ColdStartSnapshots } from '../lib/cache';
import { lifecycle } from '../native/lifecycle';
import { isMyGoPlatform } from '../native/mygo';
import { isNativePlatform } from '../native/platform';
import { validateServerUrlPolicy } from '../native/serverUrl';
import { serverUrlStorage, tokenStorage } from '../native/storage';

export type SessionPhase = 'booting' | 'locked' | 'authenticated';

export interface SessionContextValue {
  phase: SessionPhase;
  serverUrl: string | null;
  serverKey: string;
  isInsecureLocalHttp: boolean;
  initialSnapshots: ColdStartSnapshots | null;
  busy: boolean;
  loginError: string | null;
  clearLoginError: () => void;
  login: (password: string, rawServerUrl?: string) => Promise<boolean>;
  logout: () => Promise<void>;
  expire: (reason?: string) => Promise<void>;
  updateServer: (rawServerUrl: string) => Promise<void>;
  revalidate: () => Promise<void>;
}

const SessionContext = createContext<SessionContextValue | null>(null);

export const SessionProvider: FC<{ children: ReactNode }> = ({ children }) => {
  const [phase, setPhase] = useState<SessionPhase>('booting');
  const [serverUrl, setServerUrl] = useState<string | null>(null);
  const [isInsecureLocalHttp, setIsInsecureLocalHttp] = useState(false);
  const [initialSnapshots, setInitialSnapshots] = useState<ColdStartSnapshots | null>(null);
  const [busy, setBusy] = useState(false);
  const [loginError, setLoginError] = useState<string | null>(null);

  const generationRef = useRef(0);
  const phaseRef = useRef<SessionPhase>('booting');
  phaseRef.current = phase;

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
      setServerUrl(null);
      setIsInsecureLocalHttp(false);
      setHttpServerUrl(null);
      setHttpAuthToken(null);
      setInitialSnapshots(null);
      setLoginError(null);
      setPhase('authenticated');
      return;
    }

    const native = isNativePlatform();

    const [storedToken, storedServerUrl] = await Promise.all([
      tokenStorage.getToken(),
      native ? serverUrlStorage.getServerUrl() : Promise.resolve<string | null>(null),
    ]);
    if (gen !== generationRef.current) return;

    let normalizedUrl: string | null = null;
    let insecureLocal = false;
    if (native && storedServerUrl) {
      try {
        const validated = validateServerUrlPolicy(storedServerUrl);
        normalizedUrl = validated.url;
        insecureLocal = validated.isInsecureLocalHttp;
      } catch {
        normalizedUrl = null;
      }
    }

    setServerUrl(normalizedUrl);
    setIsInsecureLocalHttp(insecureLocal);
    setHttpServerUrl(normalizedUrl);

    if (!storedToken || (native && !normalizedUrl)) {
      setHttpAuthToken(null);
      setInitialSnapshots(null);
      setPhase('locked');
      return;
    }

    setHttpAuthToken(storedToken);
    const key = resolveServerKey(native ? normalizedUrl : null);
    // Pre-read all 3 cold-start snapshots during booting before entering authenticated UI.
    const snapshots = await readAllSnapshots(key);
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
  }, [expire]);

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

  const login = useCallback(async (password: string, rawServerUrl?: string): Promise<boolean> => {
    const trimmedPassword = password.trim();
    if (!trimmedPassword) {
      setLoginError('请输入管理员密码');
      return false;
    }

    const native = isNativePlatform();
    let targetUrl: string | null = null;
    let insecureLocal = false;

    if (native) {
      try {
        const validated = validateServerUrlPolicy(rawServerUrl ?? '');
        targetUrl = validated.url;
        insecureLocal = validated.isInsecureLocalHttp;
      } catch (err) {
        setLoginError(err instanceof Error ? err.message : '服务器地址无效');
        return false;
      }
    }

    const gen = ++generationRef.current;
    setBusy(true);
    setLoginError(null);

    try {
      if (native && targetUrl) {
        await serverUrlStorage.setServerUrl(targetUrl);
        if (gen !== generationRef.current) return false;
        setServerUrl(targetUrl);
        setIsInsecureLocalHttp(insecureLocal);
        setHttpServerUrl(targetUrl);
      }

      const res = await api.login(trimmedPassword, native ? targetUrl : null);
      if (gen !== generationRef.current) return false;

      setHttpAuthToken(res.token);
      await tokenStorage.setToken(res.token);
      if (gen !== generationRef.current) return false;

      const key = resolveServerKey(native ? targetUrl : null);
      const snapshots = await readAllSnapshots(key);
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
  }, []);

  const updateServer = useCallback(async (rawServerUrl: string): Promise<void> => {
    const validated = validateServerUrlPolicy(rawServerUrl);
    generationRef.current += 1;
    await serverUrlStorage.setServerUrl(validated.url);
    await tokenStorage.removeToken();
    setHttpServerUrl(validated.url);
    setHttpAuthToken(null);
    setServerUrl(validated.url);
    setIsInsecureLocalHttp(validated.isInsecureLocalHttp);
    setInitialSnapshots(null);
    setLoginError(null);
    setBusy(false);
    setPhase('locked');
  }, []);

  const clearLoginError = useCallback(() => setLoginError(null), []);

  const serverKey = useMemo(
    () => resolveServerKey(!isMyGoPlatform() && isNativePlatform() ? serverUrl : null),
    [serverUrl]
  );

  const value = useMemo<SessionContextValue>(
    () => ({
      phase,
      serverUrl,
      serverKey,
      isInsecureLocalHttp,
      initialSnapshots,
      busy,
      loginError,
      clearLoginError,
      login,
      logout,
      expire,
      updateServer,
      revalidate,
    }),
    [
      phase,
      serverUrl,
      serverKey,
      isInsecureLocalHttp,
      initialSnapshots,
      busy,
      loginError,
      clearLoginError,
      login,
      logout,
      expire,
      updateServer,
      revalidate,
    ]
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
