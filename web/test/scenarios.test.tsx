import { beforeEach, describe, expect, it, vi } from 'vitest';
import { defaultRate, transactionWindow } from './fixtures';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Capacitor } from '@capacitor/core';
import App from '../src/App';
import { ApiError, api } from '../src/lib/api';
import type {
  Category,
  PaymentMethod,
  RangeStats,
  StatsSummary,
  Transaction,
} from '../src/lib/api';
import { CACHE_KEYS, resolveServerKey, writeSnapshot } from '../src/lib/cache';
import { tokenStorage } from '../src/native/storage';
import { lifecycle } from '../src/native/lifecycle';

const NOW = '2026-12-05T09:00:00.000Z';

const BASE_CATEGORIES: Category[] = [
  {
    id: 1,
    name: '餐饮',
    sort_order: 1,
    type: 'expense',
    exclude_from_stats: false,
    created_at: NOW,
    tags: [
      { id: 10, category_id: 1, name: '早餐', sort_order: 1, created_at: NOW },
      { id: 11, category_id: 1, name: '午餐', sort_order: 2, created_at: NOW },
    ],
  },
  {
    id: 91,
    name: '债务偿还',
    sort_order: 91,
    type: 'system',
    exclude_from_stats: true,
    created_at: NOW,
    tags: [{ id: 910, category_id: 91, name: '信用卡还款', sort_order: 1, created_at: NOW }],
  },
];

const ASSET_CHANNELS: PaymentMethod[] = [
  { id: 101, name: '招行储蓄卡', sort_order: 1, type: 'asset', initial_balance: 10000, credit_limit: 0, created_at: NOW },
];

const SNAPSHOT_TXS: Transaction[] = [
  {
    id: 501,
    type: 'expense',
    amount_cents: -4200,
    amount: -42,
    description: '离线早餐快照',
    payment_method_id: 101,
    payment_method_name: '招行储蓄卡',
    category_id: 1,
    category_name: '餐饮',
    tag_id: 10,
    tag_name: '早餐',
    transacted_at: '2026-12-05T08:00:00.000Z',
    created_at: NOW,
  },
];

const STATS_SUMMARY: StatsSummary = {
  week_expense: 42,
  week_income: 5000,
  month_expense: 42,
  month_income: 5000,
  last_month_expense: 100,
  last_month_income: 5000,
  month_balance: 4958,
  savings_rate: 99.1,
  category_distribution: [],
  income_category_distribution: [],
  payment_distribution: [],
  income_payment_distribution: [],
  monthly_trends: [],
  asset_summary: {
    total_assets: 10000,
    total_liabilities: 0,
    net_assets: 10000,
    asset_channels: [],
    liability_channels: [],
  },
};

const RANGE_STATS: RangeStats = {
  days: 30,
  expense: 420,
  income: 5000,
  balance: 4580,
  previous_expense: 300,
  previous_income: 5000,
  expense_count: 5,
  income_count: 1,
  category_distribution: [
    {
      id: 1,
      name: '餐饮',
      amount: 420,
      percentage: 100,
      tags: [
        { id: 10, name: '早餐', amount: 120, percentage: 28.6 },
        { id: 11, name: '午餐', amount: 300, percentage: 71.4 },
      ],
    },
  ],
  income_category_distribution: [],
  payment_distribution: [{ id: 101, name: '招行储蓄卡', amount: 420, percentage: 100 }],
  income_payment_distribution: [],
  monthly_trends: [{ month: '2026-12', expense: 420, income: 5000 }],
};

