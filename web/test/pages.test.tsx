import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { TooltipProvider } from '../src/ui';
import { OverlayStackProvider } from '../src/components/OverlayStack';
import { PreferencesProvider } from '../src/state/PreferencesContext';
import { AppShell } from '../src/components/AppShell';
import type { NavTab } from '../src/components/AppShell';
import { RecordSheet } from '../src/components/RecordSheet';
import { StreamPage } from '../src/pages/StreamPage';
import { StatsPage } from '../src/pages/StatsPage';
import { SubscriptionsPage } from '../src/pages/SubscriptionsPage';
import { AssetsPage } from '../src/pages/AssetsPage';
import { SettingsPage } from '../src/pages/SettingsPage';
import { api } from '../src/lib/api';
import type { Category, PaymentMethod, RangeStats, StatsSummary, Subscription, Transaction } from '../src/lib/api';
import { useLedger } from '../src/state/LedgerContext';
import { useSession } from '../src/state/SessionContext';
import { defaultRate } from './fixtures';

vi.mock('../src/state/LedgerContext', () => ({
  useLedger: vi.fn(),
}));
vi.mock('../src/state/SessionContext', () => ({
  useSession: vi.fn(),
}));

const NOW = '2026-12-29T10:30:00.000Z';

const CATEGORIES: Category[] = [
  {
    id: 1,
    name: '餐饮',
    sort_order: 1,
    type: 'expense',
    exclude_from_stats: false,
    created_at: NOW,
    tags: [{ id: 10, category_id: 1, name: '午餐', sort_order: 1, created_at: NOW }],
  },
  {
    id: 2,
    name: '工资',
    sort_order: 2,
    type: 'income',
    exclude_from_stats: false,
    created_at: NOW,
    tags: [{ id: 20, category_id: 2, name: '月薪', sort_order: 1, created_at: NOW }],
  },
];

const CHANNELS: PaymentMethod[] = [
  { id: 1, name: '微信支付', sort_order: 1, type: 'asset', initial_balance: 3000, credit_limit: 0, created_at: NOW },
  { id: 2, name: '招行信用卡', sort_order: 2, type: 'liability', initial_balance: 0, credit_limit: 20000, created_at: NOW },
];

const TX: Transaction = {
  id: 101,
  type: 'expense',
  amount_cents: -4500,
  amount: -45,
  description: '手冲咖啡',
  payment_method_id: 1,
  payment_method_name: '微信支付',
  category_id: 1,
  category_name: '餐饮',
  tag_id: 10,
  tag_name: '午餐',
  transacted_at: NOW,
  created_at: NOW,
};

const SUMMARY: StatsSummary = {
  week_expense: 45,
  week_income: 8000,
  month_expense: 45,
  month_income: 8000,
  last_month_expense: 100,
  last_month_income: 8000,
  month_balance: 7955,
  savings_rate: 99.4,
  category_distribution: [
    { id: 1, name: '餐饮', amount: 45, percentage: 100, tags: [{ id: 10, name: '午餐', amount: 45, percentage: 100 }] },
  ],
  income_category_distribution: [
    { id: 2, name: '工资', amount: 8000, percentage: 100, tags: [{ id: 20, name: '月薪', amount: 8000, percentage: 100 }] },
  ],
  payment_distribution: [{ id: 1, name: '微信支付', amount: 45, percentage: 100 }],
  income_payment_distribution: [{ id: 1, name: '微信支付', amount: 8000, percentage: 100 }],
  monthly_trends: [{ month: '2026-12', expense: 45, income: 8000 }],
  asset_summary: {
    total_assets: 10955,
    total_liabilities: 1200,
    net_assets: 9755,
    asset_channels: [{ id: 1, name: '微信支付', type: 'asset', remaining_balance: 10955, initial_balance: 3000, percentage: 100 }],
    liability_channels: [{ id: 2, name: '招行信用卡', type: 'liability', current_debt: 1200, initial_debt: 0, credit_limit: 20000, remaining_credit: 18800, usage_rate: 6 }],
  },
};

const RANGE: RangeStats = {
  days: 29,
  expense: 45,
  income: 8000,
  balance: 7955,
  previous_expense: 100,
  previous_income: 8000,
  expense_count: 1,
  income_count: 1,
  category_distribution: SUMMARY.category_distribution,
  income_category_distribution: SUMMARY.income_category_distribution,
  payment_distribution: SUMMARY.payment_distribution,
  income_payment_distribution: SUMMARY.income_payment_distribution,
  monthly_trends: SUMMARY.monthly_trends,
};

