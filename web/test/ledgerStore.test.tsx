import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { defaultRate, transactionWindow } from './fixtures';
import { act, render, screen, waitFor } from '@testing-library/react';
import { SessionProvider, useSession } from '../src/state/SessionContext';
import { AuthGate } from '../src/components/AuthGate';
import { LedgerProvider, useLedger } from '../src/state/LedgerContext';
import type { LedgerContextValue } from '../src/state/LedgerContext';
import { ApiError, api } from '../src/lib/api';
import type { Category, ExchangeRate, PaymentMethod, RangeStats, StatsSummary, Subscription, Transaction, TransactionWindowResponse } from '../src/lib/api';
import { CACHE_KEYS, readSnapshot, writeSnapshot } from '../src/lib/cache';
import { resetHttpRuntimeCache } from '../src/native/http';

const cat1: Category = {
  id: 1,
  name: '餐饮',
  sort_order: 1,
  type: 'expense',
  exclude_from_stats: false,
  created_at: '2026-01-01T00:00:00Z',
  tags: [{ id: 11, category_id: 1, name: '午餐', sort_order: 1, created_at: '2026-01-01T00:00:00Z' }],
};

const pm1: PaymentMethod = {
  id: 10,
  name: '招商储蓄卡',
  sort_order: 1,
  type: 'asset',
  initial_balance: 1000,
  credit_limit: 0,
  created_at: '2026-01-01T00:00:00Z',
};

const sampleTx = (id: number, desc: string): Transaction => ({
  id,
  type: 'expense',
  amount_cents: -2500,
  amount: 25,
  description: desc,
  payment_method_id: 10,
  payment_method_name: '招商储蓄卡',
  category_id: 1,
  category_name: '餐饮',
  tag_id: 11,
  tag_name: '午餐',
  transacted_at: '2026-10-15T12:00:00Z',
  created_at: '2026-10-15T12:00:00Z',
});

const sampleSummary: StatsSummary = {
  week_expense: 100,
  week_income: 0,
  month_expense: 500,
  month_income: 3000,
  last_month_expense: 400,
  last_month_income: 3000,
  month_balance: 2500,
  savings_rate: 83.3,
  category_distribution: [],
  income_category_distribution: [],
  payment_distribution: [],
  income_payment_distribution: [],
  monthly_trends: [],
  asset_summary: {
    total_assets: 1000,
    total_liabilities: 0,
    net_assets: 1000,
    asset_channels: [],
    liability_channels: [],
  },
};

const sampleRange: RangeStats = {
  days: 15,
  expense: 500,
  income: 3000,
  balance: 2500,
  previous_expense: 400,
  previous_income: 3000,
  expense_count: 5,
  income_count: 1,
  category_distribution: [],
  income_category_distribution: [],
  payment_distribution: [],
  income_payment_distribution: [],
  monthly_trends: [],
};

