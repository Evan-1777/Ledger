import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { defaultRate, transactionWindow } from './fixtures';
import { act, render, screen, waitFor } from '@testing-library/react';
import { SessionProvider } from '../src/state/SessionContext';
import { AuthGate } from '../src/components/AuthGate';
import { LedgerProvider, useLedger } from '../src/state/LedgerContext';
import type { LedgerContextValue } from '../src/state/LedgerContext';
import { ApiError, api } from '../src/lib/api';
import type { Category, ExchangeRate, PaymentMethod, RangeStats, StatsSummary, Subscription, Transaction } from '../src/lib/api';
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
  amount: -25,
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

function mountStore() {
  let latest: LedgerContextValue | null = null;
  function Probe() {
    latest = useLedger();
    return (
      <div>
        <div data-testid="first-tx">{latest.transactions[0]?.description ?? 'none'}</div>
        <div data-testid="rate">{latest.exchangeRate.usd_cny.toFixed(4)}</div>
        <div data-testid="tpl-count">{latest.templates.length}</div>
      </div>
    );
  }
  const utils = render(
    <SessionProvider>
      <AuthGate>
        <LedgerProvider>
          <Probe />
        </LedgerProvider>
      </AuthGate>
    </SessionProvider>
  );
  return { ...utils, store: () => latest! };
}

describe('LedgerContext (TanStack Query backed)', () => {
  beforeEach(() => {
    resetHttpRuntimeCache();
    localStorage.clear();
    localStorage.setItem('ledger_token', 'tok-store');

    vi.spyOn(api, 'checkAuth').mockResolvedValue(true);
    vi.spyOn(api, 'getCategories').mockResolvedValue([cat1]);
    vi.spyOn(api, 'getPaymentMethods').mockResolvedValue([pm1]);
    vi.spyOn(api, 'getExchangeRate').mockResolvedValue(defaultRate);
    vi.spyOn(api, 'getTransactionsWindow').mockResolvedValue(transactionWindow([sampleTx(1, '初始无筛选')]));
    vi.spyOn(api, 'getTransactions').mockResolvedValue([sampleTx(2, '筛选结果')]);
    vi.spyOn(api, 'getStatsSummary').mockResolvedValue(sampleSummary);
    vi.spyOn(api, 'getStatsRange').mockResolvedValue(sampleRange);
    vi.spyOn(api, 'getSubscriptionGroups').mockResolvedValue([]);
    vi.spyOn(api, 'getSubscriptions').mockResolvedValue([]);
    vi.spyOn(api, 'getTemplates').mockResolvedValue([]);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  test('hydrates cold-start snapshots and skips snapshot write-through for filtered queries', async () => {
    await writeSnapshot(CACHE_KEYS.transactions, 'same-origin', [sampleTx(99, '缓存首帧')]);
    const { store } = mountStore();

    await waitFor(() => expect(screen.getByTestId('first-tx')).toHaveTextContent('初始无筛选'));

    act(() => {
      store().setTransactionQuery({ type: 'expense', q: '咖啡' });
    });

    await waitFor(() => expect(screen.getByTestId('first-tx')).toHaveTextContent('筛选结果'));
    expect(store().txHasMore).toBeNull();

    const snap = await readSnapshot<Transaction[]>(CACHE_KEYS.transactions, 'same-origin');
    expect(snap?.[0]?.description).toBe('初始无筛选');
  });

  test('ignores stale exchange rate reads older than a completed manual save', async () => {
    const slowRate = deferred<ExchangeRate>();
    vi.spyOn(api, 'getExchangeRate')
      .mockResolvedValueOnce(defaultRate)
      .mockImplementationOnce(() => slowRate.promise);
    vi.spyOn(api, 'updateExchangeRate').mockResolvedValue({
      usd_cny: 7.35,
      updated_at: '2026-12-23T06:00:00Z',
      source: 'manual',
    });

    const { store } = mountStore();
    await waitFor(() => expect(screen.getByTestId('rate')).toHaveTextContent('7.2500'));

    let refreshPromise: Promise<void>;
    act(() => {
      refreshPromise = store().refreshExchangeRate();
    });

    await act(async () => {
      const ok = await store().updateExchangeRate(7.35);
      expect(ok).toBe(true);
    });
    expect(screen.getByTestId('rate')).toHaveTextContent('7.3500');

    await act(async () => {
      slowRate.resolve({ usd_cny: 7.1, updated_at: null, source: 'default' });
      await refreshPromise!;
    });
    expect(screen.getByTestId('rate')).toHaveTextContent('7.3500');
  });

  test('rolls back only target group when subscription reorder fails and blocks concurrent submissions', async () => {
    const subA: Subscription = {
      id: 1, group_id: 1, name: 'A', amount_cents: 1000, amount: 10,
      billing_day: 1, status: 'active', currency: 'CNY', sort_order: 1, created_at: '2026-01-01',
    };
    const subB: Subscription = {
      id: 2, group_id: 1, name: 'B', amount_cents: 2000, amount: 20,
      billing_day: 2, status: 'active', currency: 'CNY', sort_order: 2, created_at: '2026-01-01',
    };
    vi.spyOn(api, 'getSubscriptions').mockResolvedValue([subA, subB]);

    const pendingReorder = deferred<{ success: boolean }>();
    const reorderSpy = vi.spyOn(api, 'reorderSubscriptions').mockImplementation(() => pendingReorder.promise);

    const { store } = mountStore();
    await waitFor(() => expect(store().subscriptions).toHaveLength(2));

    let p1!: Promise<void>;
    let p2!: Promise<void>;
    act(() => {
      p1 = store().reorderSubscriptions(1, [2, 1]);
      p2 = store().reorderSubscriptions(1, [1, 2]); // blocked by sync lock
    });
    expect(reorderSpy).toHaveBeenCalledTimes(1);

    await act(async () => {
      pendingReorder.reject(new ApiError({ status: 500, message: 'server error' }));
      await Promise.all([p1, p2]);
    });

    expect(store().subscriptions.find((s) => s.id === 1)?.sort_order).toBe(1);
    expect(store().subscriptions.find((s) => s.id === 2)?.sort_order).toBe(2);
  });

  test('prunes deleted category from transactionQuery and statsQuery on config refresh', async () => {
    const { store } = mountStore();
    await waitFor(() => expect(store().configLoaded).toBe(true));

    act(() => {
      store().setTransactionQuery({ type: 'expense', categoryId: 1, tagId: 11 });
      store().setStatsQuery({ start: '2026-12-01', end: '2026-12-23', categoryId: 1, tagId: 11 });
    });

    vi.spyOn(api, 'getCategories').mockResolvedValue([]);
    await act(async () => {
      await store().refreshConfig();
    });

    await waitFor(() => {
      expect(store().transactionQuery.categoryId).toBeUndefined();
      expect(store().statsQuery.categoryId).toBeUndefined();
    });
  });
});
