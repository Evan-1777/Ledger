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
} from '../lib/api';
import type {
  Category,
  PaymentMethod,
  RangeStats,
  StatsQuery,
  StatsSummary,
  Subscription,
  SubscriptionGroup,
  Transaction,
  TransactionQuery,
} from '../lib/api';
import { CACHE_KEYS, writeSnapshot } from '../lib/cache';
import { isUnfilteredQuery } from '../pages/streamUtils';
import { resolveStatsRange } from '../pages/statsUtils';
import type { ToastMessage } from '../components/Toast';
import { useSession } from './SessionContext';

export interface LedgerContextValue {
  // Config
  categories: Category[];
  paymentMethods: PaymentMethod[];
  configLoading: boolean;
  configLoaded: boolean;
  configError: string | null;

  // Transactions
  transactions: Transaction[];
  transactionQuery: TransactionQuery;
  transactionsLoading: boolean;
  transactionsLoaded: boolean;
  transactionsError: string | null;

  // Summary stats
  statsSummary: StatsSummary | null;
  statsLoading: boolean;
  statsLoaded: boolean;
  statsError: string | null;

  // Range stats
  rangeStats: RangeStats | null;
  statsQuery: StatsQuery;
  rangeLoading: boolean;
  rangeLoaded: boolean;
  rangeError: string | null;

  // Subscriptions
  subscriptionGroups: SubscriptionGroup[];
  subscriptions: Subscription[];
  subscriptionsLoading: boolean;
  subscriptionsLoaded: boolean;
  subscriptionsError: string | null;

  // Toasts
  toasts: ToastMessage[];
  showToast: (type: ToastMessage['type'], message: string) => void;
  dismissToast: (id: string) => void;

  // Actions
  setTransactionQuery: (query: TransactionQuery) => void;
  setStatsQuery: (query: StatsQuery) => void;
  refreshConfig: () => Promise<void>;
  refreshTransactions: (queryOverride?: TransactionQuery) => Promise<void>;
  refreshStatsSummary: () => Promise<void>;
  refreshRangeStats: (queryOverride?: StatsQuery) => Promise<void>;
  refreshSubscriptions: () => Promise<void>;
  onTransactionMutated: () => Promise<void>;
  onConfigMutated: () => Promise<void>;
  onSubscriptionsMutated: () => Promise<void>;
}

const LedgerContext = createContext<LedgerContextValue | null>(null);

function pruneTransactionQuery(
  query: TransactionQuery,
  categories: Category[],
  paymentMethods: PaymentMethod[]
): { next: TransactionQuery; changed: boolean } {
  let changed = false;
  const next: TransactionQuery = { ...query };

  if (next.categoryId !== undefined) {
    const cat = categories.find((c) => c.id === next.categoryId);
    if (!cat) {
      delete next.categoryId;
      if (next.tagId !== undefined) delete next.tagId;
      changed = true;
    } else if (next.tagId !== undefined && !cat.tags.some((t) => t.id === next.tagId)) {
      delete next.tagId;
      changed = true;
    }
  } else if (next.tagId !== undefined) {
    delete next.tagId;
    changed = true;
  }

  if (
    next.paymentMethodId !== undefined &&
    !paymentMethods.some((pm) => pm.id === next.paymentMethodId)
  ) {
    delete next.paymentMethodId;
    changed = true;
  }

  return { next, changed };
}

function pruneStatsQuery(
  query: StatsQuery,
  categories: Category[]
): { next: StatsQuery; changed: boolean } {
  let changed = false;
  const next: StatsQuery = { ...query };

  if (next.categoryId !== undefined) {
    const cat = categories.find((c) => c.id === next.categoryId);
    if (!cat) {
      delete next.categoryId;
      if (next.tagId !== undefined) delete next.tagId;
      changed = true;
    } else if (next.tagId !== undefined && !cat.tags.some((t) => t.id === next.tagId)) {
      delete next.tagId;
      changed = true;
    }
  } else if (next.tagId !== undefined) {
    delete next.tagId;
    changed = true;
  }

  return { next, changed };
}

function defaultStatsQuery(): StatsQuery {
  const range = resolveStatsRange('month');
  return { start: range.start, end: range.end };
}