function deferred<T>() {
  let resolve!: (val: T) => void;
  let reject!: (err: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function renderStore(onFirstRender?: (ledger: LedgerContextValue) => void) {
  const ref: { current?: LedgerContextValue } = {};
  function Probe() {
    const ledger = useLedger();
    if (!ref.current) onFirstRender?.(ledger);
    ref.current = ledger;
    return null;
  }
  render(<SessionProvider><AuthGate><LedgerProvider><Probe /></LedgerProvider></AuthGate></SessionProvider>);
  return () => ref.current!;
}

describe('LedgerContext state hub', () => {
  beforeEach(() => {
    resetHttpRuntimeCache();
    localStorage.clear();
    localStorage.setItem('ledger_token', 'tok-1');

    vi.spyOn(api, 'checkAuth').mockResolvedValue(true);
    vi.spyOn(api, 'getCategories').mockResolvedValue([cat1]);
    vi.spyOn(api, 'getPaymentMethods').mockResolvedValue([pm1]);
    vi.spyOn(api, 'getTransactions').mockResolvedValue([sampleTx(1, '全量结果')]);
    vi.spyOn(api, 'getTransactionsWindow').mockResolvedValue(transactionWindow([sampleTx(1, '最新午餐')]));
    vi.spyOn(api, 'getExchangeRate').mockResolvedValue(defaultRate);
    vi.spyOn(api, 'getStatsSummary').mockResolvedValue(sampleSummary);
    vi.spyOn(api, 'getStatsRange').mockResolvedValue(sampleRange);
    vi.spyOn(api, 'getSubscriptionGroups').mockResolvedValue([]);
    vi.spyOn(api, 'getSubscriptions').mockResolvedValue([]);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  test('hydrates snapshot synchronously and preserves snapshot with Toast when background refresh fails', async () => {
    await writeSnapshot(CACHE_KEYS.transactions, 'same-origin', [sampleTx(99, '缓存早饭')]);
    await writeSnapshot(CACHE_KEYS.config, 'same-origin', {
      categories: [cat1],
      paymentMethods: [pm1],
    });
    await writeSnapshot(CACHE_KEYS.stats, 'same-origin', sampleSummary);

    vi.spyOn(api, 'getTransactionsWindow').mockRejectedValue(
      new ApiError({ status: 0, isNetworkError: true, message: '网络不可达' })
    );

    let firstRenderHadSnapshot = false;
    let recordedFirst = false;

    function Viewer() {
      const ledger = useLedger();
      if (!recordedFirst) {
        recordedFirst = true;
        firstRenderHadSnapshot =
          ledger.transactionsLoaded && ledger.transactions[0]?.description === '缓存早饭';
      }
      return (
        <div>
          <span data-testid="tx">{ledger.transactions[0]?.description ?? 'none'}</span>
          <span data-testid="err">{ledger.transactionsError ?? 'no-err'}</span>
          <span data-testid="toast">{ledger.toasts.map((t) => t.message).join('|')}</span>
        </div>
      );
    }

    render(
      <SessionProvider>
        <AuthGate>
          <LedgerProvider>
            <Viewer />
          </LedgerProvider>
        </AuthGate>
      </SessionProvider>
    );

    await waitFor(() => {
      expect(screen.getByTestId('toast')).toHaveTextContent('网络不可达');
    });
    expect(firstRenderHadSnapshot).toBe(true);
    expect(screen.getByTestId('tx')).toHaveTextContent('缓存早饭');
    expect(screen.getByTestId('err')).toHaveTextContent('no-err');
  });

  test('drops stale generation query responses and skips snapshot write-through for filtered queries', async () => {
    const slowFirst = deferred<Transaction[]>();
    const fastSecond = deferred<Transaction[]>();

    vi.spyOn(api, 'getTransactionsWindow').mockResolvedValue(transactionWindow([sampleTx(1, '初始无筛选')]));
    vi.spyOn(api, 'getTransactions').mockReturnValueOnce(slowFirst.promise).mockReturnValueOnce(fastSecond.promise);

    const storeRef: { current: LedgerContextValue | null } = { current: null };
    function Harness() {
      const ledger = useLedger();
      storeRef.current = ledger;
      return <div data-testid="tx">{ledger.transactions[0]?.description ?? ''}</div>;
    }

    render(
      <SessionProvider>
        <AuthGate>
          <LedgerProvider>
            <Harness />
          </LedgerProvider>
        </AuthGate>
      </SessionProvider>
    );

    await waitFor(() => expect(screen.getByTestId('tx')).toHaveTextContent('初始无筛选'));

    // Rapidly fire query A (slow) then query B (fast)
    act(() => {
      storeRef.current?.setTransactionQuery({ type: 'expense', q: '慢查询' });
      storeRef.current?.setTransactionQuery({ type: 'income', q: '快查询' });
    });

    await act(async () => {
      fastSecond.resolve([sampleTx(2, '快查询结果')]);
      await Promise.resolve();
    });
    await waitFor(() => expect(screen.getByTestId('tx')).toHaveTextContent('快查询结果'));

    // Now stale slow query resolves — must be ignored!
    await act(async () => {
      slowFirst.resolve([sampleTx(3, '过时慢结果')]);
      await Promise.resolve();
    });
    expect(screen.getByTestId('tx')).toHaveTextContent('快查询结果');

    // Cold-start cache must still contain the unfiltered initial list, NOT the filtered query result
    const cached = await readSnapshot<Transaction[]>(CACHE_KEYS.transactions, 'same-origin');
    expect(cached?.[0]?.description).toBe('初始无筛选');
  });

  test('expands whole windows without replacing the cold snapshot and refreshes mutations at the expanded depth', async () => {
    const initial = [sampleTx(1, '窗口内')];
    const expanded = [...initial, sampleTx(2, '历史')];
    const windows = vi.spyOn(api, 'getTransactionsWindow')
      .mockResolvedValueOnce(transactionWindow(initial, 30, 60))
      .mockRejectedValueOnce(new Error('离线'))
      .mockResolvedValueOnce(transactionWindow(expanded, 60, 90))
      .mockResolvedValueOnce(transactionWindow(expanded, 60, 90))
      .mockResolvedValue(transactionWindow(initial, 30, 60));
    const store = renderStore();
    await waitFor(() => expect(store()?.txHasMore).toBe(true));
    await act(async () => { await store().loadMoreTransactions(); });
    expect(store().transactions).toEqual(initial);
    expect(store().txHasMore).toBe(true);
    await act(async () => { await store().loadMoreTransactions(); });
    expect(store().transactions).toEqual(expanded);
    expect(await readSnapshot(CACHE_KEYS.transactions, 'same-origin')).toEqual(initial);
    await act(async () => { store().setTransactionQuery({ type: 'all' }); });
    expect(windows).toHaveBeenCalledTimes(3);
    await act(async () => { await store().onTransactionMutated(); });
    expect(windows).toHaveBeenLastCalledWith({ days: 60 });

    const pending = deferred<TransactionWindowResponse>();
    windows.mockReturnValueOnce(pending.promise);
    let expansion!: Promise<void>;
    await act(async () => { expansion = store().loadMoreTransactions(); });
    expect(windows).toHaveBeenLastCalledWith({ days: 90 });
    expect(store().transactionsExpanding).toBe(true);
    expect(store().transactions).toEqual(expanded);
    await act(async () => { store().setTransactionQuery({ q: '历史' }); });
    expect(api.getTransactions).toHaveBeenLastCalledWith({ q: '历史', all: true });
    const filtered = store().transactions;
    await act(async () => { pending.resolve(transactionWindow(expanded, 90)); await expansion; });
    expect(store().transactions).toEqual(filtered);
    expect(store().txHasMore).toBeNull();
    await act(async () => { store().setTransactionQuery({}); });
    expect(windows).toHaveBeenLastCalledWith({ days: 30 });
    expect(store().transactions).toEqual(initial);
  });

  test('hydrates the shared rate, isolates read failures and ignores reads older than a successful save', async () => {
    const cached: ExchangeRate = { usd_cny: 6.9, source: 'manual', updated_at: cat1.created_at };
    await writeSnapshot(CACHE_KEYS.config, 'same-origin', { categories: [cat1], paymentMethods: [pm1], exchangeRate: cached });
    const reads = vi.spyOn(api, 'getExchangeRate').mockRejectedValueOnce(new Error('汇率读取失败'));
    let first: ExchangeRate | undefined;
    const store = renderStore((ledger) => { first = ledger.exchangeRate; });
    await waitFor(() => expect(store()?.transactionsLoaded).toBe(true));
    expect(first).toEqual(cached);
    expect(store().exchangeRate).toEqual(cached);
    expect(store().configError).toBeNull();
    expect(store().categories).toEqual([cat1]);
    expect(store().paymentMethods).toEqual([pm1]);
    vi.spyOn(api, 'syncExchangeRate').mockRejectedValueOnce(new Error('离线'));
    await act(async () => { expect(await store().syncExchangeRate()).toBe(false); });
    expect(store().exchangeRate).toEqual(cached);

    const slow = deferred<ExchangeRate>();
    reads.mockReturnValueOnce(slow.promise);
    let request!: Promise<void>;
    await act(async () => { request = store().refreshExchangeRate(); });
    const saved: ExchangeRate = { usd_cny: 7.185, source: 'manual', updated_at: '2026-12-10T03:00:00Z' };
    vi.spyOn(api, 'updateExchangeRate').mockResolvedValue(saved);
    await act(async () => { expect(await store().updateExchangeRate(7.185)).toBe(true); });
    await act(async () => { slow.resolve(defaultRate); await request; });
    expect(store().exchangeRate).toEqual(saved);
    expect(await readSnapshot(CACHE_KEYS.config, 'same-origin')).toEqual({ categories: [cat1], paymentMethods: [pm1], exchangeRate: saved });
  });

  test('locks repeated reorder submissions, rolls back only the target group, and discards stale refreshes', async () => {
    const base: Subscription = { id: 1, group_id: 1, name: 'A', amount_cents: 450, amount: 4.5, billing_day: 1, status: 'active', currency: 'USD', sort_order: 1, created_at: cat1.created_at };
    const initial = [base, { ...base, id: 2, name: 'B', sort_order: 2 }, { ...base, id: 3, name: 'C', group_id: null }];
    const loads = vi.spyOn(api, 'getSubscriptions').mockResolvedValue(initial);
    const pending = deferred<{ success: boolean }>();
    const save = vi.spyOn(api, 'reorderSubscriptions').mockReturnValue(pending.promise);
    const store = renderStore();
    await waitFor(() => expect(store()?.subscriptionsLoaded).toBe(true));
    const stale = deferred<Subscription[]>();
    loads.mockReturnValueOnce(stale.promise);
    let refresh!: Promise<void>;
    let reorder!: Promise<void>;
    await act(async () => { refresh = store().refreshSubscriptions(); });
    await act(async () => { reorder = store().reorderSubscriptions(1, [2, 1]); await store().reorderSubscriptions(1, [1, 2]); });
    expect(save).toHaveBeenCalledExactlyOnceWith(1, [2, 1]);
    expect(store().subscriptions.map((s) => s.sort_order)).toEqual([2, 1, 1]);
    await act(async () => { stale.resolve([]); await refresh; });
    expect(store().subscriptions).toHaveLength(3);
    await act(async () => { pending.reject(new Error('网络断开')); await reorder; });
    expect(store().subscriptions).toEqual(initial);
    expect(store().toasts.map((t) => t.message)).toContain('订阅排序保存失败，已恢复原顺序');
  });

  test('prunes deleted category from transactionQuery and statsQuery on refreshConfig', async () => {
    const storeRef: { current: LedgerContextValue | null } = { current: null };
    function Harness() {
      const ledger = useLedger();
      storeRef.current = ledger;
      return (
        <div>
          <span data-testid="tx-cat">{String(ledger.transactionQuery.categoryId ?? 'none')}</span>
          <span data-testid="stats-cat">{String(ledger.statsQuery.categoryId ?? 'none')}</span>
        </div>
      );
    }

    render(
      <SessionProvider>
        <AuthGate>
          <LedgerProvider>
            <Harness />
          </LedgerProvider>
        </AuthGate>
      </SessionProvider>
    );

    await waitFor(() => expect(storeRef.current?.configLoaded).toBe(true));

    act(() => {
      storeRef.current?.setTransactionQuery({ categoryId: 1, tagId: 11 });
      storeRef.current?.setStatsQuery({ start: '2026-10-01', end: '2026-10-15', categoryId: 1, tagId: 11 });
    });

    expect(screen.getByTestId('tx-cat')).toHaveTextContent('1');
    expect(screen.getByTestId('stats-cat')).toHaveTextContent('1');

    // Simulate category 1 deleted on server
    vi.spyOn(api, 'getCategories').mockResolvedValue([]);
    await act(async () => {
      await storeRef.current?.refreshConfig();
    });

    expect(screen.getByTestId('tx-cat')).toHaveTextContent('none');
    expect(screen.getByTestId('stats-cat')).toHaveTextContent('none');
  });

  test('401 error during domain fetch triggers session.expire()', async () => {
    let currentPhase = '';
    function PhaseWatcher() {
      const { phase } = useSession();
      currentPhase = phase;
      return null;
    }

    const storeRef: { current: LedgerContextValue | null } = { current: null };
    function Harness() {
      storeRef.current = useLedger();
      return <div>authed-view</div>;
    }

    render(
      <SessionProvider>
        <PhaseWatcher />
        <AuthGate>
          <LedgerProvider>
            <Harness />
          </LedgerProvider>
        </AuthGate>
      </SessionProvider>
    );

    await waitFor(() => expect(screen.getByText('authed-view')).toBeInTheDocument());

    vi.spyOn(api, 'getTransactionsWindow').mockRejectedValueOnce(
      new ApiError({ status: 401, isUnauthorized: true, message: 'unauthorized' })
    );

    await act(async () => {
      await storeRef.current?.refreshTransactions();
    });

    await waitFor(() => expect(currentPhase).toBe('locked'));
    expect(localStorage.getItem('ledger_token')).toBeNull();
  });
});