describe('Cross-page integrated user journeys', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    window.localStorage.clear();
  });

  it('Scenario 1: offline cold-start renders snapshot immediately, preserves repayment draft across Settings channel creation, and recovers after offline submit failure', async () => {
    const user = userEvent.setup();
    vi.spyOn(Capacitor, 'isNativePlatform').mockReturnValue(false);
    await tokenStorage.setToken('valid-token');

    const serverKey = resolveServerKey(null);
    await Promise.all([
      writeSnapshot(CACHE_KEYS.config, serverKey, {
        categories: BASE_CATEGORIES,
        paymentMethods: ASSET_CHANNELS,
      }),
      writeSnapshot(CACHE_KEYS.transactions, serverKey, SNAPSHOT_TXS),
      writeSnapshot(CACHE_KEYS.stats, serverKey, STATS_SUMMARY),
    ]);

    const netErr = new ApiError({ message: '网络断开', isNetworkError: true });
    let channels = [...ASSET_CHANNELS];
    let online = false;

    vi.spyOn(api, 'checkAuth').mockImplementation(async () => {
      if (!online) throw netErr;
      return true;
    });
    vi.spyOn(api, 'getCategories').mockImplementation(async () => {
      if (!online) throw netErr;
      return BASE_CATEGORIES;
    });
    vi.spyOn(api, 'getPaymentMethods').mockImplementation(async () => {
      if (!online) throw netErr;
      return channels;
    });
    vi.spyOn(api, 'getTransactionsWindow').mockImplementation(async () => {
      if (!online) throw netErr;
      return transactionWindow(SNAPSHOT_TXS);
    });
    vi.spyOn(api, 'getExchangeRate').mockImplementation(async () => {
      if (!online) throw netErr;
      return defaultRate;
    });
    vi.spyOn(api, 'getStatsSummary').mockImplementation(async () => {
      if (!online) throw netErr;
      return STATS_SUMMARY;
    });
    vi.spyOn(api, 'getStatsRange').mockResolvedValue(RANGE_STATS);
    vi.spyOn(api, 'getSubscriptionGroups').mockResolvedValue([]);
    vi.spyOn(api, 'getSubscriptions').mockResolvedValue([]);
    vi.spyOn(api, 'createPaymentMethod').mockImplementation(
      async (name, sortOrder, type, initialBalance, creditLimit) => {
        const created: PaymentMethod = {
          id: 202,
          name,
          sort_order: sortOrder,
          type: type ?? 'asset',
          initial_balance: initialBalance ?? 0,
          credit_limit: creditLimit ?? 0,
          created_at: NOW,
        };
        channels = [...channels, created];
        return created;
      }
    );

    const createTxSpy = vi
      .spyOn(api, 'createTransaction')
      .mockRejectedValueOnce(netErr)
      .mockResolvedValueOnce({
        id: 601,
        type: 'repayment',
        amount_cents: 88000,
        amount: 880,
        description: '债务偿还',
        payment_method_id: 202,
        payment_method_name: '招行信用卡',
        source_payment_method_id: 101,
        source_payment_method_name: '招行储蓄卡',
        category_id: 91,
        category_name: '债务偿还',
        tag_id: 910,
        tag_name: '信用卡还款',
        transacted_at: NOW,
        created_at: NOW,
      });

    render(<App />);

    // Offline snapshot renders immediately without error screen replacing list
    expect(await screen.findByText('离线早餐快照')).toBeInTheDocument();
    expect(screen.queryByText('流水加载失败')).toBeNull();

    // Open RecordSheet, type 880, switch to Repayment -> blocked, jump to Settings -> Channels
    const recordBtns = screen.getAllByRole('button', { name: '记一笔' });
    await user.click(recordBtns[0]);
    const recordDialog = await screen.findByRole('dialog', { name: '记一笔' });
    await user.type(within(recordDialog).getByLabelText('金额'), '880');
    await user.click(within(recordDialog).getByRole('tab', { name: '还款' }));
    await user.click(within(recordDialog).getByRole('button', { name: '去添加负债账户' }));

    // In Settings -> Channels, go online and create a liability channel
    online = true;
    await waitFor(() => expect(screen.getByText('负债渠道')).toBeInTheDocument());
    const addChannelButtons = screen.getAllByRole('button', { name: '新增' });
    await user.click(addChannelButtons[1]);
    const channelDialog = await screen.findByRole('dialog', { name: '新增渠道' });
    await user.type(within(channelDialog).getByLabelText('渠道名称'), '招行信用卡');
    await user.click(within(channelDialog).getByRole('button', { name: '保存' }));
    await waitFor(() => expect(screen.getByText('招行信用卡')).toBeInTheDocument());

    // Return to RecordSheet via quick bar -> amount 880 & repayment type restored with new liability channel
    await user.click(screen.getByRole('button', { name: '返回继续记账' }));
    const resumedDialog = await screen.findByRole('dialog', { name: '记一笔' });
    expect(within(resumedDialog).getByLabelText('金额')).toHaveValue('880');
    expect(within(resumedDialog).getByRole('tab', { name: '还款' })).toHaveAttribute(
      'aria-selected',
      'true'
    );

    // First submit fails offline -> preserves amount 880; retry succeeds
    await user.click(within(resumedDialog).getByRole('button', { name: '保存' }));
    expect(await within(resumedDialog).findByRole('alert')).toHaveTextContent('网络断开');
    expect(within(resumedDialog).getByLabelText('金额')).toHaveValue('880');

    await user.click(within(resumedDialog).getByRole('button', { name: '保存' }));
    await waitFor(() => expect(createTxSpy).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: '记一笔' })).toBeNull());
  });

  it('Scenario 2: stats last30 donut drill-down navigates to filtered stream, then Settings exclude_from_stats triggers recalculation', async () => {
    const user = userEvent.setup();
    vi.spyOn(Capacitor, 'isNativePlatform').mockReturnValue(false);
    await tokenStorage.setToken('valid-token');

    vi.spyOn(api, 'checkAuth').mockResolvedValue(true);
    vi.spyOn(api, 'getCategories').mockResolvedValue(BASE_CATEGORIES);
    vi.spyOn(api, 'getPaymentMethods').mockResolvedValue(ASSET_CHANNELS);
    const txSpy = vi.spyOn(api, 'getTransactions').mockResolvedValue(SNAPSHOT_TXS);
    vi.spyOn(api, 'getTransactionsWindow').mockResolvedValue(transactionWindow(SNAPSHOT_TXS));
    vi.spyOn(api, 'getExchangeRate').mockResolvedValue(defaultRate);
    const statsSummarySpy = vi.spyOn(api, 'getStatsSummary').mockResolvedValue(STATS_SUMMARY);
    const rangeSpy = vi.spyOn(api, 'getStatsRange').mockResolvedValue(RANGE_STATS);
    vi.spyOn(api, 'getSubscriptionGroups').mockResolvedValue([]);
    vi.spyOn(api, 'getSubscriptions').mockResolvedValue([]);
    const updateCatSpy = vi
      .spyOn(api, 'updateCategory')
      .mockResolvedValue({ ...BASE_CATEGORIES[0], exclude_from_stats: true });

    render(<App />);
    expect(await screen.findByText('离线早餐快照')).toBeInTheDocument();

    // Navigate to Stats
    await user.click(screen.getAllByRole('button', { name: '统计' })[0]);
    await waitFor(() => expect(screen.getByText('区间净结余')).toBeInTheDocument());

    // Apply 近 30 天
    await user.click(screen.getByRole('button', { name: '筛选统计区间与维度' }));
    const filterSheet = await screen.findByRole('dialog', { name: '统计口径筛选' });
    await user.click(within(filterSheet).getByRole('button', { name: '近 30 天' }));
    await user.click(within(filterSheet).getByRole('button', { name: '应用筛选' }));
    await waitFor(() => expect(rangeSpy.mock.calls.length).toBeGreaterThanOrEqual(2));

    // Drill down into 餐饮 -> jump to filtered StreamPage
    await user.click(screen.getByRole('button', { name: /餐饮/ }));
    expect(screen.getByText('午餐')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /查看该分类流水|查看流水/ }));

    await waitFor(() =>
      expect(txSpy).toHaveBeenLastCalledWith(
        expect.objectContaining({ type: 'expense', categoryId: 1, all: true })
      )
    );
    expect(screen.getByRole('region', { name: '当前筛选条件' })).toHaveTextContent('支出 · 餐饮');

    // Navigate to Settings -> mark 餐饮 as exclude_from_stats -> triggers recalc
    await user.click(screen.getAllByRole('button', { name: '设置' })[0]);
    await waitFor(() => expect(screen.getByText('餐饮')).toBeInTheDocument());
    const statsBefore = statsSummarySpy.mock.calls.length;
    await user.click(screen.getByRole('button', { name: '分类操作：餐饮' }));
    await user.click(await screen.findByRole('menuitem', { name: '不计入统计' }));

    await waitFor(() =>
      expect(updateCatSpy).toHaveBeenCalledWith(1, '餐饮', 1, 'expense', true)
    );
    await waitFor(() => expect(statsSummarySpy.mock.calls.length).toBeGreaterThan(statsBefore));
  });

  it('keeps a record draft and expanded transaction window across viewport interruption and editing', async () => {
    const user = userEvent.setup();
    vi.spyOn(Capacitor, 'isNativePlatform').mockReturnValue(false);
    await tokenStorage.setToken('valid-token');
    vi.spyOn(api, 'checkAuth').mockResolvedValue(true);
    vi.spyOn(api, 'getCategories').mockResolvedValue(BASE_CATEGORIES);
    vi.spyOn(api, 'getPaymentMethods').mockResolvedValue(ASSET_CHANNELS);
    vi.spyOn(api, 'getStatsSummary').mockResolvedValue(STATS_SUMMARY);
    vi.spyOn(api, 'getStatsRange').mockResolvedValue(RANGE_STATS);
    vi.spyOn(api, 'getSubscriptionGroups').mockResolvedValue([]);
    vi.spyOn(api, 'getSubscriptions').mockResolvedValue([]);
    vi.spyOn(api, 'getExchangeRate').mockResolvedValue(defaultRate);
    let old = { ...SNAPSHOT_TXS[0], id: 101, description: '早期早餐', transacted_at: '2026-11-01T04:00:00Z' };
    const windows = vi.spyOn(api, 'getTransactionsWindow').mockImplementation(async ({ days } = {}) =>
      days === 60 ? transactionWindow([...SNAPSHOT_TXS, old], 60) : transactionWindow(SNAPSHOT_TXS, 30, 60, old.transacted_at));
    const save = vi.spyOn(api, 'updateTransaction').mockImplementation(async (_id, input) => {
      old = { ...old, description: input.description ?? old.description };
      return old;
    });
    const original = Object.getOwnPropertyDescriptor(window, 'visualViewport');
    const viewport = Object.assign(new EventTarget(), { height: window.innerHeight, offsetTop: 0 });
    Object.defineProperty(window, 'visualViewport', { configurable: true, value: viewport });
    const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
    const mounted = render(<App />);
    try {
      const recentRow = await screen.findByText('离线早餐快照');
      await user.click(screen.getByRole('button', { name: '展示更多' }));
      await screen.findByText('早期早餐');
      expect(windows).toHaveBeenLastCalledWith({ days: 60 });
      await user.click(screen.getByTestId('mobile-record-fab'));
      const draft = await screen.findByRole('dialog', { name: '记一笔' });
      await user.type(within(draft).getByLabelText('金额'), '18.50');
      await user.type(within(draft).getByLabelText('用途说明'), '前台草稿');
      act(() => {
        viewport.height = window.innerHeight - 340;
        viewport.dispatchEvent(new Event('resize'));
      });
      expect(document.documentElement.style.getPropertyValue('--kb-inset')).toBe('340px');
      act(() => {
        hidden.mockReturnValue(true);
        document.dispatchEvent(new Event('visibilitychange'));
        viewport.height = window.innerHeight;
        hidden.mockReturnValue(false);
        document.dispatchEvent(new Event('visibilitychange'));
      });
      expect(document.documentElement.style.getPropertyValue('--kb-inset')).toBe('0px');
      expect(document.documentElement.dataset.keyboardOpen).toBe('false');
      expect(within(draft).getByLabelText('金额')).toHaveValue('18.50');
      expect(within(draft).getByLabelText('用途说明')).toHaveValue('前台草稿');
      await user.click(within(draft).getByRole('button', { name: '关闭' }));
      expect(screen.getByTestId('mobile-record-fab')).toBeEnabled();
      await user.click(screen.getByText('早期早餐'));
      const editor = await screen.findByRole('dialog', { name: '编辑账单' });
      const note = within(editor).getByLabelText('用途说明');
      await user.clear(note);
      await user.type(note, '已更新的早期早餐');
      await user.click(within(editor).getByRole('button', { name: '保存修改' }));
      expect(await screen.findByText('已更新的早期早餐')).toBeInTheDocument();
      expect(screen.getByText('离线早餐快照')).toBe(recentRow);
      expect(save).toHaveBeenCalledWith(101, expect.objectContaining({ description: '已更新的早期早餐' }));
      expect(windows).toHaveBeenLastCalledWith({ days: 60 });
    } finally {
      mounted.unmount();
      hidden.mockRestore();
      if (original) Object.defineProperty(window, 'visualViewport', original);
      else Reflect.deleteProperty(window, 'visualViewport');
    }
  });

  it('Scenario 3: Web hides server URL while Native enforces LAN HTTP policy, and 4-level Android back arbitration unwinds confirm -> drawer -> stream -> exit', async () => {
    const user = userEvent.setup();

    // Part A: Web mode hides server URL input
    vi.spyOn(Capacitor, 'isNativePlatform').mockReturnValue(false);
    const { unmount } = render(<App />);
    expect(await screen.findByLabelText('管理员密码')).toBeInTheDocument();
    expect(screen.queryByLabelText('服务器地址')).toBeNull();
    unmount();

    // Part B: Native mode enforces public HTTP block, allows LAN HTTP, then runs 4-level back stack in dark theme
    vi.restoreAllMocks();
    window.localStorage.clear();
    vi.spyOn(Capacitor, 'isNativePlatform').mockReturnValue(true);

    let backHandler: (() => void) | null = null;
    vi.spyOn(lifecycle, 'onBackButton').mockImplementation((cb) => {
      backHandler = cb;
      return () => {
        backHandler = null;
      };
    });
    const exitSpy = vi.spyOn(lifecycle, 'exitApp').mockImplementation(() => {});

    vi.spyOn(api, 'login').mockResolvedValue({ token: 'native-token', expires_at: Date.now() + 86400000 });
    vi.spyOn(api, 'checkAuth').mockResolvedValue(true);
    vi.spyOn(api, 'getCategories').mockResolvedValue(BASE_CATEGORIES);
    vi.spyOn(api, 'getPaymentMethods').mockResolvedValue(ASSET_CHANNELS);
    vi.spyOn(api, 'getTransactionsWindow').mockResolvedValue(transactionWindow(SNAPSHOT_TXS));
    vi.spyOn(api, 'getExchangeRate').mockResolvedValue(defaultRate);
    vi.spyOn(api, 'getStatsSummary').mockResolvedValue(STATS_SUMMARY);
    vi.spyOn(api, 'getStatsRange').mockResolvedValue(RANGE_STATS);
    vi.spyOn(api, 'getSubscriptionGroups').mockResolvedValue([]);
    vi.spyOn(api, 'getSubscriptions').mockResolvedValue([]);

    render(<App />);
    const serverInput = await screen.findByLabelText('服务器地址');
    const pwdInput = screen.getByLabelText('管理员密码');

    // Public HTTP is rejected
    await user.type(serverInput, 'http://ledger.example.com');
    await user.type(pwdInput, 'secret');
    await user.click(screen.getByRole('button', { name: '连接并解锁' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/HTTPS/);

    // LAN HTTP shows insecure local badge and succeeds
    await user.clear(serverInput);
    await user.type(serverInput, 'http://192.168.1.10:8080');
    expect(screen.getByText('局域网明文连接')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '连接并解锁' }));

    expect(await screen.findByText('离线早餐快照')).toBeInTheDocument();
    await waitFor(() => expect(backHandler).not.toBeNull());

    // Navigate to Settings -> switch to dark mode -> open tag drawer -> trigger tag delete confirm
    await user.click(screen.getAllByRole('button', { name: '设置' })[0]);
    await waitFor(() => expect(screen.getByText('连接与服务器')).toBeInTheDocument());
    await user.click(screen.getByRole('tab', { name: '深色' }));
    expect(document.documentElement.dataset.theme).toBe('dark');

    await user.click(screen.getByText('餐饮'));
    const drawer = await screen.findByRole('dialog', { name: '餐饮 · 细分标签' });
    await user.click(within(drawer).getByRole('button', { name: '删除标签：早餐' }));
    expect(await screen.findByRole('alertdialog')).toBeInTheDocument();

    // Level 1 back: closes ConfirmDialog
    act(() => backHandler!());
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(screen.getByRole('dialog', { name: '餐饮 · 细分标签' })).toBeInTheDocument();

    // Level 2 back: closes TagDrawer
    act(() => backHandler!());
    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: '餐饮 · 细分标签' })).toBeNull()
    );

    // Level 3 back: returns from Settings to Stream tab
    act(() => backHandler!());
    await waitFor(() => expect(screen.getByText('离线早餐快照')).toBeInTheDocument());

    // Level 4 back: exits app on Stream root
    act(() => backHandler!());
    await waitFor(() => expect(exitSpy).toHaveBeenCalledTimes(1));
  });
});