const SUB: Subscription = {
  id: 1,
  group_id: null,
  name: 'iCloud+',
  amount_cents: 2100,
  amount: 21,
  billing_day: 15,
  billing_cycle: 'monthly',
  status: 'active',
  currency: 'CNY',
  sort_order: 1,
  created_at: NOW,
};

function renderFullShell() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const renderTab = (tab: NavTab) => {
    switch (tab) {
      case 'stream':
        return <StreamPage />;
      case 'stats':
        return <StatsPage />;
      case 'subscriptions':
        return <SubscriptionsPage />;
      case 'assets':
        return <AssetsPage />;
      case 'settings':
        return <SettingsPage />;
    }
  };

  return render(
    <QueryClientProvider client={qc}>
      <OverlayStackProvider>
        <PreferencesProvider>
          <TooltipProvider>
            <AppShell renderPage={renderTab} renderRecordHost={() => <RecordSheet />} />
          </TooltipProvider>
        </PreferencesProvider>
      </OverlayStackProvider>
    </QueryClientProvider>
  );
}

describe('All 5 redesigned mobile pages integration', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.mocked(useSession).mockReturnValue({
      phase: 'authenticated',
      serverUrl: null,
      serverKey: 'same-origin',
      isInsecureLocalHttp: false,
      initialSnapshots: null,
      busy: false,
      loginError: null,
      clearLoginError: vi.fn(),
      login: vi.fn(),
      logout: vi.fn().mockResolvedValue(undefined),
      expire: vi.fn(),
      updateServer: vi.fn(),
      revalidate: vi.fn(),
    });

    vi.mocked(useLedger).mockReturnValue({
      categories: CATEGORIES,
      paymentMethods: CHANNELS,
      configLoading: false,
      configLoaded: true,
      configError: null,
      exchangeRate: defaultRate,
      exchangeRateSaving: false,
      refreshExchangeRate: vi.fn().mockResolvedValue(undefined),
      updateExchangeRate: vi.fn().mockResolvedValue(true),
      syncExchangeRate: vi.fn().mockResolvedValue(true),
      transactions: [TX],
      transactionQuery: { type: 'all' },
      transactionsLoading: false,
      transactionsLoaded: true,
      transactionsError: null,
      txWindowDays: 31,
      txHasMore: false,
      txLatestOlderAt: null,
      transactionsExpanding: false,
      ensureTransactionWindowDays: vi.fn(),
      loadMoreTransactions: vi.fn().mockResolvedValue(undefined),
      statsSummary: SUMMARY,
      statsLoading: false,
      statsLoaded: true,
      statsError: null,
      rangeStats: RANGE,
      statsQuery: { start: '2026-12-01', end: '2026-12-29' },
      rangeLoading: false,
      rangeLoaded: true,
      rangeError: null,
      subscriptionGroups: [],
      subscriptions: [SUB],
      subscriptionsLoading: false,
      subscriptionsLoaded: true,
      subscriptionsError: null,
      subscriptionsReordering: false,
      reorderSubscriptions: vi.fn().mockResolvedValue(undefined),
      templates: [],
      templatesLoading: false,
      templatesLoaded: true,
      refreshTemplates: vi.fn().mockResolvedValue(undefined),
      onTemplatesMutated: vi.fn().mockResolvedValue(undefined),
      toasts: [],
      showToast: vi.fn(),
      dismissToast: vi.fn(),
      setTransactionQuery: vi.fn(),
      setStatsQuery: vi.fn(),
      refreshConfig: vi.fn().mockResolvedValue(undefined),
      refreshTransactions: vi.fn().mockResolvedValue(undefined),
      refreshStatsSummary: vi.fn().mockResolvedValue(undefined),
      refreshRangeStats: vi.fn().mockResolvedValue(undefined),
      refreshSubscriptions: vi.fn().mockResolvedValue(undefined),
      onTransactionMutated: vi.fn().mockResolvedValue(undefined),
      onConfigMutated: vi.fn().mockResolvedValue(undefined),
      onSubscriptionsMutated: vi.fn().mockResolvedValue(undefined),
    });

    vi.spyOn(api, 'getBudgets').mockResolvedValue([]);
    vi.spyOn(api, 'getNetWorthTrend').mockResolvedValue([
      { month: '2026-12', total_assets: 10955, total_liabilities: 1200, net_assets: 9755 },
    ]);
    vi.spyOn(api, 'recordSubscription').mockResolvedValue({
      transaction: TX,
      subscription: SUB,
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('navigates across Stream, Stats, Subscriptions, Assets, and independent Settings cleanly', async () => {
    const user = userEvent.setup();
    renderFullShell();

    // 1. Stream
    expect(screen.getByRole('heading', { name: '流水' })).toBeInTheDocument();
    expect(screen.getByText('手冲咖啡')).toBeInTheDocument();

    // Open transaction detail sheet
    await user.click(screen.getByText('手冲咖啡'));
    expect(screen.getByTestId('tx-detail-sheet')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '关闭' }));

    // 2. Stats
    await user.click(screen.getByRole('button', { name: '统计' }));
    expect(await screen.findByRole('heading', { name: '统计' })).toBeInTheDocument();
    expect(screen.getByText('餐饮')).toBeInTheDocument();

    // 3. Subscriptions
    await user.click(screen.getByRole('button', { name: '订阅' }));
    expect(await screen.findByRole('heading', { name: '订阅' })).toBeInTheDocument();
    expect(screen.getByText('iCloud+')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '入账 iCloud+' }));
    await waitFor(() => {
      expect(api.recordSubscription).toHaveBeenCalledWith(1);
    });

    // 4. Assets & privacy toggle (disables account details while hidden)
    await user.click(screen.getByRole('button', { name: '资产' }));
    expect(await screen.findByRole('heading', { name: '资产' })).toBeInTheDocument();
    expect(screen.getByText('招行信用卡')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '隐藏金额' }));
    expect(screen.getAllByText('••••••').length).toBeGreaterThan(0);
    expect(screen.getByRole('button', { name: /招行信用卡/ })).toBeDisabled();

    // 5. Settings via topbar gear button (independent page hiding bottom dock)
    await user.click(screen.getByRole('button', { name: '设置' }));
    expect(await screen.findByRole('heading', { name: '设置' })).toBeInTheDocument();
    expect(screen.getByText(/版本 v/)).toBeInTheDocument();
    // Returning from Settings restores Assets tab
    await user.click(screen.getByRole('button', { name: '返回' }));
    expect(await screen.findByRole('heading', { name: '资产' })).toBeInTheDocument();
  });

  it('supports Stream partial refund, Assets balance calibration, and Stats budget save', async () => {
    const user = userEvent.setup();
    vi.spyOn(api, 'refundTransaction').mockResolvedValue({
      ...TX,
      refund_amount_cents: 1500,
      refund_amount: 15,
      refunded_at: NOW,
    });
    vi.spyOn(api, 'calibratePaymentMethod').mockResolvedValue({
      id: 1,
      type: 'asset',
      previous_value: 10955,
      current_value: 11000,
      delta: 45,
      initial_balance: 3045,
    });
    vi.spyOn(api, 'upsertBudget').mockResolvedValue([
      {
        id: 1,
        category_id: null,
        category_name: '总预算',
        amount_cents: 300000,
        amount: 3000,
        spent_cents: 4500,
        spent: 45,
        remaining_cents: 295500,
        remaining: 2955,
        usage_rate: 1.5,
        status: 'normal',
      },
    ]);

    renderFullShell();

    // Stream partial refund flow
    await user.click(screen.getByText('手冲咖啡'));
    await user.click(screen.getByRole('button', { name: '退款' }));
    await user.type(screen.getByPlaceholderText('45.00'), '15');
    await user.click(screen.getByRole('button', { name: '确认退款' }));
    await waitFor(() => {
      expect(api.refundTransaction).toHaveBeenCalledWith(101, 15);
    });
    await user.click(screen.getByRole('button', { name: '关闭' }));

    // Stats budget upsert flow
    await user.click(screen.getByRole('button', { name: '统计' }));
    await user.click(await screen.findByRole('button', { name: /设置预算/ }));
    await user.type(screen.getByLabelText('预算金额'), '3000');
    await user.click(screen.getByRole('button', { name: '保存预算' }));
    await waitFor(() => {
      expect(api.upsertBudget).toHaveBeenCalledWith({ category_id: null, amount: 3000 });
    });
    await user.click(screen.getByRole('button', { name: '关闭' }));

    // Assets balance calibration flow
    await user.click(screen.getByRole('button', { name: '资产' }));
    await user.click(await screen.findByText('微信支付'));
    await user.click(screen.getByRole('button', { name: '余额校准' }));
    const balInput = screen.getByDisplayValue('10955.00');
    await user.clear(balInput);
    await user.type(balInput, '11000');
    await user.click(screen.getByRole('button', { name: '确认校准' }));
    await waitFor(() => {
      expect(api.calibratePaymentMethod).toHaveBeenCalledWith(1, 11000);
    });
  });
});
