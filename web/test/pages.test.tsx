import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { OverlayStackProvider } from '../src/components/OverlayStack';
import { PreferencesProvider } from '../src/state/PreferencesContext';
import { SessionProvider } from '../src/state/SessionContext';
import { LedgerProvider } from '../src/state/LedgerContext';
import { AppShell, useAppShell } from '../src/components/AppShell';
import { StreamPage } from '../src/pages/StreamPage';
import { StatsPage } from '../src/pages/StatsPage';
import { SubscriptionsPage } from '../src/pages/SubscriptionsPage';
import { AssetsPage } from '../src/pages/AssetsPage';
import { SettingsPage } from '../src/pages/SettingsPage';
import { ApiError, api } from '../src/lib/api';
import type {
  Category,
  PaymentMethod,
  RangeStats,
  StatsSummary,
  Subscription,
  SubscriptionGroup,
  Transaction,
} from '../src/lib/api';
import { tokenStorage } from '../src/native/storage';

const NOW = '2026-12-05T09:00:00.000Z';

const CATEGORIES: Category[] = [
  {
    id: 1,
    name: '餐饮',
    sort_order: 1,
    type: 'expense',
    exclude_from_stats: false,
    created_at: NOW,
    tags: [
      { id: 10, category_id: 1, name: '早餐', sort_order: 1, created_at: NOW },
      { id: 11, category_id: 1, name: '咖啡', sort_order: 2, created_at: NOW },
    ],
  },
  {
    id: 2,
    name: '报销垫付',
    sort_order: 2,
    type: 'expense',
    exclude_from_stats: true,
    created_at: NOW,
    tags: [{ id: 20, category_id: 2, name: '差旅', sort_order: 1, created_at: NOW }],
  },
  {
    id: 3,
    name: '工资',
    sort_order: 3,
    type: 'income',
    exclude_from_stats: false,
    created_at: NOW,
    tags: [{ id: 30, category_id: 3, name: '月薪', sort_order: 1, created_at: NOW }],
  },
  {
    id: 90,
    name: '账户转账',
    sort_order: 90,
    type: 'system',
    exclude_from_stats: true,
    created_at: NOW,
    tags: [{ id: 900, category_id: 90, name: '内部转账', sort_order: 1, created_at: NOW }],
  },
];

const CHANNELS: PaymentMethod[] = [
  { id: 101, name: '招行储蓄卡', sort_order: 1, type: 'asset', initial_balance: 10000, credit_limit: 0, created_at: NOW },
  { id: 102, name: '招行信用卡', sort_order: 2, type: 'liability', initial_balance: 0, credit_limit: 20000, created_at: NOW },
];

const SAMPLE_TXS: Transaction[] = [
  {
    id: 1,
    type: 'expense',
    amount_cents: -5000,
    amount: -50,
    description: '拿铁咖啡',
    payment_method_id: 102,
    payment_method_name: '招行信用卡',
    category_id: 1,
    category_name: '餐饮',
    tag_id: 11,
    tag_name: '咖啡',
    transacted_at: '2026-12-05T08:30:00.000Z',
    created_at: NOW,
    refunded_at: null,
  },
  {
    id: 2,
    type: 'expense',
    amount_cents: -3000,
    amount: -30,
    description: '已退外卖',
    payment_method_id: 102,
    payment_method_name: '招行信用卡',
    category_id: 1,
    category_name: '餐饮',
    tag_id: 10,
    tag_name: '早餐',
    transacted_at: '2026-12-05T07:30:00.000Z',
    created_at: NOW,
    refunded_at: '2026-12-05T08:00:00.000Z',
  },
  {
    id: 3,
    type: 'expense',
    amount_cents: -20000,
    amount: -200,
    description: '机票垫付',
    payment_method_id: 101,
    payment_method_name: '招行储蓄卡',
    category_id: 2,
    category_name: '报销垫付',
    tag_id: 20,
    tag_name: '差旅',
    transacted_at: '2026-12-05T06:00:00.000Z',
    created_at: NOW,
    refunded_at: null,
  },
  {
    id: 4,
    type: 'transfer',
    amount_cents: 10000,
    amount: 100,
    fee_cents: 100,
    fee: 1,
    description: '账户转账',
    payment_method_id: 101,
    payment_method_name: '招行储蓄卡',
    source_payment_method_id: 101,
    source_payment_method_name: '微信零钱',
    category_id: 90,
    category_name: '账户转账',
    tag_id: 900,
    tag_name: '内部转账',
    transacted_at: '2026-12-05T05:00:00.000Z',
    created_at: NOW,
  },
];

