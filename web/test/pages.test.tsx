import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { defaultRate, transactionWindow } from './fixtures';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { OverlayStackProvider } from '../src/components/OverlayStack';
import { PreferencesProvider } from '../src/state/PreferencesContext';
import { SessionProvider } from '../src/state/SessionContext';
import { LedgerProvider } from '../src/state/LedgerContext';
import { AppShell } from '../src/components/AppShell';
import type { NavTab } from '../src/components/AppShell';
import { StreamPage } from '../src/pages/StreamPage';
import { StatsPage } from '../src/pages/StatsPage';
import { SubscriptionsPage } from '../src/pages/SubscriptionsPage';
import { AssetsPage } from '../src/pages/AssetsPage';
import { SettingsPage } from '../src/pages/SettingsPage';
import { api } from '../src/lib/api';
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

const NOW = '2026-12-23T09:00:00.000Z';

const CATEGORIES: Category[] = [
  {
    id: 1,
    name: '餐饮',
    sort_order: 1,
    type: 'expense',
    exclude_from_stats: false,
    created_at: NOW,
    tags: [
      { id: 10, category_id: 1, name: '午餐', sort_order: 1, created_at: NOW },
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
    id: 99,
    name: '债务偿还',
    sort_order: 999,
    type: 'system',
    exclude_from_stats: true,
    created_at: NOW,
    tags: [{ id: 990, category_id: 99, name: '负债还款', sort_order: 1, created_at: NOW }],
  },
];

const CHANNELS: PaymentMethod[] = [
  { id: 1, name: '招行储蓄卡', sort_order: 1, type: 'asset', initial_balance: 5000, credit_limit: 0, created_at: NOW },
  { id: 2, name: '微信钱包', sort_order: 2, type: 'asset', initial_balance: 1200, credit_limit: 0, created_at: NOW },
  { id: 3, name: '招行信用卡', sort_order: 3, type: 'liability', initial_balance: 0, credit_limit: 10000, created_at: NOW },
];

const TRANSACTIONS: Transaction[] = [
  {
    id: 1,
    type: 'expense',
    amount_cents: -10000,
    amount: -100,
    description: '星巴克礼盒',
    payment_method_id: 2,
    payment_method_name: '微信钱包',
    category_id: 1,
    category_name: '餐饮',
    tag_id: 11,
    tag_name: '咖啡',
    transacted_at: NOW,
    created_at: NOW,
    refunded_at: NOW,
    refund_amount_cents: 3000,
    refund_amount: 30,
  },
  {
    id: 2,
    type: 'expense',
    amount_cents: -5000,
    amount: -50,
    description: '差旅报销垫付',
    payment_method_id: 1,
    payment_method_name: '招行储蓄卡',
    category_id: 2,
    category_name: '报销垫付',
    tag_id: 20,
    tag_name: '差旅',
    transacted_at: NOW,
    created_at: NOW,
  },
];

const STATS_SUMMARY: StatsSummary = {
  week_expense: 70,
  week_income: 8000,
  month_expense: 70,
  month_income: 8000,
  last_month_expense: 140,
  last_month_income: 0,
  month_balance: 7930,
  savings_rate: 99.1,
  category_distribution: [
    {
      id: 1,
      name: '餐饮',
      amount: 70,
      percentage: 100,
      tags: [{ id: 11, name: '咖啡', amount: 70, percentage: 100 }],
    },
  ],
  income_category_distribution: [
    {
      id: 3,
      name: '工资',
      amount: 8000,
      percentage: 100,
      tags: [{ id: 30, name: '月薪', amount: 8000, percentage: 100 }],
    },
  ],
  payment_distribution: [{ id: 2, name: '微信钱包', amount: 70, percentage: 100 }],
  income_payment_distribution: [{ id: 1, name: '招行储蓄卡', amount: 8000, percentage: 100 }],
  monthly_trends: [
    { month: '2026-11', expense: 140, income: 0 },
    { month: '2026-12', expense: 70, income: 8000 },
  ],
  asset_summary: {
    total_assets: 6200,
    total_liabilities: 8500,
    net_assets: -2300,
    asset_channels: [
      { id: 1, name: '招行储蓄卡', type: 'asset', remaining_balance: 5000, initial_balance: 5000, percentage: 80.6 },
      { id: 2, name: '微信钱包', type: 'asset', remaining_balance: 1200, initial_balance: 1200, percentage: 19.4 },
    ],
    liability_channels: [
      {
        id: 3,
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

const RANGE_STATS: RangeStats = {
  days: 23,
  expense: 70,
  income: 8000,
  balance: 7930,
  previous_expense: 140,
  previous_income: 0,
  expense_count: 1,
  income_count: 1,
  category_distribution: STATS_SUMMARY.category_distribution,
  income_category_distribution: STATS_SUMMARY.income_category_distribution,
  payment_distribution: STATS_SUMMARY.payment_distribution,
  income_payment_distribution: STATS_SUMMARY.income_payment_distribution,
  monthly_trends: STATS_SUMMARY.monthly_trends,
};

const SUB_GROUPS: SubscriptionGroup[] = [
  { id: 1, name: '云服务', sort_order: 1, created_at: NOW },
];

const SUBS: Subscription[] = [
  {
    id: 1,
    group_id: 1,
    name: 'iCloud+ 年付',
    amount_cents: 12000,
    amount: 120,
    billing_day: 25,
    billing_cycle: 'yearly',
    billing_month: 12,
    status: 'active',
    currency: 'CNY',
    sort_order: 1,
    category_id: 1,
    tag_id: 10,
    payment_method_id: 2,
    created_at: NOW,
  },
];

function mockBaseApi() {
  vi.spyOn(api, 'checkAuth').mockResolvedValue(true);
  vi.spyOn(api, 'getCategories').mockResolvedValue(CATEGORIES);
  vi.spyOn(api, 'getPaymentMethods').mockResolvedValue(CHANNELS);
  vi.spyOn(api, 'getExchangeRate').mockResolvedValue(defaultRate);
  vi.spyOn(api, 'getTransactionsWindow').mockResolvedValue(transactionWindow(TRANSACTIONS));
  vi.spyOn(api, 'getTransactions').mockResolvedValue(TRANSACTIONS);
  vi.spyOn(api, 'getStatsSummary').mockResolvedValue(STATS_SUMMARY);
  vi.spyOn(api, 'getStatsRange').mockResolvedValue(RANGE_STATS);
  vi.spyOn(api, 'getSubscriptionGroups').mockResolvedValue(SUB_GROUPS);
  vi.spyOn(api, 'getSubscriptions').mockResolvedValue(SUBS);
  vi.spyOn(api, 'getTemplates').mockResolvedValue([]);
  vi.spyOn(api, 'getBudgets').mockResolvedValue([
    {
      id: 1,
      category_id: null,
      category_name: '月度总预算',
      amount_cents: 10000,
      amount: 100,
      spent_cents: 8500,
      spent: 85,
      remaining_cents: 1500,
      remaining: 15,
      usage_rate: 85,
      status: 'warning',
    },
  ]);
  vi.spyOn(api, 'getNetWorthTrend').mockResolvedValue([
    { month: '2026-11', total_assets: 5000, total_liabilities: 8500, net_assets: -3500 },
    { month: '2026-12', total_assets: 6200, total_liabilities: 8500, net_assets: -2300 },
  ]);
}

function renderTab(initial: NavTab, overrideMocks?: () => void) {
  mockBaseApi();
  overrideMocks?.();
  return render(
    <OverlayStackProvider>
      <PreferencesProvider>
        <SessionProvider>
          <LedgerProvider>
            <AppShell
              renderPage={(tab) => {
                const effective = tab === 'stream' ? initial : tab;
                switch (effective) {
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
              }}
            />
          </LedgerProvider>
        </SessionProvider>
      </PreferencesProvider>
    </OverlayStackProvider>
  );
}

describe('Five Workspaces (.ui-design warm)', () => {
  beforeEach(async () => {
    localStorage.clear();
    await tokenStorage.setToken('tok-pages');
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('StreamPage shows partial refund net amount, supports partial refund dialog and batch delete', async () => {
    const user = userEvent.setup();
    const refundSpy = vi.spyOn(api, 'refundTransaction').mockResolvedValue({
      ...TRANSACTIONS[0],
      refund_amount_cents: 4500,
      refund_amount: 45,
    });
    const batchDelSpy = vi.spyOn(api, 'batchDeleteTransactions').mockResolvedValue({ deleted: 1 });

    renderTab('stream');
    expect(await screen.findByText('星巴克礼盒')).toBeInTheDocument();
    expect(screen.getByText('已退 ¥30.00')).toBeInTheDocument();
    expect(screen.getByText('不计统计')).toBeInTheDocument();

    // Open refund dialog from overflow menu
    await user.click(screen.getByRole('button', { name: '更多操作：星巴克礼盒' }));
    await user.click(screen.getByRole('menuitem', { name: '调整退款金额' }));
    const refundDialog = await screen.findByRole('dialog', { name: '账单退款' });
    const input = within(refundDialog).getByLabelText('退款金额（元）');
    await user.clear(input);
    await user.type(input, '45');
    await user.click(within(refundDialog).getByRole('button', { name: '确认退款' }));
    await waitFor(() => expect(refundSpy).toHaveBeenCalledWith(1, 45));

    // Batch selection and delete
    await user.click(screen.getByRole('button', { name: '批量管理' }));
    await user.click(screen.getByLabelText('选择 差旅报销垫付'));
    await user.click(screen.getByRole('button', { name: '批量删除' }));
    const confirm = await screen.findByRole('alertdialog');
    await user.click(within(confirm).getByRole('button', { name: '全部删除' }));
    await waitFor(() => expect(batchDelSpy).toHaveBeenCalledWith([2]));
  });

  it('StatsPage switches expense/income perspective and handles zero-denominator MoM', async () => {
    const user = userEvent.setup();
    renderTab('stats');
    expect(await screen.findByRole('heading', { name: '收支统计' })).toBeInTheDocument();
    expect(await screen.findByText('本月结余')).toBeInTheDocument();
    expect(await screen.findByText('月度总预算')).toBeInTheDocument();
    expect(screen.getByText('临近上限')).toBeInTheDocument();

    await user.click(screen.getByRole('tab', { name: '收入' }));
    expect(await screen.findByText('本期收入')).toBeInTheDocument();
    expect(screen.getByText('上期无记录')).toBeInTheDocument();
  });

  it('SubscriptionsPage shows multi-cycle badge, live counts (incl. 0), and records subscription to stream', async () => {
    const user = userEvent.setup();
    const recordSpy = vi.spyOn(api, 'recordSubscription').mockResolvedValue({
      transaction: TRANSACTIONS[0],
      subscription: { ...SUBS[0], last_recorded_at: NOW },
    });

    renderTab('subscriptions');
    expect(await screen.findByText('iCloud+ 年付')).toBeInTheDocument();
    expect(screen.getByText('每年')).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /全部/ })).toHaveTextContent('1');
    expect(screen.getByRole('tab', { name: /使用中/ })).toHaveTextContent('1');
    expect(screen.getByRole('tab', { name: /已暂停/ })).toHaveTextContent('0');

    await user.click(screen.getByRole('button', { name: '入账：iCloud+ 年付' }));
    const dialog = await screen.findByRole('dialog', { name: '订阅入账到流水' });
    await user.click(within(dialog).getByRole('button', { name: '确认入账' }));
    await waitFor(() => expect(recordSpy).toHaveBeenCalledTimes(1));
  });

  it('AssetsPage persists privacy mask, renders >=80% credit usage alert, trend, and calibration', async () => {
    const user = userEvent.setup();
    const calSpy = vi.spyOn(api, 'calibratePaymentMethod').mockResolvedValue({
      id: 1,
      type: 'asset',
      previous_value: 5000,
      current_value: 5600,
      delta: 600,
      initial_balance: 5600,
    });
    renderTab('assets');
    expect(await screen.findByText('招行信用卡')).toBeInTheDocument();
    expect(screen.getByText('高使用率')).toBeInTheDocument();
    expect(await screen.findByText('近 6 个月净资产趋势')).toBeInTheDocument();

    // Open calibration dialog on asset channel
    await user.click(screen.getByRole('button', { name: '校准余额：招行储蓄卡' }));
    const calDialog = await screen.findByRole('dialog', { name: '招行储蓄卡 · 余额校准' });
    const calInput = within(calDialog).getByLabelText('实际当前余额（元）');
    await user.clear(calInput);
    await user.type(calInput, '5600');
    await user.click(within(calDialog).getByRole('button', { name: '确认校准' }));
    await waitFor(() => expect(calSpy).toHaveBeenCalledWith(1, 5600));

    await user.click(screen.getByRole('button', { name: '隐藏金额' }));
    expect(localStorage.getItem('ledger_assets_hidden')).toBe('1');
    expect(screen.getAllByText('••••').length).toBeGreaterThan(0);
  });

  it('SettingsPage shows system category protection, templates section with transfer arrow, version, and exchange rate panel', async () => {
    const user = userEvent.setup();
    renderTab('settings', () => {
      vi.spyOn(api, 'getTemplates').mockResolvedValue([
        {
          id: 2,
          name: '周转备用金',
          type: 'transfer',
          amount_cents: 100000,
          amount: 1000,
          description: '备用金互转',
          payment_method_id: 1,
          payment_method_name: '招行储蓄卡',
          source_payment_method_id: 2,
          source_payment_method_name: '微信钱包',
          sort_order: 1,
          created_at: NOW,
        },
      ]);
    });
    expect(await screen.findByText('系统内置分类')).toBeInTheDocument();
    expect(screen.getByText('债务偿还')).toBeInTheDocument();

    await user.click(screen.getByRole('tab', { name: '常用模板' }));
    expect(await screen.findByText('周转备用金')).toBeInTheDocument();
    expect(screen.getByText('微信钱包 → 招行储蓄卡')).toBeInTheDocument();

    await user.click(screen.getByRole('tab', { name: '汇率与偏好' }));
    expect(screen.getByText('共享美元汇率（USD / CNY）')).toBeInTheDocument();
    expect(screen.getByLabelText('美元兑人民币汇率')).toHaveValue('7.2500');
    expect(screen.getByText(/版本 v[\w.-]+/)).toBeInTheDocument();
  });

  it('StreamPage debounces search input and applies 5D filter drawer', async () => {
    const user = userEvent.setup();
    renderTab('stream');
    const search = await screen.findByLabelText('搜索账单');
    fireEvent.change(search, { target: { value: '星巴克' } });

    await waitFor(() => {
      expect(api.getTransactions).toHaveBeenCalledWith(
        expect.objectContaining({ q: '星巴克', all: true })
      );
    });

    await user.click(screen.getByRole('button', { name: '筛选' }));
    const drawer = await screen.findByRole('dialog', { name: '筛选流水' });
    await user.click(within(drawer).getByRole('button', { name: '支出' }));
    await user.click(within(drawer).getByRole('button', { name: '应用筛选' }));
    expect(screen.queryByRole('dialog', { name: '筛选流水' })).not.toBeInTheDocument();
  });

  it('StatsPage surfaces recoverable budget error instead of false empty state', async () => {
    const user = userEvent.setup();
    renderTab('stats', () => {
      vi.spyOn(api, 'getBudgets')
        .mockRejectedValueOnce(new Error('boom'))
        .mockResolvedValueOnce([
          {
            id: 9,
            category_id: null,
            category_name: '月度总预算',
            amount_cents: 500000,
            amount: 5000,
            spent_cents: 120000,
            spent: 1200,
            remaining_cents: 380000,
            remaining: 3800,
            usage_rate: 24,
            status: 'normal',
          },
        ]);
    });

    expect(await screen.findByText('预算加载失败')).toBeInTheDocument();
    expect(screen.queryByText('暂未设置月度预算')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '重试' }));
    expect(await screen.findByText('月度总预算')).toBeInTheDocument();
  });

  it('AssetsPage surfaces recoverable net worth trend error instead of hiding card', async () => {
    const user = userEvent.setup();
    renderTab('assets', () => {
      vi.spyOn(api, 'getNetWorthTrend')
        .mockRejectedValueOnce(new Error('boom'))
        .mockResolvedValueOnce([
          { month: '2026-11', total_assets: 5000, total_liabilities: 0, net_assets: 5000 },
          { month: '2026-12', total_assets: 6200, total_liabilities: 0, net_assets: 6200 },
        ]);
    });

    expect(await screen.findByText('趋势数据加载失败')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '重试' }));
    expect(await screen.findByText(/近 6 月/)).toBeInTheDocument();
  });
});
