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
  DEFAULT_MOBILE_SETTINGS,
  isMyGoPlatform,
  mygoBridge,
} from '../native/mygo';
import type {
  MobileClientSettings,
  MobileConnectionTestResult,
  MobileOutboxItem,
  MobileSyncLogEntry,
  MobileSyncStatus,
} from '../native/mygo';

export interface MobileClientContextValue {
  enabled: boolean;
  status: MobileSyncStatus | null;
  settings: MobileClientSettings;
  outbox: MobileOutboxItem[];
  logs: MobileSyncLogEntry[];
  loading: boolean;
  syncing: boolean;
  refreshAll: () => Promise<void>;
  updateSettings: (patch: Partial<MobileClientSettings>) => Promise<void>;
  connectServer: (serverUrl: string, password: string) => Promise<MobileSyncStatus>;
  disconnectServer: () => Promise<void>;
  syncNow: (forcePull?: boolean) => Promise<MobileSyncStatus>;
  retryFailedOps: () => Promise<MobileSyncStatus>;
  discardOp: (opId: string) => Promise<void>;
  clearLogs: () => Promise<void>;
  testConnection: (serverUrl?: string) => Promise<MobileConnectionTestResult>;
  exportLocalBackup: () => Promise<string>;
}

const MobileClientContext = createContext<MobileClientContextValue | null>(null);

const NOOP_VALUE: MobileClientContextValue = {
  enabled: false,
  status: null,
  settings: DEFAULT_MOBILE_SETTINGS,
  outbox: [],
  logs: [],
  loading: false,
  syncing: false,
  refreshAll: async () => {},
  updateSettings: async () => {},
  connectServer: async () => {
    throw new Error('仅在 MyGo 客户端可用');
  },
  disconnectServer: async () => {},
  syncNow: async () => {
    throw new Error('仅在 MyGo 客户端可用');
  },
  retryFailedOps: async () => {
    throw new Error('仅在 MyGo 客户端可用');
  },
  discardOp: async () => {},
  clearLogs: async () => {},
  testConnection: async () => {
    throw new Error('仅在 MyGo 客户端可用');
  },
  exportLocalBackup: async () => {
    throw new Error('仅在 MyGo 客户端可用');
  },
};