export const LedgerProvider: FC<{ children: ReactNode }> = ({ children }) => {
  const { phase, serverKey, initialSnapshots, expire } = useSession();

  // Synchronous cold-start hydration on first render (zero skeleton flash when snapshots exist)
  const [categories, setCategories] = useState<Category[]>(
    () => initialSnapshots?.config?.categories ?? []
  );
  const [paymentMethods, setPaymentMethods] = useState<PaymentMethod[]>(
    () => initialSnapshots?.config?.paymentMethods ?? []
  );
  const [configLoaded, setConfigLoaded] = useState<boolean>(() => Boolean(initialSnapshots?.config));
  const [configLoading, setConfigLoading] = useState(false);
  const [configError, setConfigError] = useState<string | null>(null);

  const [transactions, setTransactions] = useState<Transaction[]>(
    () => initialSnapshots?.transactions ?? []
  );
  const [transactionQuery, setTransactionQueryState] = useState<TransactionQuery>({});
  const [transactionsLoaded, setTransactionsLoaded] = useState<boolean>(() =>
    Boolean(initialSnapshots?.transactions)
  );
  const [transactionsLoading, setTransactionsLoading] = useState(false);
  const [transactionsError, setTransactionsError] = useState<string | null>(null);

  const [statsSummary, setStatsSummary] = useState<StatsSummary | null>(
    () => initialSnapshots?.stats ?? null
  );
  const [statsLoaded, setStatsLoaded] = useState<boolean>(() => Boolean(initialSnapshots?.stats));
  const [statsLoading, setStatsLoading] = useState(false);
  const [statsError, setStatsError] = useState<string | null>(null);

  const [rangeStats, setRangeStats] = useState<RangeStats | null>(null);
  const [statsQuery, setStatsQueryState] = useState<StatsQuery>(defaultStatsQuery);
  const [rangeLoaded, setRangeLoaded] = useState(false);
  const [rangeLoading, setRangeLoading] = useState(false);
  const [rangeError, setRangeError] = useState<string | null>(null);

  const [subscriptionGroups, setSubscriptionGroups] = useState<SubscriptionGroup[]>([]);
  const [subscriptions, setSubscriptions] = useState<Subscription[]>([]);
  const [subscriptionsLoaded, setSubscriptionsLoaded] = useState(false);
  const [subscriptionsLoading, setSubscriptionsLoading] = useState(false);
  const [subscriptionsError, setSubscriptionsError] = useState<string | null>(null);

  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const toastTimersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());

  // Refs for generation guards, loaded flags, and current queries
  const configGenRef = useRef(0);
  const txGenRef = useRef(0);
  const statsGenRef = useRef(0);
  const rangeGenRef = useRef(0);
  const subGenRef = useRef(0);

  const configLoadedRef = useRef(configLoaded);
  configLoadedRef.current = configLoaded;
  const txLoadedRef = useRef(transactionsLoaded);
  txLoadedRef.current = transactionsLoaded;
  const statsLoadedRef = useRef(statsLoaded);
  statsLoadedRef.current = statsLoaded;
  const rangeLoadedRef = useRef(rangeLoaded);
  rangeLoadedRef.current = rangeLoaded;
  const subLoadedRef = useRef(subscriptionsLoaded);
  subLoadedRef.current = subscriptionsLoaded;

  const txQueryRef = useRef(transactionQuery);
  txQueryRef.current = transactionQuery;
  const statsQueryRef = useRef(statsQuery);
  statsQueryRef.current = statsQuery;

  const dismissToast = useCallback((id: string) => {
    const timer = toastTimersRef.current.get(id);
    if (timer) {
      clearTimeout(timer);
      toastTimersRef.current.delete(id);
    }
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const showToast = useCallback(
    (type: ToastMessage['type'], message: string) => {
      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      setToasts((prev) => [...prev.slice(-3), { id, type, message }]);
      const timer = setTimeout(() => {
        toastTimersRef.current.delete(id);
        setToasts((prev) => prev.filter((t) => t.id !== id));
      }, 3600);
      toastTimersRef.current.set(id, timer);
    },
    []
  );

  useEffect(() => {
    return () => {
      for (const timer of toastTimersRef.current.values()) {
        clearTimeout(timer);
      }
      toastTimersRef.current.clear();
    };
  }, []);

  const handleDomainError = useCallback(
    (
      err: unknown,
      hasData: boolean,
      setError: (msg: string | null) => void,
      fallbackMsg: string
    ) => {
      if (err instanceof ApiError && err.isUnauthorized) {
        void expire('登录已过期，请重新解锁');
        return;
      }
      const msg = err instanceof Error && err.message ? err.message : fallbackMsg;
      if (hasData) {
        // Isolate background refresh failures from already-hydrated snapshot/loaded data
        setError(null);
        showToast('error', msg);
      } else {
        setError(msg);
      }
    },
    [expire, showToast]
  );

  const refreshTransactions = useCallback(
    async (queryOverride?: TransactionQuery) => {
      const query = queryOverride ?? txQueryRef.current;
      const gen = ++txGenRef.current;
      setTransactionsLoading(true);
      setTransactionsError(null);
      try {
        const list = await api.getTransactions(query);
        if (gen !== txGenRef.current) return;
        setTransactions(list);
        setTransactionsLoaded(true);
        txLoadedRef.current = true;
        setTransactionsError(null);
        if (isUnfilteredQuery(query)) {
          void writeSnapshot(CACHE_KEYS.transactions, serverKey, list);
        }
      } catch (err) {
        if (gen !== txGenRef.current) return;
        handleDomainError(err, txLoadedRef.current, setTransactionsError, '账目流水加载失败');
      } finally {
        if (gen === txGenRef.current) {
          setTransactionsLoading(false);
        }
      }
    },
    [serverKey, handleDomainError]
  );

  const refreshStatsSummary = useCallback(async () => {
    const gen = ++statsGenRef.current;
    setStatsLoading(true);
    setStatsError(null);
    try {
      const summary = await api.getStatsSummary();
      if (gen !== statsGenRef.current) return;
      setStatsSummary(summary);
      setStatsLoaded(true);
      statsLoadedRef.current = true;
      setStatsError(null);
      void writeSnapshot(CACHE_KEYS.stats, serverKey, summary);
    } catch (err) {
      if (gen !== statsGenRef.current) return;
      handleDomainError(err, statsLoadedRef.current, setStatsError, '统计汇总加载失败');
    } finally {
      if (gen === statsGenRef.current) {
        setStatsLoading(false);
      }
    }
  }, [serverKey, handleDomainError]);

  const refreshRangeStats = useCallback(
    async (queryOverride?: StatsQuery) => {
      const query = queryOverride ?? statsQueryRef.current;
      const gen = ++rangeGenRef.current;
      setRangeLoading(true);
      setRangeError(null);
      try {
        const data = await api.getStatsRange(query);
        if (gen !== rangeGenRef.current) return;
        setRangeStats(data);
        setRangeLoaded(true);
        rangeLoadedRef.current = true;
        setRangeError(null);
      } catch (err) {
        if (gen !== rangeGenRef.current) return;
        handleDomainError(err, rangeLoadedRef.current, setRangeError, '区间统计加载失败');
      } finally {
        if (gen === rangeGenRef.current) {
          setRangeLoading(false);
        }
      }
    },
    [handleDomainError]
  );

  const refreshConfig = useCallback(async () => {
    const gen = ++configGenRef.current;
    setConfigLoading(true);
    setConfigError(null);
    try {
      const [cats, pms] = await Promise.all([api.getCategories(), api.getPaymentMethods()]);
      if (gen !== configGenRef.current) return;
      setCategories(cats);
      setPaymentMethods(pms);
      setConfigLoaded(true);
      configLoadedRef.current = true;
      setConfigError(null);
      void writeSnapshot(CACHE_KEYS.config, serverKey, {
        categories: cats,
        paymentMethods: pms,
      });

      // Prune stale filter dimensions after config refresh
      const prunedTx = pruneTransactionQuery(txQueryRef.current, cats, pms);
      if (prunedTx.changed) {
        txQueryRef.current = prunedTx.next;
        setTransactionQueryState(prunedTx.next);
        void refreshTransactions(prunedTx.next);
      }
      const prunedStats = pruneStatsQuery(statsQueryRef.current, cats);
      if (prunedStats.changed) {
        statsQueryRef.current = prunedStats.next;
        setStatsQueryState(prunedStats.next);
        void refreshRangeStats(prunedStats.next);
      }
    } catch (err) {
      if (gen !== configGenRef.current) return;
      handleDomainError(err, configLoadedRef.current, setConfigError, '基础配置加载失败');
    } finally {
      if (gen === configGenRef.current) {
        setConfigLoading(false);
      }
    }
  }, [serverKey, handleDomainError, refreshTransactions, refreshRangeStats]);

  const refreshSubscriptions = useCallback(async () => {
    const gen = ++subGenRef.current;
    setSubscriptionsLoading(true);
    setSubscriptionsError(null);
    try {
      const [groups, items] = await Promise.all([
        api.getSubscriptionGroups(),
        api.getSubscriptions(),
      ]);
      if (gen !== subGenRef.current) return;
      setSubscriptionGroups(groups);
      setSubscriptions(items);
      setSubscriptionsLoaded(true);
      subLoadedRef.current = true;
      setSubscriptionsError(null);
    } catch (err) {
      if (gen !== subGenRef.current) return;
      handleDomainError(err, subLoadedRef.current, setSubscriptionsError, '订阅数据加载失败');
    } finally {
      if (gen === subGenRef.current) {
        setSubscriptionsLoading(false);
      }
    }
  }, [handleDomainError]);

  const setTransactionQuery = useCallback(
    (next: TransactionQuery) => {
      txQueryRef.current = next;
      setTransactionQueryState(next);
      void refreshTransactions(next);
    },
    [refreshTransactions]
  );

  const setStatsQuery = useCallback(
    (next: StatsQuery) => {
      statsQueryRef.current = next;
      setStatsQueryState(next);
      void refreshRangeStats(next);
    },
    [refreshRangeStats]
  );

  const onTransactionMutated = useCallback(async () => {
    await Promise.all([refreshTransactions(), refreshStatsSummary(), refreshRangeStats()]);
  }, [refreshTransactions, refreshStatsSummary, refreshRangeStats]);

  const onConfigMutated = useCallback(async () => {
    await refreshConfig();
    await Promise.all([refreshStatsSummary(), refreshRangeStats(), refreshTransactions()]);
  }, [refreshConfig, refreshStatsSummary, refreshRangeStats, refreshTransactions]);

  const onSubscriptionsMutated = useCallback(async () => {
    await refreshSubscriptions();
  }, [refreshSubscriptions]);

  // Trigger initial background refresh when authenticated
  useEffect(() => {
    if (phase !== 'authenticated') return;
    void refreshConfig();
    void refreshTransactions();
    void refreshStatsSummary();
    void refreshRangeStats();
    void refreshSubscriptions();
  }, [
    phase,
    refreshConfig,
    refreshTransactions,
    refreshStatsSummary,
    refreshRangeStats,
    refreshSubscriptions,
  ]);

  const value = useMemo<LedgerContextValue>(
    () => ({
      categories,
      paymentMethods,
      configLoading,
      configLoaded,
      configError,
      transactions,
      transactionQuery,
      transactionsLoading,
      transactionsLoaded,
      transactionsError,
      statsSummary,
      statsLoading,
      statsLoaded,
      statsError,
      rangeStats,
      statsQuery,
      rangeLoading,
      rangeLoaded,
      rangeError,
      subscriptionGroups,
      subscriptions,
      subscriptionsLoading,
      subscriptionsLoaded,
      subscriptionsError,
      toasts,
      showToast,
      dismissToast,
      setTransactionQuery,
      setStatsQuery,
      refreshConfig,
      refreshTransactions,
      refreshStatsSummary,
      refreshRangeStats,
      refreshSubscriptions,
      onTransactionMutated,
      onConfigMutated,
      onSubscriptionsMutated,
    }),
    [
      categories,
      paymentMethods,
      configLoading,
      configLoaded,
      configError,
      transactions,
      transactionQuery,
      transactionsLoading,
      transactionsLoaded,
      transactionsError,
      statsSummary,
      statsLoading,
      statsLoaded,
      statsError,
      rangeStats,
      statsQuery,
      rangeLoading,
      rangeLoaded,
      rangeError,
      subscriptionGroups,
      subscriptions,
      subscriptionsLoading,
      subscriptionsLoaded,
      subscriptionsError,
      toasts,
      showToast,
      dismissToast,
      setTransactionQuery,
      setStatsQuery,
      refreshConfig,
      refreshTransactions,
      refreshStatsSummary,
      refreshRangeStats,
      refreshSubscriptions,
      onTransactionMutated,
      onConfigMutated,
      onSubscriptionsMutated,
    ]
  );

  return <LedgerContext.Provider value={value}>{children}</LedgerContext.Provider>;
};

export function useLedger(): LedgerContextValue {
  const ctx = useContext(LedgerContext);
  if (!ctx) {
    throw new Error('useLedger must be used within LedgerProvider');
  }
  return ctx;
}