const SUMMARY_STATS: StatsSummary = {
  week_expense: 50,
  week_income: 5000,
  month_expense: 50,
  month_income: 5000,
  last_month_expense: 100,
  last_month_income: 5000,
  month_balance: 4950,
  savings_rate: 99,
  category_distribution: [],
  income_category_distribution: [],
  payment_distribution: [],
  income_payment_distribution: [],
  monthly_trends: [],
  asset_summary: {
    total_assets: 10000,
    total_liabilities: 500,
    net_assets: 9500,
    asset_channels: [],
    liability_channels: [],
  },
};

const SAMPLE_RANGE_STATS: RangeStats = {
  days: 30,
  expense: 1500,
  income: 6000,
  balance: 4500,
  previous_expense: 1000,
  previous_income: 0,
  expense_count: 12,
  income_count: 1,
  category_distribution: [
    {
      id: 1,
      name: '餐饮',
      amount: 1500,
      percentage: 100,
      tags: [
        { id: 10, name: '早餐', amount: 600, percentage: 40 },
        { id: 11, name: '咖啡', amount: 900, percentage: 60 },
      ],
    },
  ],
  income_category_distribution: [
    {
      id: 3,
      name: '工资',
      amount: 6000,
      percentage: 100,
      tags: [{ id: 30, name: '月薪', amount: 6000, percentage: 100 }],
    },
  ],
  payment_distribution: [{ id: 102, name: '招行信用卡', amount: 1500, percentage: 100 }],
  income_payment_distribution: [{ id: 101, name: '招行储蓄卡', amount: 6000, percentage: 100 }],
  monthly_trends: [
    { month: '2026-11', expense: 1000, income: 5500 },
    { month: '2026-12', expense: 1500, income: 6000 },
  ],
};

function renderWithShell(
  initialTab: 'stream' | 'stats' | 'subscriptions' | 'assets' | 'settings'
) {
  function Router() {
    const shell = useAppShell();
    return (
      <div>
        <div data-testid="current-tab">{shell.activeTab}</div>
        <div data-testid="settings-section">{shell.settingsSection}</div>
        {shell.activeTab === 'stream' && <StreamPage />}
        {shell.activeTab === 'stats' && <StatsPage />}
        {shell.activeTab === 'subscriptions' && <SubscriptionsPage />}
        {shell.activeTab === 'assets' && <AssetsPage />}
        {shell.activeTab === 'settings' && <SettingsPage />}
      </div>
    );
  }

  function Initializer() {
    const shell = useAppShell();
    return (
      <>
        <button type="button" onClick={() => shell.setActiveTab(initialTab)}>
          go-{initialTab}
        </button>
        <Router />
      </>
    );
  }

  return render(
    <OverlayStackProvider>
      <PreferencesProvider>
        <SessionProvider>
          <LedgerProvider>
            <AppShell
              renderPage={() => <Initializer />}
              renderRecordHost={() => null}
            />
          </LedgerProvider>
        </SessionProvider>
      </PreferencesProvider>
    </OverlayStackProvider>
  );
}