export const MobileClientProvider: FC<{
  children: ReactNode;
  onRemoteRevisionChanged?: () => void;
}> = ({ children, onRemoteRevisionChanged }) => {
  const enabled = isMyGoPlatform();
  const [status, setStatus] = useState<MobileSyncStatus | null>(null);
  const [settings, setSettings] = useState<MobileClientSettings>(DEFAULT_MOBILE_SETTINGS);
  const [outbox, setOutbox] = useState<MobileOutboxItem[]>([]);
  const [logs, setLogs] = useState<MobileSyncLogEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [busySync, setBusySync] = useState(false);

  const lastLocalRevRef = useRef<number | null>(null);
  const onRevChangedRef = useRef(onRemoteRevisionChanged);
  onRevChangedRef.current = onRemoteRevisionChanged;

  const applyCompactAttr = useCallback((compact: boolean) => {
    if (typeof document === 'undefined') return;
    if (compact) {
      document.documentElement.dataset.compactMobile = 'true';
    } else {
      delete document.documentElement.dataset.compactMobile;
    }
  }, []);

  const handleStatusUpdate = useCallback((next: MobileSyncStatus) => {
    setStatus(next);
    if (lastLocalRevRef.current !== null && next.local_revision !== lastLocalRevRef.current) {
      onRevChangedRef.current?.();
    }
    lastLocalRevRef.current = next.local_revision;
  }, []);

  const refreshAll = useCallback(async () => {
    if (!enabled) return;
    setLoading(true);
    try {
      const [st, cfg, box, syncLogs] = await Promise.all([
        mygoBridge.getStatus(),
        mygoBridge.getSettings(),
        mygoBridge.getOutbox(),
        mygoBridge.getSyncLogs(),
      ]);
      handleStatusUpdate(st);
      setSettings(cfg);
      applyCompactAttr(cfg.compact_density);
      setOutbox(box);
      setLogs(syncLogs);
    } catch {
      // Preserve last known state on transient bridge errors
    } finally {
      setLoading(false);
    }
  }, [enabled, handleStatusUpdate, applyCompactAttr]);

  useEffect(() => {
    if (!enabled) return;
    void refreshAll();
    const offSync = mygoBridge.onEvent<MobileSyncStatus>('mobile:sync-changed', (next) => {
      handleStatusUpdate(next);
      void mygoBridge.getOutbox().then(setOutbox).catch(() => {});
      void mygoBridge.getSyncLogs().then(setLogs).catch(() => {});
    });
    const offResume = mygoBridge.onEvent('mobile:app-resume', () => {
      void refreshAll();
    });
    const onLocalMutation = () => {
      void Promise.all([mygoBridge.getStatus(), mygoBridge.getOutbox()])
        .then(([st, box]) => {
          setStatus(st);
          setOutbox(box);
          lastLocalRevRef.current = st.local_revision;
        })
        .catch(() => {});
    };
    if (typeof window !== 'undefined') {
      window.addEventListener('ledger:mobile-mutation', onLocalMutation);
    }
    return () => {
      offSync();
      offResume();
      if (typeof window !== 'undefined') {
        window.removeEventListener('ledger:mobile-mutation', onLocalMutation);
      }
    };
  }, [enabled, refreshAll, handleStatusUpdate]);

  useEffect(() => {
    if (!enabled) return;
    applyCompactAttr(settings.compact_density);
  }, [enabled, settings.compact_density, applyCompactAttr]);

  const updateSettings = useCallback(
    async (patch: Partial<MobileClientSettings>) => {
      const merged: MobileClientSettings = { ...settings, ...patch };
      setSettings(merged);
      applyCompactAttr(merged.compact_density);
      const saved = await mygoBridge.updateSettings(merged);
      setSettings(saved);
      applyCompactAttr(saved.compact_density);
    },
    [settings, applyCompactAttr]
  );

  const connectServer = useCallback(
    async (serverUrl: string, password: string) => {
      setBusySync(true);
      try {
        const next = await mygoBridge.connectServer(serverUrl, password);
        handleStatusUpdate(next);
        const [box, syncLogs] = await Promise.all([
          mygoBridge.getOutbox().catch(() => []),
          mygoBridge.getSyncLogs().catch(() => []),
        ]);
        setOutbox(box);
        setLogs(syncLogs);
        onRevChangedRef.current?.();
        return next;
      } finally {
        setBusySync(false);
      }
    },
    [handleStatusUpdate]
  );

  const disconnectServer = useCallback(async () => {
    const next = await mygoBridge.disconnectServer();
    handleStatusUpdate(next);
  }, [handleStatusUpdate]);

  const syncNow = useCallback(
    async (forcePull = false) => {
      setBusySync(true);
      try {
        const next = await mygoBridge.syncNow(forcePull);
        handleStatusUpdate(next);
        const [box, syncLogs] = await Promise.all([
          mygoBridge.getOutbox().catch(() => []),
          mygoBridge.getSyncLogs().catch(() => []),
        ]);
        setOutbox(box);
        setLogs(syncLogs);
        onRevChangedRef.current?.();
        return next;
      } finally {
        setBusySync(false);
      }
    },
    [handleStatusUpdate]
  );

  const retryFailedOps = useCallback(async () => {
    setBusySync(true);
    try {
      const next = await mygoBridge.retryFailedOps();
      handleStatusUpdate(next);
      const [box, syncLogs] = await Promise.all([
        mygoBridge.getOutbox().catch(() => []),
        mygoBridge.getSyncLogs().catch(() => []),
      ]);
      setOutbox(box);
      setLogs(syncLogs);
      onRevChangedRef.current?.();
      return next;
    } finally {
      setBusySync(false);
    }
  }, [handleStatusUpdate]);

  const discardOp = useCallback(
    async (opId: string) => {
      const next = await mygoBridge.discardOp(opId);
      handleStatusUpdate(next);
      const box = await mygoBridge.getOutbox().catch(() => []);
      setOutbox(box);
    },
    [handleStatusUpdate]
  );

  const clearLogs = useCallback(async () => {
    await mygoBridge.clearSyncLogs();
    setLogs([]);
  }, []);

  const testConnection = useCallback(async (serverUrl = '') => {
    return mygoBridge.testConnection(serverUrl);
  }, []);

  const exportLocalBackup = useCallback(async () => {
    return mygoBridge.exportLocalBackup();
  }, []);

  const value = useMemo<MobileClientContextValue>(() => {
    if (!enabled) return NOOP_VALUE;
    return {
      enabled,
      status,
      settings,
      outbox,
      logs,
      loading,
      syncing: busySync || Boolean(status?.syncing),
      refreshAll,
      updateSettings,
      connectServer,
      disconnectServer,
      syncNow,
      retryFailedOps,
      discardOp,
      clearLogs,
      testConnection,
      exportLocalBackup,
    };
  }, [
    enabled,
    status,
    settings,
    outbox,
    logs,
    loading,
    busySync,
    refreshAll,
    updateSettings,
    connectServer,
    disconnectServer,
    syncNow,
    retryFailedOps,
    discardOp,
    clearLogs,
    testConnection,
    exportLocalBackup,
  ]);

  return (
    <MobileClientContext.Provider value={value}>{children}</MobileClientContext.Provider>
  );
};

export function useMobileClient(): MobileClientContextValue {
  return useContext(MobileClientContext) ?? NOOP_VALUE;
}
