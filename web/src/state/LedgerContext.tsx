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
  QueryClient,
  QueryClientProvider,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import {
  ApiError,
  api,
  type Category,
  type ExchangeRate,
  type PaymentMethod,
  type RangeStats,
  type StatsQuery,
  type StatsSummary,
  type Subscription,
  type SubscriptionGroup,
  type Transaction,
  type TransactionQuery,
  type TransactionTemplate,
  type TransactionWindowResponse,
} from '../lib/api';
import { CACHE_KEYS, writeSnapshot, type ConfigSnapshot } from '../lib/cache';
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
  txWindowDays: number | null;
  txHasMore: boolean | null;
  txLatestOlderAt: string | null;
  transactionsExpanding: boolean;
  ensureTransactionWindowDays: (days: number) => void;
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

  // Templates
  templates: TransactionTemplate[];
  templatesLoading: boolean;
  templatesLoaded: boolean;
  refreshTemplates: () => Promise<void>;
  onTemplatesMutated: () => Promise<void>;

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

export function createLedgerQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        retry: false,
        staleTime: 15_000,
        refetchOnWindowFocus: false,
      },
    },
  });
}

const LedgerContext = createContext<LedgerContextValue | null>(null);

function pruneTransactionQuery(
  query: TransactionQuery,
  categories: Category[],
  paymentMethods: PaymentMethod[]
): TransactionQuery {
  let changed = false;
  const next: TransactionQuery = { ...query };

  if (next.categoryId) {
    const cat = categories.find((c) => c.id === next.categoryId);
    if (!cat) {
      delete next.categoryId;
      delete next.tagId;
      changed = true;
    } else if (next.tagId && !cat.tags.some((t) => t.id === next.tagId)) {
      delete next.tagId;
      changed = true;
    }
  } else if (next.tagId) {
    delete next.tagId;
    changed = true;
  }

  if (next.paymentMethodId && !paymentMethods.some((p) => p.id === next.paymentMethodId)) {
    delete next.paymentMethodId;
    changed = true;
  }

  return changed ? next : query;
}

function pruneStatsQuery(query: StatsQuery, categories: Category[]): StatsQuery {
  let changed = false;
  const next: StatsQuery = { ...query };

  if (next.categoryId) {
    const cat = categories.find((c) => c.id === next.categoryId);
    if (!cat) {
      delete next.categoryId;
      delete next.tagId;
      changed = true;
    } else if (next.tagId && !cat.tags.some((t) => t.id === next.tagId)) {
      delete next.tagId;
      changed = true;
    }
  } else if (next.tagId) {
    delete next.tagId;
    changed = true;
  }

  return changed ? next : query;
}

function defaultMonthStatsQuery(): StatsQuery {
  const { start, end } = resolveStatsRange('month');
  return { start, end };
}

function sameTxQuery(a: TransactionQuery, b: TransactionQuery): boolean {
  return (
    (a.type ?? 'all') === (b.type ?? 'all') &&
    a.categoryId === b.categoryId &&
    a.tagId === b.tagId &&
    a.paymentMethodId === b.paymentMethodId &&
    (a.q ?? '').trim() === (b.q ?? '').trim()
  );
}

function sameStatsQuery(a: StatsQuery, b: StatsQuery): boolean {
  return (
    a.start === b.start &&
    a.end === b.end &&
    a.categoryId === b.categoryId &&
    a.tagId === b.tagId
  );
}

function errorText(err: unknown, fallback: string): string {
  if (err instanceof ApiError && err.isUnauthorized) return '';
  return err instanceof Error ? err.message : fallback;
}