describe('StreamPage', () => {
  beforeEach(async () => {
    vi.restoreAllMocks();
    window.localStorage.clear();
    await tokenStorage.setToken('test-token');
    vi.spyOn(api, 'checkAuth').mockResolvedValue(true);
    vi.spyOn(api, 'getCategories').mockResolvedValue(CATEGORIES);
    vi.spyOn(api, 'getPaymentMethods').mockResolvedValue(CHANNELS);
    vi.spyOn(api, 'getTransactions').mockResolvedValue(SAMPLE_TXS);
    vi.spyOn(api, 'getStatsSummary').mockResolvedValue(SUMMARY_STATS);
    vi.spyOn(api, 'getStatsRange').mockResolvedValue(SAMPLE_RANGE_STATS);
    vi.spyOn(api, 'getSubscriptionGroups').mockResolvedValue([]);
    vi.spyOn(api, 'getSubscriptions').mockResolvedValue([]);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('excludes refunded and exclude_from_stats transactions from day subtotal and only renders refund button for expense/income', async () => {
    renderWithShell('stream');

    await waitFor(() => expect(screen.getByText('拿铁咖啡')).toBeInTheDocument());

    // Day subtotal should only count 拿铁咖啡 (¥50.00), excluding 已退外卖 (¥30) and 机票垫付 (exclude_from_stats ¥200)
    expect(screen.getByText('支 ¥50.00')).toBeInTheDocument();

    // Transfer row has no refund button, while expense rows have 退款 / 撤销退款
    expect(screen.getAllByRole('button', { name: '退款' })).toHaveLength(2);
    expect(screen.getAllByRole('button', { name: '撤销退款' })).toHaveLength(1);
    expect(screen.getByText('已退款')).toBeInTheDocument();
  });

  it('supports inline reversible refund toggle', async () => {
    const user = userEvent.setup();
    const refundSpy = vi.spyOn(api, 'refundTransaction').mockResolvedValue({
      ...SAMPLE_TXS[0],
      refunded_at: '2026-12-05T10:00:00.000Z',
    });
    const cancelSpy = vi.spyOn(api, 'cancelRefundTransaction').mockResolvedValue({
      ...SAMPLE_TXS[1],
      refunded_at: null,
    });

    renderWithShell('stream');
    await waitFor(() => expect(screen.getByText('拿铁咖啡')).toBeInTheDocument());

    await user.click(screen.getAllByRole('button', { name: '退款' })[0]);
    await waitFor(() => expect(refundSpy).toHaveBeenCalledWith(1));

    await user.click(screen.getByRole('button', { name: '撤销退款' }));
    await waitFor(() => expect(cancelSpy).toHaveBeenCalledWith(2));
  });

  it('debounces search by 300ms and clears immediately on clear button click', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const txSpy = vi.spyOn(api, 'getTransactions').mockResolvedValue(SAMPLE_TXS);

    renderWithShell('stream');
    await waitFor(() => expect(txSpy).toHaveBeenCalledTimes(1));

    const input = screen.getByLabelText('搜索流水');
    fireEvent.change(input, { target: { value: '咖啡' } });

    // Before 300ms, no new API call
    await act(async () => {
      vi.advanceTimersByTime(200);
    });
    expect(txSpy).toHaveBeenCalledTimes(1);

    // After 300ms, API called with q='咖啡'
    await act(async () => {
      vi.advanceTimersByTime(150);
    });
    await waitFor(() =>
      expect(txSpy).toHaveBeenLastCalledWith(expect.objectContaining({ q: '咖啡' }))
    );

    // Clear button clears immediately without waiting 300ms
    const callsBeforeClear = txSpy.mock.calls.length;
    fireEvent.click(screen.getByRole('button', { name: '清除搜索' }));
    await waitFor(() => expect(txSpy.mock.calls.length).toBeGreaterThan(callsBeforeClear));
    expect(txSpy).toHaveBeenLastCalledWith(expect.not.objectContaining({ q: '咖啡' }));
  });

  it('applies and resets 5-dim draft filters without premature requests while editing draft', async () => {
    const user = userEvent.setup();
    const txSpy = vi.spyOn(api, 'getTransactions').mockResolvedValue(SAMPLE_TXS);

    renderWithShell('stream');
    await waitFor(() => expect(txSpy).toHaveBeenCalledTimes(1));

    await user.click(screen.getByRole('button', { name: '筛选流水' }));
    const sheet = await screen.findByRole('dialog', { name: '筛选流水' });
    const resetInitial = within(sheet).getByRole('button', { name: '重置' });
    expect(resetInitial).toBeDisabled();

    const callsWhileDrafting = txSpy.mock.calls.length;
    await user.click(within(sheet).getByRole('tab', { name: '支出' }));
    expect(resetInitial).not.toBeDisabled();

    // Draft-only reset clears draft while keeping sheet open without issuing redundant requests
    await user.click(resetInitial);
    expect(within(sheet).getByRole('tab', { name: '全部' })).toHaveAttribute('aria-selected', 'true');
    expect(resetInitial).toBeDisabled();
    expect(screen.getByRole('dialog', { name: '筛选流水' })).toBeInTheDocument();
    expect(txSpy.mock.calls.length).toBe(callsWhileDrafting);

    await user.click(within(sheet).getByRole('tab', { name: '支出' }));
    await user.click(within(sheet).getByRole('button', { name: '餐饮' }));
    await user.click(within(sheet).getByRole('button', { name: '咖啡' }));
    await user.click(within(sheet).getByRole('button', { name: '招行信用卡' }));
    expect(txSpy.mock.calls.length).toBe(callsWhileDrafting);

    await user.click(within(sheet).getByRole('button', { name: '应用筛选' }));
    await waitFor(() =>
      expect(txSpy).toHaveBeenLastCalledWith(
        expect.objectContaining({
          type: 'expense',
          categoryId: 1,
          tagId: 11,
          paymentMethodId: 102,
        })
      )
    );
    expect(screen.getByRole('region', { name: '当前筛选条件' })).toHaveTextContent(
      '支出 · 餐饮 · 咖啡 · 招行信用卡'
    );

    // Type search keyword q, then reset active filter -> clears dimensions & closes sheet while preserving q
    await user.type(screen.getByRole('searchbox', { name: '搜索流水' }), '咖啡');
    await waitFor(() =>
      expect(txSpy).toHaveBeenLastCalledWith(expect.objectContaining({ q: '咖啡' }))
    );

    await user.click(screen.getByRole('button', { name: '筛选流水' }));
    const sheet2 = await screen.findByRole('dialog', { name: '筛选流水' });
    await user.click(within(sheet2).getByRole('button', { name: '重置' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: '筛选流水' })).toBeNull());
    expect(screen.getByRole('region', { name: '当前筛选条件' })).toHaveTextContent('搜索「咖啡」');
    expect(txSpy).toHaveBeenLastCalledWith({ q: '咖啡' });
  });
});

