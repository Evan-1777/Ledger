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
  ExchangeRate,
  PaymentMethod,
  RangeStats,
  StatsQuery,
  StatsSummary,
  Subscription,
  SubscriptionGroup,
  Transaction,
  TransactionQuery,
  TransactionWindowResponse,
} from '../lib/api';
import { CACHE_KEYS, writeSnapshot } from '../lib/cache';
import type { ConfigSnapshot } from '../lib/cache';
import { lifecycle } from '../native/lifecycle';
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
  exchangeRate: ExchangeRate;
  exchangeRateSaving: boolean;
  refreshExchangeRate: () => Promise<void>;
  updateExchangeRate: (rate: number) => Promise<boolean>;
  syncExchangeRate: () => Promise<boolean>;

  // Transactions
  transactions: Transaction[];
  transactionQuery: TransactionQuery;
  transactionsLoading: boolean;
  transactionsLoaded: boolean;
  transactionsError: string | null;
  txHasMore: boolean | null;
  txLatestOlderAt: string | null;
  transactionsExpanding: boolean;
  loadMoreTransactions: () => Promise<void>;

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
  subscriptionsReordering: boolean;
  reorderSubscriptions: (groupId: number | null, ids: number[]) => Promise<void>;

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

const DEFAULT_WINDOW_DAYS = 30;
const DEFAULT_EXCHANGE_RATE: ExchangeRate = { usd_cny: 7.25, updated_at: null, source: 'default' };
type WindowMeta = Omit<TransactionWindowResponse, 'items'>;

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
  const [exchangeRate, setExchangeRate] = useState(() => initialSnapshots?.config?.exchangeRate ?? DEFAULT_EXCHANGE_RATE);
  const [exchangeRateSaving, setExchangeRateSaving] = useState(false);
  const exchangeRateRef = useRef(exchangeRate);
  const configSnapshotRef = useRef<ConfigSnapshot | null>(initialSnapshots?.config ?? null);
  const exchangeGenRef = useRef(0);
  const exchangeLockRef = useRef(false);

  const [transactions, setTransactions] = useState<Transaction[]>(
    () => initialSnapshots?.transactions ?? []
  );
  const [transactionQuery, setTransactionQueryState] = useState<TransactionQuery>({});
  const [transactionsLoaded, setTransactionsLoaded] = useState<boolean>(() =>
    Boolean(initialSnapshots?.transactions)
  );
  const [transactionsLoading, setTransactionsLoading] = useState(false);
  const [transactionsError, setTransactionsError] = useState<string | null>(null);
  const [txWindow, setTxWindow] = useState<WindowMeta | null>(null);
  const txWindowRef = useRef<WindowMeta | null>(null);
  const [transactionsExpanding, setTransactionsExpanding] = useState(false);
  const txBusyRef = useRef(false);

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
  const [subscriptionsReordering, setSubscriptionsReordering] = useState(false);
  const subscriptionsRef = useRef(subscriptions);
  const reorderPending = useRef<Promise<void> | null>(null);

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
  const txLoadedRef = useRef(Boolean(initialSnapshots?.transactions?.length));
  const statsLoadedRef = useRef(statsLoaded);
  statsLoadedRef.current = statsLoaded;
  const rangeLoadedRef = useRef(rangeLoaded);
  rangeLoadedRef.current = rangeLoaded;
  const subLoadedRef = useRef(subscriptionsLoaded);
  subLoadedRef.current = subscriptionsLoaded;

  const txQueryRef = useRef(transactionQuery);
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

  const writeConfigSnapshot = useCallback(() => {
    const config = configSnapshotRef.current;
    if (config) void writeSnapshot(CACHE_KEYS.config, serverKey, { ...config, exchangeRate: exchangeRateRef.current });
  }, [serverKey]);

  const applyExchangeRate = useCallback((rate: ExchangeRate) => {
    exchangeRateRef.current = rate;
    setExchangeRate(rate);
    writeConfigSnapshot();
  }, [writeConfigSnapshot]);

  const refreshExchangeRate = useCallback(async () => {
    if (exchangeLockRef.current) return;
    const gen = ++exchangeGenRef.current;
    try {
      const rate = await api.getExchangeRate();
      if (gen === exchangeGenRef.current) applyExchangeRate(rate);
    } catch (err) {
      if (err instanceof ApiError && err.isUnauthorized) void expire('登录已过期，请重新解锁');
    }
  }, [applyExchangeRate, expire]);

  const saveExchangeRate = useCallback(async (write: () => Promise<ExchangeRate>, failure: string) => {
    if (exchangeLockRef.current) return false;
    exchangeLockRef.current = true;
    ++exchangeGenRef.current;
    setExchangeRateSaving(true);
    try {
      applyExchangeRate(await write());
      return true;
    } catch (err) {
      if (err instanceof ApiError && err.isUnauthorized) void expire('登录已过期，请重新解锁');
      else showToast('error', failure);
      return false;
    } finally {
      exchangeLockRef.current = false;
      setExchangeRateSaving(false);
    }
  }, [applyExchangeRate, expire, showToast]);

  const updateExchangeRate = useCallback((rate: number) =>
    saveExchangeRate(() => api.updateExchangeRate(rate), '汇率保存失败，请重试'), [saveExchangeRate]);
  const syncExchangeRate = useCallback(() =>
    saveExchangeRate(() => api.syncExchangeRate(), '未能同步汇率，仍使用当前汇率'), [saveExchangeRate]);

  const requestTransactions = useCallback(async (query: TransactionQuery, days?: number) => {
    const gen = ++txGenRef.current;
    const unfiltered = isUnfilteredQuery(query);
    txBusyRef.current = true;
    setTransactionsExpanding(days !== undefined);
    setTransactionsLoading(true);
    setTransactionsError(null);
    try {
      let list: Transaction[];
      if (unfiltered) {
        const { items, ...window } = await api.getTransactionsWindow({ days: days ?? txWindowRef.current?.window_days ?? DEFAULT_WINDOW_DAYS });
        if (gen !== txGenRef.current) return;
        list = items;
        txWindowRef.current = window;
        setTxWindow(window);
        if (window.window_days === DEFAULT_WINDOW_DAYS) void writeSnapshot(CACHE_KEYS.transactions, serverKey, list);
      } else {
        list = await api.getTransactions({ ...query, all: true });
        if (gen !== txGenRef.current) return;
      }
      setTransactions(list);
      setTransactionsLoaded(true);
      txLoadedRef.current = true;
    } catch (err) {
      if (gen !== txGenRef.current) return;
      handleDomainError(err, txLoadedRef.current, setTransactionsError, '账目流水加载失败');
    } finally {
      if (gen === txGenRef.current) {
        txBusyRef.current = false;
        setTransactionsLoading(false);
        setTransactionsExpanding(false);
      }
    }
  }, [serverKey, handleDomainError]);

  const refreshTransactions = useCallback((queryOverride?: TransactionQuery) =>
    requestTransactions(queryOverride ?? txQueryRef.current), [requestTransactions]);

  const loadMoreTransactions = useCallback(async () => {
    const query = txQueryRef.current;
    const next = txWindowRef.current?.next_window_days;
    if (txBusyRef.current || !isUnfilteredQuery(query) || !next) return;
    await requestTransactions(query, next);
  }, [requestTransactions]);

  const setTransactionQuery = useCallback((next: TransactionQuery) => {
    const prev = txQueryRef.current;
    if (isUnfilteredQuery(prev) && isUnfilteredQuery(next)) return;
    txQueryRef.current = next;
    txWindowRef.current = null;
    txLoadedRef.current = false;
    setTxWindow(null);
    setTransactionsLoaded(false);
    setTransactions([]);
    setTransactionQueryState(next);
    void refreshTransactions(next);
  }, [refreshTransactions]);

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
      configSnapshotRef.current = { categories: cats, paymentMethods: pms };
      writeConfigSnapshot();

      // Prune stale filter dimensions after config refresh
      const prunedTx = pruneTransactionQuery(txQueryRef.current, cats, pms);
      if (prunedTx.changed) setTransactionQuery(prunedTx.next);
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
  }, [writeConfigSnapshot, handleDomainError, setTransactionQuery, refreshRangeStats]);

  const refreshSubscriptions = useCallback(async () => {
    while (reorderPending.current) await reorderPending.current;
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
      subscriptionsRef.current = items;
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

  const reorderSubscriptions = useCallback(async (groupId: number | null, ids: number[]) => {
    if (reorderPending.current) return;
    const members = subscriptionsRef.current.filter((s) => s.group_id === groupId);
    const previous = new Map(members.map((s) => [s.id, s.sort_order]));
    const positions = new Map(ids.map((id, index) => [id, index + 1]));
    if (ids.length !== members.length || positions.size !== previous.size || ids.some((id) => !previous.has(id))) return;
    const apply = (order: Map<number, number>) => {
      const items = subscriptionsRef.current.map((item) => {
        const position = item.group_id === groupId ? order.get(item.id) : undefined;
        return position === undefined ? item : { ...item, sort_order: position };
      });
      subscriptionsRef.current = items;
      setSubscriptions(items);
    };
    ++subGenRef.current;
    setSubscriptionsLoading(false);
    setSubscriptionsReordering(true);
    apply(positions);
    const pending = Promise.resolve().then(async () => {
      try {
        await api.reorderSubscriptions(groupId, ids);
      } catch (err) {
        apply(previous);
        if (err instanceof ApiError && err.isUnauthorized) void expire('登录已过期，请重新解锁');
        else showToast('error', '订阅排序保存失败，已恢复原顺序');
      } finally {
        reorderPending.current = null;
        setSubscriptionsReordering(false);
      }
    });
    reorderPending.current = pending;
    await pending;
  }, [expire, showToast]);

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
    void refreshExchangeRate();
    void refreshTransactions();
    void refreshStatsSummary();
    void refreshRangeStats();
    void refreshSubscriptions();
  }, [
    phase,
    refreshConfig,
    refreshExchangeRate,
    refreshTransactions,
    refreshStatsSummary,
    refreshRangeStats,
    refreshSubscriptions,
  ]);

  useEffect(() => {
    if (phase !== 'authenticated') return;
    return lifecycle.onForegroundResume(() => { void refreshExchangeRate(); });
  }, [phase, refreshExchangeRate]);

  const value = useMemo<LedgerContextValue>(
    () => ({
      txHasMore: txWindow?.has_more ?? null,
      txLatestOlderAt: txWindow?.latest_older_at ?? null,
      categories,
      paymentMethods,
      configLoading,
      configLoaded,
      configError,
      exchangeRate,
      exchangeRateSaving,
      refreshExchangeRate,
      updateExchangeRate,
      syncExchangeRate,
      transactions,
      transactionQuery,
      transactionsLoading,
      transactionsLoaded,
      transactionsError,
      transactionsExpanding,
      loadMoreTransactions,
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
      subscriptionsReordering,
      reorderSubscriptions,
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
      txWindow,
      categories,
      paymentMethods,
      configLoading,
      configLoaded,
      configError,
      exchangeRate,
      exchangeRateSaving,
      refreshExchangeRate,
      updateExchangeRate,
      syncExchangeRate,
      transactions,
      transactionQuery,
      transactionsLoading,
      transactionsLoaded,
      transactionsError,
      transactionsExpanding,
      loadMoreTransactions,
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
      subscriptionsReordering,
      reorderSubscriptions,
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