const LedgerProviderInner: FC<{ children: ReactNode }> = ({ children }) => {
  const { phase, serverKey, initialSnapshots } = useSession();
  const queryClient = useQueryClient();
  const isAuth = phase === 'authenticated';

  const [transactionQuery, setTxQueryState] = useState<TransactionQuery>({ type: 'all' });
  const [windowDays, setWindowDays] = useState<number>(DEFAULT_WINDOW_DAYS);
  const [transactionsExpanding, setTransactionsExpanding] = useState(false);
  const [statsQuery, setStatsQueryState] = useState<StatsQuery>(defaultMonthStatsQuery);
  const [exchangeRateSaving, setExchangeRateSaving] = useState(false);
  const [subscriptionsReordering, setSubscriptionsReordering] = useState(false);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const rateGenRef = useRef(0);
  const reorderLockRef = useRef(false);

  const toastSeqRef = useRef(0);
  const toastTimersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());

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
      if (!message) return;
      for (const timer of toastTimersRef.current.values()) clearTimeout(timer);
      toastTimersRef.current.clear();
      const id = `toast-${++toastSeqRef.current}`;
      setToasts([{ id, type, message }]);
      const timer = setTimeout(() => {
        toastTimersRef.current.delete(id);
        setToasts((prev) => prev.filter((t) => t.id !== id));
      }, 3200);
      toastTimersRef.current.set(id, timer);
    },
    []
  );

  useEffect(() => {
    const timers = toastTimersRef.current;
    return () => {
      for (const t of timers.values()) clearTimeout(t);
      timers.clear();
    };
  }, []);

  // Reset queries & caches only when leaving authenticated state (logout / lock)
  const prevIsAuthRef = useRef(isAuth);
  useEffect(() => {
    const wasAuth = prevIsAuthRef.current;
    prevIsAuthRef.current = isAuth;
    if (wasAuth && !isAuth) {
      queryClient.removeQueries({ queryKey: ['ledger'] });
      setTxQueryState({ type: 'all' });
      setWindowDays(DEFAULT_WINDOW_DAYS);
      setStatsQueryState(defaultMonthStatsQuery());
    }
  }, [isAuth, queryClient]);

  // 1. Config + Exchange Rate query (TanStack Query with cold-start snapshot hydration)
  const configQueryKey = useMemo(() => ['ledger', serverKey, 'config'] as const, [serverKey]);
  const configInitial: ConfigSnapshot | undefined = useMemo(
    () => (isAuth && initialSnapshots?.config ? initialSnapshots.config : undefined),
    [isAuth, initialSnapshots?.config]
  );

  const configQuery = useQuery<ConfigSnapshot>({
    queryKey: configQueryKey,
    enabled: isAuth,
    initialData: configInitial,
    initialDataUpdatedAt: configInitial ? 0 : undefined,
    queryFn: async () => {
      const rateGen = rateGenRef.current;
      const [cats, pms, rate] = await Promise.all([
        api.getCategories(),
        api.getPaymentMethods(),
        api.getExchangeRate().catch(() => null),
      ]);
      const prev = queryClient.getQueryData<ConfigSnapshot>(configQueryKey);
      const effectiveRate =
        rate && rateGen === rateGenRef.current
          ? rate
          : prev?.exchangeRate ?? DEFAULT_EXCHANGE_RATE;
      const snapshot: ConfigSnapshot = {
        categories: cats,
        paymentMethods: pms,
        exchangeRate: effectiveRate,
      };
      void writeSnapshot(CACHE_KEYS.config, serverKey, snapshot);
      return snapshot;
    },
  });

  const categories = useMemo(
    () => configQuery.data?.categories ?? [],
    [configQuery.data?.categories]
  );
  const paymentMethods = useMemo(
    () => configQuery.data?.paymentMethods ?? [],
    [configQuery.data?.paymentMethods]
  );
  const exchangeRate = configQuery.data?.exchangeRate ?? DEFAULT_EXCHANGE_RATE;

  // Prune invalid filters whenever config refreshes
  useEffect(() => {
    if (!configQuery.data) return;
    setTxQueryState((prev) => pruneTransactionQuery(prev, configQuery.data.categories, configQuery.data.paymentMethods));
    setStatsQueryState((prev) => pruneStatsQuery(prev, configQuery.data.categories));
  }, [configQuery.data]);

  // 2. Transactions query (window when unfiltered, full search/filter when filtered)
  const unfiltered = isUnfilteredQuery(transactionQuery);
  const txQueryKey = useMemo(
    () =>
      [
        'ledger',
        serverKey,
        'transactions',
        unfiltered ? 'window' : 'filtered',
        unfiltered ? windowDays : null,
        transactionQuery.type ?? 'all',
        transactionQuery.categoryId ?? null,
        transactionQuery.tagId ?? null,
        transactionQuery.paymentMethodId ?? null,
        transactionQuery.q?.trim() ?? '',
      ] as const,
    [serverKey, unfiltered, windowDays, transactionQuery]
  );

  type TxResult = {
    items: Transaction[];
    windowDays: number | null;
    hasMore: boolean | null;
    nextWindowDays: number | null;
    latestOlderAt: string | null;
  };

  const txInitial: TxResult | undefined = useMemo(() => {
    if (!isAuth || !unfiltered || windowDays !== DEFAULT_WINDOW_DAYS || !initialSnapshots?.transactions) {
      return undefined;
    }
    return {
      items: initialSnapshots.transactions,
      windowDays: null,
      hasMore: null,
      nextWindowDays: null,
      latestOlderAt: null,
    };
  }, [isAuth, unfiltered, windowDays, initialSnapshots?.transactions]);

  const txQuery = useQuery<TxResult>({
    queryKey: txQueryKey,
    enabled: isAuth,
    initialData: txInitial,
    initialDataUpdatedAt: txInitial ? 0 : undefined,
    placeholderData: (prev) => prev,
    queryFn: async () => {
      if (unfiltered) {
        const res: TransactionWindowResponse = await api.getTransactionsWindow({ days: windowDays });
        if (windowDays === DEFAULT_WINDOW_DAYS) {
          void writeSnapshot(CACHE_KEYS.transactions, serverKey, res.items);
        }
        return {
          items: res.items,
          windowDays: res.window_days,
          hasMore: res.has_more,
          nextWindowDays: res.next_window_days,
          latestOlderAt: res.latest_older_at,
        };
      }
      const items = await api.getTransactions({ ...transactionQuery, all: true });
      return {
        items,
        windowDays: null,
        hasMore: null,
        nextWindowDays: null,
        latestOlderAt: null,
      };
    },
  });

  // 3. Stats summary query
  const statsSummaryKey = useMemo(() => ['ledger', serverKey, 'statsSummary'] as const, [serverKey]);
  const statsInitial = isAuth && initialSnapshots?.stats ? initialSnapshots.stats : undefined;

  const statsSummaryQuery = useQuery<StatsSummary>({
    queryKey: statsSummaryKey,
    enabled: isAuth,
    initialData: statsInitial,
    initialDataUpdatedAt: statsInitial ? 0 : undefined,
    queryFn: async () => {
      const data = await api.getStatsSummary();
      void writeSnapshot(CACHE_KEYS.stats, serverKey, data);
      return data;
    },
  });

  // 4. Range stats query
  const rangeStatsKey = useMemo(
    () =>
      [
        'ledger',
        serverKey,
        'rangeStats',
        statsQuery.start ?? null,
        statsQuery.end ?? null,
        statsQuery.categoryId ?? null,
        statsQuery.tagId ?? null,
      ] as const,
    [serverKey, statsQuery]
  );

  const rangeStatsQuery = useQuery<RangeStats>({
    queryKey: rangeStatsKey,
    enabled: isAuth,
    placeholderData: (prev) => prev,
    queryFn: () => api.getStatsRange(statsQuery),
  });

  // 5. Subscriptions query
  const subscriptionsKey = useMemo(() => ['ledger', serverKey, 'subscriptions'] as const, [serverKey]);
  type SubscriptionsData = {
    groups: SubscriptionGroup[];
    subscriptions: Subscription[];
  };

  const subscriptionsQuery = useQuery<SubscriptionsData>({
    queryKey: subscriptionsKey,
    enabled: isAuth,
    queryFn: async () => {
      const [groups, subscriptions] = await Promise.all([
        api.getSubscriptionGroups(),
        api.getSubscriptions(),
      ]);
      return { groups, subscriptions };
    },
  });

  // 6. Templates query
  const templatesKey = useMemo(() => ['ledger', serverKey, 'templates'] as const, [serverKey]);
  const templatesQuery = useQuery<TransactionTemplate[]>({
    queryKey: templatesKey,
    enabled: isAuth,
    queryFn: () => api.getTemplates(),
  });

  // Surface background refresh errors gently without wiping cached data
  const lastErrRef = useRef<Record<string, unknown>>({});
  useEffect(() => {
    const pairs: Array<[string, unknown, boolean, string]> = [
      ['config', configQuery.error, Boolean(configQuery.data), '加载配置失败'],
      ['tx', txQuery.error, Boolean(txQuery.data), '加载流水失败'],
      ['stats', statsSummaryQuery.error, Boolean(statsSummaryQuery.data), '加载统计失败'],
      ['range', rangeStatsQuery.error, Boolean(rangeStatsQuery.data), '加载区间统计失败'],
      ['subs', subscriptionsQuery.error, Boolean(subscriptionsQuery.data), '加载订阅失败'],
    ];
    for (const [key, err, hasData, fallback] of pairs) {
      if (err && err !== lastErrRef.current[key]) {
        lastErrRef.current[key] = err;
        if (hasData) {
          const msg = errorText(err, fallback);
          if (msg) showToast('error', msg);
        }
      } else if (!err) {
        lastErrRef.current[key] = null;
      }
    }
  }, [
    configQuery.error,
    configQuery.data,
    txQuery.error,
    txQuery.data,
    statsSummaryQuery.error,
    statsSummaryQuery.data,
    rangeStatsQuery.error,
    rangeStatsQuery.data,
    subscriptionsQuery.error,
    subscriptionsQuery.data,
    showToast,
  ]);

  // Actions
  const setTransactionQuery = useCallback((next: TransactionQuery) => {
    setTxQueryState((prev) => {
      if (sameTxQuery(prev, next)) return prev;
      setWindowDays(DEFAULT_WINDOW_DAYS);
      return next;
    });
  }, []);

  const setStatsQuery = useCallback((next: StatsQuery) => {
    setStatsQueryState((prev) => (sameStatsQuery(prev, next) ? prev : next));
  }, []);

  const refreshConfig = useCallback(async () => {
    await queryClient.invalidateQueries({ queryKey: configQueryKey });
  }, [queryClient, configQueryKey]);

  const refreshTransactions = useCallback(
    async (queryOverride?: TransactionQuery) => {
      if (queryOverride && !sameTxQuery(transactionQuery, queryOverride)) {
        setTxQueryState(queryOverride);
        setWindowDays(DEFAULT_WINDOW_DAYS);
        return;
      }
      await queryClient.invalidateQueries({ queryKey: ['ledger', serverKey, 'transactions'] });
    },
    [queryClient, serverKey, transactionQuery]
  );

  const ensureTransactionWindowDays = useCallback((days: number) => {
    const normalized = Math.max(DEFAULT_WINDOW_DAYS, Math.ceil(days));
    setWindowDays((prev) => (normalized > prev ? normalized : prev));
  }, []);

  const loadMoreTransactions = useCallback(async () => {
    if (!unfiltered || !txQuery.data?.hasMore || !txQuery.data.nextWindowDays || transactionsExpanding) {
      return;
    }
    const nextDays = txQuery.data.nextWindowDays;
    setTransactionsExpanding(true);
    try {
      const res = await api.getTransactionsWindow({ days: nextDays });
      setWindowDays(nextDays);
      queryClient.setQueryData<TxResult>(
        [
          'ledger',
          serverKey,
          'transactions',
          'window',
          nextDays,
          transactionQuery.type ?? 'all',
          transactionQuery.categoryId ?? null,
          transactionQuery.tagId ?? null,
          transactionQuery.paymentMethodId ?? null,
          transactionQuery.q?.trim() ?? '',
        ],
        {
          items: res.items,
          windowDays: res.window_days,
          hasMore: res.has_more,
          nextWindowDays: res.next_window_days,
          latestOlderAt: res.latest_older_at,
        }
      );
    } catch (err) {
      const msg = errorText(err, '加载更早账单失败');
      if (msg) showToast('error', msg);
    } finally {
      setTransactionsExpanding(false);
    }
  }, [unfiltered, txQuery.data, transactionsExpanding, queryClient, serverKey, transactionQuery, showToast]);

  const refreshStatsSummary = useCallback(async () => {
    await queryClient.invalidateQueries({ queryKey: statsSummaryKey });
  }, [queryClient, statsSummaryKey]);

  const refreshRangeStats = useCallback(
    async (queryOverride?: StatsQuery) => {
      if (queryOverride && !sameStatsQuery(statsQuery, queryOverride)) {
        setStatsQueryState(queryOverride);
        return;
      }
      await queryClient.invalidateQueries({ queryKey: ['ledger', serverKey, 'rangeStats'] });
    },
    [queryClient, serverKey, statsQuery]
  );

  const refreshSubscriptions = useCallback(async () => {
    await queryClient.invalidateQueries({ queryKey: subscriptionsKey });
  }, [queryClient, subscriptionsKey]);

  const refreshTemplates = useCallback(async () => {
    await queryClient.invalidateQueries({ queryKey: templatesKey });
  }, [queryClient, templatesKey]);

  const refreshExchangeRate = useCallback(async () => {
    const gen = rateGenRef.current;
    try {
      const rate = await api.getExchangeRate();
      if (gen !== rateGenRef.current) return;
      queryClient.setQueryData<ConfigSnapshot | undefined>(configQueryKey, (prev) => {
        if (!prev) return prev;
        const next = { ...prev, exchangeRate: rate };
        void writeSnapshot(CACHE_KEYS.config, serverKey, next);
        return next;
      });
    } catch {
      // Non-critical foreground refresh
    }
  }, [queryClient, configQueryKey, serverKey]);

  const updateExchangeRate = useCallback(
    async (raw: number): Promise<boolean> => {
      setExchangeRateSaving(true);
      try {
        const rate = await api.updateExchangeRate(raw);
        rateGenRef.current += 1;
        queryClient.setQueryData<ConfigSnapshot | undefined>(configQueryKey, (prev) => {
          const next: ConfigSnapshot = {
            categories: prev?.categories ?? [],
            paymentMethods: prev?.paymentMethods ?? [],
            exchangeRate: rate,
          };
          void writeSnapshot(CACHE_KEYS.config, serverKey, next);
          return next;
        });
        showToast('success', '汇率已保存');
        return true;
      } catch (err) {
        const msg = errorText(err, '保存汇率失败');
        if (msg) showToast('error', msg);
        return false;
      } finally {
        setExchangeRateSaving(false);
      }
    },
    [queryClient, configQueryKey, serverKey, showToast]
  );

  const syncExchangeRate = useCallback(async (): Promise<boolean> => {
    setExchangeRateSaving(true);
    try {
      const rate = await api.syncExchangeRate();
      rateGenRef.current += 1;
      queryClient.setQueryData<ConfigSnapshot | undefined>(configQueryKey, (prev) => {
        const next: ConfigSnapshot = {
          categories: prev?.categories ?? [],
          paymentMethods: prev?.paymentMethods ?? [],
          exchangeRate: rate,
        };
        void writeSnapshot(CACHE_KEYS.config, serverKey, next);
        return next;
      });
      showToast('success', `汇率已同步：1 USD = ¥${rate.usd_cny.toFixed(4)}`);
      return true;
    } catch (err) {
      const msg = errorText(err, '同步汇率失败，已保留当前汇率');
      if (msg) showToast('error', msg);
      return false;
    } finally {
      setExchangeRateSaving(false);
    }
  }, [queryClient, configQueryKey, serverKey, showToast]);

  const reorderSubscriptions = useCallback(
    async (groupId: number | null, orderedIds: number[]) => {
      if (reorderLockRef.current) return;
      reorderLockRef.current = true;
      const prev = queryClient.getQueryData<SubscriptionsData>(subscriptionsKey);
      const prevGroupOrders = new Map(
        (prev?.subscriptions ?? [])
          .filter((s) => s.group_id === groupId)
          .map((s) => [s.id, s.sort_order])
      );
      if (prev) {
        const orderMap = new Map(orderedIds.map((id, idx) => [id, idx + 1]));
        const optimistic = prev.subscriptions.map((sub) => {
          if (sub.group_id === groupId && orderMap.has(sub.id)) {
            return { ...sub, sort_order: orderMap.get(sub.id)! };
          }
          return sub;
        });
        queryClient.setQueryData<SubscriptionsData>(subscriptionsKey, {
          ...prev,
          subscriptions: optimistic,
        });
      }
      setSubscriptionsReordering(true);
      try {
        await api.reorderSubscriptions(groupId, orderedIds);
        await queryClient.invalidateQueries({ queryKey: subscriptionsKey });
      } catch (err) {
        queryClient.setQueryData<SubscriptionsData | undefined>(subscriptionsKey, (cur) => {
          if (!cur) return prev;
          return {
            ...cur,
            subscriptions: cur.subscriptions.map((sub) =>
              sub.group_id === groupId && prevGroupOrders.has(sub.id)
                ? { ...sub, sort_order: prevGroupOrders.get(sub.id)! }
                : sub
            ),
          };
        });
        const msg = errorText(err, '保存排序失败');
        if (msg) showToast('error', msg);
      } finally {
        reorderLockRef.current = false;
        setSubscriptionsReordering(false);
      }
    },
    [queryClient, subscriptionsKey, showToast]
  );

  const onTransactionMutated = useCallback(async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['ledger', serverKey, 'transactions'] }),
      queryClient.invalidateQueries({ queryKey: statsSummaryKey }),
      queryClient.invalidateQueries({ queryKey: ['ledger', serverKey, 'rangeStats'] }),
      queryClient.invalidateQueries({ queryKey: ['ledger', serverKey, 'budgets'] }),
      queryClient.invalidateQueries({ queryKey: ['ledger', serverKey, 'netWorthTrend'] }),
    ]);
  }, [queryClient, serverKey, statsSummaryKey]);

  const onConfigMutated = useCallback(async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: configQueryKey }),
      queryClient.invalidateQueries({ queryKey: ['ledger', serverKey, 'transactions'] }),
      queryClient.invalidateQueries({ queryKey: statsSummaryKey }),
      queryClient.invalidateQueries({ queryKey: ['ledger', serverKey, 'rangeStats'] }),
      queryClient.invalidateQueries({ queryKey: templatesKey }),
      queryClient.invalidateQueries({ queryKey: ['ledger', serverKey, 'budgets'] }),
      queryClient.invalidateQueries({ queryKey: ['ledger', serverKey, 'netWorthTrend'] }),
    ]);
  }, [queryClient, configQueryKey, serverKey, statsSummaryKey, templatesKey]);

  const onSubscriptionsMutated = useCallback(async () => {
    await queryClient.invalidateQueries({ queryKey: subscriptionsKey });
  }, [queryClient, subscriptionsKey]);

  const onTemplatesMutated = useCallback(async () => {
    await queryClient.invalidateQueries({ queryKey: templatesKey });
  }, [queryClient, templatesKey]);

  const value = useMemo<LedgerContextValue>(
    () => ({
      categories,
      paymentMethods,
      configLoading: configQuery.isLoading || configQuery.isFetching,
      configLoaded: Boolean(configQuery.data),
      configError: !configQuery.data && configQuery.error ? errorText(configQuery.error, '加载配置失败') || null : null,
      exchangeRate,
      exchangeRateSaving,
      refreshExchangeRate,
      updateExchangeRate,
      syncExchangeRate,

      transactions: txQuery.data?.items ?? [],
      transactionQuery,
      transactionsLoading: txQuery.isLoading || txQuery.isFetching,
      transactionsLoaded: Boolean(txQuery.data),
      transactionsError: !txQuery.data && txQuery.error ? errorText(txQuery.error, '加载流水失败') || null : null,
      txWindowDays: txQuery.data?.windowDays ?? null,
      txHasMore: txQuery.data?.hasMore ?? null,
      txLatestOlderAt: txQuery.data?.latestOlderAt ?? null,
      transactionsExpanding,
      ensureTransactionWindowDays,
      loadMoreTransactions,

      statsSummary: statsSummaryQuery.data ?? null,
      statsLoading: statsSummaryQuery.isLoading || statsSummaryQuery.isFetching,
      statsLoaded: Boolean(statsSummaryQuery.data),
      statsError:
        !statsSummaryQuery.data && statsSummaryQuery.error
          ? errorText(statsSummaryQuery.error, '加载统计失败') || null
          : null,

      rangeStats: rangeStatsQuery.data ?? null,
      statsQuery,
      rangeLoading: rangeStatsQuery.isLoading || rangeStatsQuery.isFetching,
      rangeLoaded: Boolean(rangeStatsQuery.data),
      rangeError:
        !rangeStatsQuery.data && rangeStatsQuery.error
          ? errorText(rangeStatsQuery.error, '加载区间统计失败') || null
          : null,

      subscriptionGroups: subscriptionsQuery.data?.groups ?? [],
      subscriptions: subscriptionsQuery.data?.subscriptions ?? [],
      subscriptionsLoading: subscriptionsQuery.isLoading || subscriptionsQuery.isFetching,
      subscriptionsLoaded: Boolean(subscriptionsQuery.data),
      subscriptionsError:
        !subscriptionsQuery.data && subscriptionsQuery.error
          ? errorText(subscriptionsQuery.error, '加载订阅失败') || null
          : null,
      subscriptionsReordering,
      reorderSubscriptions,

      templates: templatesQuery.data ?? [],
      templatesLoading: templatesQuery.isLoading || templatesQuery.isFetching,
      templatesLoaded: Boolean(templatesQuery.data),
      refreshTemplates,
      onTemplatesMutated,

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
      configQuery.isLoading,
      configQuery.isFetching,
      configQuery.data,
      configQuery.error,
      exchangeRate,
      exchangeRateSaving,
      refreshExchangeRate,
      updateExchangeRate,
      syncExchangeRate,
      txQuery.data,
      txQuery.isLoading,
      txQuery.isFetching,
      txQuery.error,
      transactionQuery,
      transactionsExpanding,
      ensureTransactionWindowDays,
      loadMoreTransactions,
      statsSummaryQuery.data,
      statsSummaryQuery.isLoading,
      statsSummaryQuery.isFetching,
      statsSummaryQuery.error,
      rangeStatsQuery.data,
      rangeStatsQuery.isLoading,
      rangeStatsQuery.isFetching,
      rangeStatsQuery.error,
      statsQuery,
      subscriptionsQuery.data,
      subscriptionsQuery.isLoading,
      subscriptionsQuery.isFetching,
      subscriptionsQuery.error,
      subscriptionsReordering,
      reorderSubscriptions,
      templatesQuery.data,
      templatesQuery.isLoading,
      templatesQuery.isFetching,
      refreshTemplates,
      onTemplatesMutated,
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

export const LedgerProvider: FC<{ children: ReactNode; client?: QueryClient }> = ({
  children,
  client,
}) => {
  const [fallbackClient] = useState(() => createLedgerQueryClient());
  return (
    <QueryClientProvider client={client ?? fallbackClient}>
      <LedgerProviderInner>{children}</LedgerProviderInner>
    </QueryClientProvider>
  );
};

export function useLedger(): LedgerContextValue {
  const ctx = useContext(LedgerContext);
  if (!ctx) {
    throw new Error('useLedger must be used within LedgerProvider');
  }
  return ctx;
}