describe('StatsPage', () => {
  beforeEach(async () => {
    vi.restoreAllMocks();
    window.localStorage.clear();
    await tokenStorage.setToken('test-token');
    vi.spyOn(api, 'checkAuth').mockResolvedValue(true);
    vi.spyOn(api, 'getCategories').mockResolvedValue(CATEGORIES);
    vi.spyOn(api, 'getPaymentMethods').mockResolvedValue(CHANNELS);
    vi.spyOn(api, 'getTransactions').mockResolvedValue(SAMPLE_TXS);
    vi.spyOn(api, 'getStatsSummary').mockResolvedValue(SUMMARY_STATS);
    vi.spyOn(api, 'getStatsRange').mockResolvedValue(SAMPLE_RANGE_STATS);
    vi.spyOn(api, 'getSubscriptionGroups').mockResolvedValue([]);
    vi.spyOn(api, 'getSubscriptions').mockResolvedValue([]);
  });

  it('supports preset last30, custom date validation, perspective switch with zero-denominator MoM fallback, and donut drill-down to stream', async () => {
    const user = userEvent.setup();
    const rangeSpy = vi.spyOn(api, 'getStatsRange').mockResolvedValue(SAMPLE_RANGE_STATS);
    const txSpy = vi.spyOn(api, 'getTransactions').mockResolvedValue(SAMPLE_TXS);

    renderWithShell('stats');
    await user.click(await screen.findByRole('button', { name: 'go-stats' }));
    await waitFor(() => expect(screen.getByText('区间净结余')).toBeInTheDocument());

    // Expense MoM: (1500 - 1000) / 1000 = +50.0%
    expect(screen.getByText('较上期 +50.0%')).toBeInTheDocument();

    // Switch to Income perspective -> previous_income is 0 -> falls back to 较上期 —
    await user.click(screen.getByRole('tab', { name: '收入' }));
    expect(screen.getByText('较上期 —')).toBeInTheDocument();

    // Switch back to Expense
    await user.click(screen.getByRole('tab', { name: '支出' }));

    // Open range filter -> test custom date validation (start > end)
    await user.click(screen.getByRole('button', { name: '筛选统计区间与维度' }));
    const filterSheet = await screen.findByRole('dialog', { name: '统计口径筛选' });
    await user.click(within(filterSheet).getByRole('button', { name: '自定义' }));
    fireEvent.change(within(filterSheet).getByLabelText('开始日期'), {
      target: { value: '2026-12-20' },
    });
    fireEvent.change(within(filterSheet).getByLabelText('结束日期'), {
      target: { value: '2026-12-01' },
    });
    await user.click(within(filterSheet).getByRole('button', { name: '应用筛选' }));
    expect(within(filterSheet).getByRole('alert')).toHaveTextContent('开始日期不能晚于结束日期');

    // Choose 近 30 天 and apply
    await user.click(within(filterSheet).getByRole('button', { name: '近 30 天' }));
    await user.click(within(filterSheet).getByRole('button', { name: '应用筛选' }));
    await waitFor(() => expect(rangeSpy.mock.calls.length).toBeGreaterThanOrEqual(2));
    expect(screen.getByRole('button', { name: '筛选统计区间与维度' })).toHaveTextContent('近 30 天');

    // Donut drill-down into 餐饮 -> displays tag breakdown & navigates to StreamPage with filter
    await user.click(screen.getByRole('button', { name: /餐饮/ }));
    expect(screen.getByText('早餐')).toBeInTheDocument();
    expect(screen.getByText('咖啡')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /查看该分类流水|查看流水/ }));
    await waitFor(() => expect(screen.getByTestId('current-tab')).toHaveTextContent('stream'));
    await waitFor(() =>
      expect(txSpy).toHaveBeenLastCalledWith(
        expect.objectContaining({ type: 'expense', categoryId: 1 })
      )
    );
  });

  it('disables reset on default month, clears draft without closing, and resets active filter with close', async () => {
    const user = userEvent.setup();
    const rangeSpy = vi.spyOn(api, 'getStatsRange').mockResolvedValue(SAMPLE_RANGE_STATS);

    renderWithShell('stats');
    await user.click(await screen.findByRole('button', { name: 'go-stats' }));
    await waitFor(() => expect(screen.getByText('区间净结余')).toBeInTheDocument());

    await user.click(screen.getByRole('button', { name: '筛选统计区间与维度' }));
    const sheet = await screen.findByRole('dialog', { name: '统计口径筛选' });
    const resetBtn = within(sheet).getByRole('button', { name: '重置' });
    expect(resetBtn).toBeDisabled();

    const callsBeforeDraft = rangeSpy.mock.calls.length;
    await user.click(within(sheet).getByRole('button', { name: '本周' }));
    expect(resetBtn).not.toBeDisabled();

    // Draft-only reset keeps sheet open & fires no redundant stats query
    await user.click(resetBtn);
    expect(within(sheet).getByRole('button', { name: '本月' })).toHaveAttribute('aria-pressed', 'true');
    expect(resetBtn).toBeDisabled();
    expect(screen.getByRole('dialog', { name: '统计口径筛选' })).toBeInTheDocument();
    expect(rangeSpy.mock.calls.length).toBe(callsBeforeDraft);

    // Apply week, then reset active filter -> closes sheet & restores month
    await user.click(within(sheet).getByRole('button', { name: '本周' }));
    await user.click(within(sheet).getByRole('button', { name: '应用筛选' }));
    await waitFor(() =>
      expect(screen.getByRole('button', { name: '筛选统计区间与维度' })).toHaveTextContent('本周')
    );

    await user.click(screen.getByRole('button', { name: '筛选统计区间与维度' }));
    const sheet2 = await screen.findByRole('dialog', { name: '统计口径筛选' });
    await user.click(within(sheet2).getByRole('button', { name: '重置' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: '统计口径筛选' })).toBeNull());
    expect(screen.getByRole('button', { name: '筛选统计区间与维度' })).toHaveTextContent('本月');
  });
});

describe('SubscriptionsPage', () => {
  const GROUPS: SubscriptionGroup[] = [
    { id: 1, name: '云服务', sort_order: 1, created_at: NOW },
  ];

  const initialSubs = (): Subscription[] => [
    {
      id: 11,
      group_id: 1,
      name: 'iCloud+',
      amount_cents: 6800,
      amount: 68,
      billing_day: new Date().getDate(),
      status: 'active',
      created_at: NOW,
    },
    {
      id: 12,
      group_id: null,
      name: 'Spotify',
      amount_cents: 3200,
      amount: 32,
      billing_day: 28,
      status: 'active',
      created_at: NOW,
    },
  ];

  beforeEach(async () => {
    vi.restoreAllMocks();
    window.localStorage.clear();
    await tokenStorage.setToken('test-token');
    vi.spyOn(api, 'checkAuth').mockResolvedValue(true);
    vi.spyOn(api, 'getCategories').mockResolvedValue(CATEGORIES);
    vi.spyOn(api, 'getPaymentMethods').mockResolvedValue(CHANNELS);
    vi.spyOn(api, 'getTransactions').mockResolvedValue([]);
    vi.spyOn(api, 'getStatsSummary').mockResolvedValue(SUMMARY_STATS);
    vi.spyOn(api, 'getStatsRange').mockResolvedValue(SAMPLE_RANGE_STATS);
  });

  it('pauses/resumes subscriptions updating forecast totals, migrates items to ungrouped on group delete, validates fields and resets filter on create', async () => {
    const user = userEvent.setup();
    let groups = [...GROUPS];
    let subs = initialSubs();

    vi.spyOn(api, 'getSubscriptionGroups').mockImplementation(async () => [...groups]);
    vi.spyOn(api, 'getSubscriptions').mockImplementation(async () => [...subs]);
    vi.spyOn(api, 'updateSubscription').mockImplementation(async (id, input) => {
      subs = subs.map((s) =>
        s.id === id
          ? { ...s, ...input, amount_cents: Math.round(input.amount * 100) }
          : s
      );
      return subs.find((s) => s.id === id)!;
    });
    vi.spyOn(api, 'deleteSubscriptionGroup').mockImplementation(async (id) => {
      groups = groups.filter((g) => g.id !== id);
      subs = subs.map((s) => (s.group_id === id ? { ...s, group_id: null } : s));
      return { success: true };
    });
    vi.spyOn(api, 'createSubscription').mockImplementation(async (input) => {
      const created: Subscription = {
        id: 99,
        group_id: input.group_id,
        name: input.name,
        amount_cents: Math.round(input.amount * 100),
        amount: input.amount,
        billing_day: input.billing_day,
        status: input.status,
        created_at: NOW,
      };
      subs = [...subs, created];
      return created;
    });

    renderWithShell('subscriptions');
    await user.click(await screen.findByRole('button', { name: 'go-subscriptions' }));
    await waitFor(() => expect(screen.getByText('iCloud+')).toBeInTheDocument());

    // Initial active total: 68 + 32 = ¥100.00, annual ¥1,200.00
    expect(screen.getByText('¥100.00')).toBeInTheDocument();
    expect(screen.getByText('¥1,200.00')).toBeInTheDocument();

    // Pause iCloud+ -> monthly drops from ¥100.00 to ¥32.00, annual drops to ¥384.00
    await user.click(screen.getAllByRole('button', { name: '暂停' })[0]);
    await waitFor(() => expect(screen.getByText('¥384.00')).toBeInTheDocument());
    expect(screen.queryByText('¥100.00')).toBeNull();

    // Delete group 云服务 -> confirmation mentions migration to 未分组, afterwards iCloud+ lives under 未分组
    await user.click(screen.getByRole('button', { name: '分组操作：云服务' }));
    await user.click(await screen.findByRole('menuitem', { name: '删除分组' }));
    const confirm = await screen.findByRole('alertdialog');
    expect(within(confirm).getByText(/移入「未分组」/)).toBeInTheDocument();
    await user.click(within(confirm).getByRole('button', { name: '删除' }));

    await waitFor(() => expect(screen.queryByRole('heading', { name: '云服务' })).toBeNull());
    expect(screen.getByRole('heading', { name: '未分组' })).toBeInTheDocument();
    expect(screen.getByText('iCloud+')).toBeInTheDocument();

    // Switch filter to 已暂停, then create an active subscription -> validates bad inputs, then switches filter back to 全部
    await user.click(screen.getByRole('tab', { name: '已暂停' }));
    await user.click(screen.getByRole('button', { name: '添加订阅' }));
    const formDialog = await screen.findByRole('dialog', { name: '添加订阅' });

    await user.click(within(formDialog).getByRole('button', { name: '添加' }));
    expect(within(formDialog).getByText('请输入订阅名称')).toBeInTheDocument();
    expect(within(formDialog).getByText(/金额需在 0.01/)).toBeInTheDocument();

    await user.type(within(formDialog).getByLabelText('订阅名称'), 'Claude Pro');
    await user.type(within(formDialog).getByLabelText('月费用 (¥)'), '145');
    await user.clear(within(formDialog).getByLabelText('每月扣款日'));
    await user.type(within(formDialog).getByLabelText('每月扣款日'), '15');
    await user.click(within(formDialog).getByRole('button', { name: '添加' }));

    await waitFor(() => expect(screen.getByText('Claude Pro')).toBeInTheDocument());
    expect(screen.getByRole('tab', { name: '全部' })).toHaveAttribute('aria-selected', 'true');
  });
});

describe('AssetsPage', () => {
  const ASSET_STATS: StatsSummary = {
    ...SUMMARY_STATS,
    asset_summary: {
      total_assets: 9500,
      total_liabilities: 8500,
      net_assets: 1000,
      asset_channels: [
        {
          id: 101,
          name: '招行储蓄卡',
          type: 'asset',
          remaining_balance: 10000,
          initial_balance: 10000,
          percentage: 100,
        },
        {
          id: 103,
          name: '零钱透支卡',
          type: 'asset',
          remaining_balance: -500,
          initial_balance: 0,
          percentage: 0,
        },
      ],
      liability_channels: [
        {
          id: 102,
          name: '招行信用卡',
          type: 'liability',
          current_debt: 8500,
          initial_debt: 0,
          credit_limit: 10000,
          remaining_credit: 1500,
          usage_rate: 85,
        },
      ],
    },
  };

  beforeEach(async () => {
    vi.restoreAllMocks();
    window.localStorage.clear();
    await tokenStorage.setToken('test-token');
    vi.spyOn(api, 'checkAuth').mockResolvedValue(true);
    vi.spyOn(api, 'getCategories').mockResolvedValue(CATEGORIES);
    vi.spyOn(api, 'getPaymentMethods').mockResolvedValue(CHANNELS);
    vi.spyOn(api, 'getTransactions').mockResolvedValue([]);
    vi.spyOn(api, 'getStatsSummary').mockResolvedValue(ASSET_STATS);
    vi.spyOn(api, 'getStatsRange').mockResolvedValue(SAMPLE_RANGE_STATS);
    vi.spyOn(api, 'getSubscriptionGroups').mockResolvedValue([]);
    vi.spyOn(api, 'getSubscriptions').mockResolvedValue([]);
  });

  it('persists privacy masking across remount, warns on >=80% credit usage, and keeps negative channels from breaking distribution bar', async () => {
    const user = userEvent.setup();
    const { unmount } = renderWithShell('assets');
    await user.click(await screen.findByRole('button', { name: 'go-assets' }));
    await waitFor(() => expect(screen.getByText('¥1,000.00')).toBeInTheDocument());

    // High usage badge rendered for 85% credit card
    expect(screen.getByText('高使用率')).toBeInTheDocument();
    expect(screen.getByText('透支')).toBeInTheDocument();

    // Positive stacked bar only has positive channel (招行储蓄卡 100.0%), clicking negative channel doesn't dim it
    const bar = screen.getByLabelText('正余额资产分布');
    const barSegment = within(bar).getByRole('button', { name: /招行储蓄卡 占比 100.0%/ });
    await user.click(screen.getByText('零钱透支卡'));
    expect(barSegment).toHaveStyle({ opacity: '1' });

    // Toggle privacy mask -> hides amounts & persists to storage
    const maskBtn = screen.getByRole('button', { name: '隐藏金额' });
    await user.click(maskBtn);
    expect(screen.queryByText('¥1,000.00')).toBeNull();
    expect(screen.getAllByText('••••').length).toBeGreaterThanOrEqual(3);
    expect(window.localStorage.getItem('ledger_assets_hidden')).toBe('1');

    // Remount preserves hidden state
    unmount();
    renderWithShell('assets');
    await user.click(await screen.findByRole('button', { name: 'go-assets' }));
    await waitFor(() => expect(screen.getAllByText('••••').length).toBeGreaterThanOrEqual(3));
    expect(screen.getByRole('button', { name: '显示金额' })).toHaveAttribute('aria-pressed', 'true');
  });
});

describe('SettingsPage', () => {
  beforeEach(async () => {
    vi.restoreAllMocks();
    window.localStorage.clear();
    await tokenStorage.setToken('test-token');
    vi.spyOn(api, 'checkAuth').mockResolvedValue(true);
    vi.spyOn(api, 'getCategories').mockResolvedValue(CATEGORIES);
    vi.spyOn(api, 'getPaymentMethods').mockResolvedValue(CHANNELS);
    vi.spyOn(api, 'getTransactions').mockResolvedValue([]);
    vi.spyOn(api, 'getStatsSummary').mockResolvedValue(SUMMARY_STATS);
    vi.spyOn(api, 'getStatsRange').mockResolvedValue(SAMPLE_RANGE_STATS);
    vi.spyOn(api, 'getSubscriptionGroups').mockResolvedValue([]);
    vi.spyOn(api, 'getSubscriptions').mockResolvedValue([]);
  });

  it('toggles exclude_from_stats, protects system categories, closes confirm then tag drawer on two Escape presses, shows 409 conflict toast, and hides server card on Web', async () => {
    const user = userEvent.setup();
    const updateCatSpy = vi
      .spyOn(api, 'updateCategory')
      .mockResolvedValue({ ...CATEGORIES[0], exclude_from_stats: true });
    const statsSpy = vi.spyOn(api, 'getStatsSummary').mockResolvedValue(SUMMARY_STATS);
    vi.spyOn(api, 'deleteTag').mockRejectedValue(
      new ApiError({ message: '该标签已被历史账单引用，无法删除', status: 409 })
    );

    renderWithShell('settings');
    await user.click(await screen.findByRole('button', { name: 'go-settings' }));
    await waitFor(() => expect(screen.getByText('餐饮')).toBeInTheDocument());

    // Web mode must NOT render server connection card
    expect(screen.queryByText('连接与服务器')).toBeNull();

    // System category is read-only without edit/delete controls
    const sysSection = screen.getByRole('region', { name: '系统内置分类' });
    expect(within(sysSection).getByText('账户转账')).toBeInTheDocument();
    expect(within(sysSection).getByText('系统内置')).toBeInTheDocument();
    expect(within(sysSection).queryByRole('button')).toBeNull();

    // Toggle exclude_from_stats on 餐饮 -> updates category and triggers stats recalc
    const statsCallsBefore = statsSpy.mock.calls.length;
    await user.click(screen.getByRole('button', { name: '分类操作：餐饮' }));
    await user.click(await screen.findByRole('menuitem', { name: '不计入统计' }));
    await waitFor(() =>
      expect(updateCatSpy).toHaveBeenCalledWith(1, '餐饮', 1, 'expense', true)
    );
    await waitFor(() => expect(statsSpy.mock.calls.length).toBeGreaterThan(statsCallsBefore));

    // Open tag drawer for 餐饮, open delete confirm for 早餐, press Escape twice -> confirm closes first, drawer closes second
    await user.click(screen.getByText('餐饮'));
    const drawer = await screen.findByRole('dialog', { name: '餐饮 · 细分标签' });
    await user.click(within(drawer).getByRole('button', { name: '删除标签：早餐' }));
    expect(await screen.findByRole('alertdialog')).toBeInTheDocument();

    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(screen.getByRole('dialog', { name: '餐饮 · 细分标签' })).toBeInTheDocument();

    await user.keyboard('{Escape}');
    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: '餐饮 · 细分标签' })).toBeNull()
    );

    // Reopen drawer and confirm delete -> 409 conflict displays clear Chinese error Toast
    await user.click(screen.getByText('餐饮'));
    const drawer2 = await screen.findByRole('dialog', { name: '餐饮 · 细分标签' });
    await user.click(within(drawer2).getByRole('button', { name: '删除标签：早餐' }));
    const confirm2 = await screen.findByRole('alertdialog');
    await user.click(within(confirm2).getByRole('button', { name: '删除' }));
    expect(await screen.findByText('该标签已被历史账单引用，无法删除')).toBeInTheDocument();
  });
});
