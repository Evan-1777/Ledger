import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { defaultRate, transactionWindow } from './fixtures';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import App from '../src/App';
import { api } from '../src/lib/api';
import type { Category, PaymentMethod, RangeStats, StatsSummary, Transaction } from '../src/lib/api';
import { CACHE_KEYS, writeSnapshot } from '../src/lib/cache';
import { isNativePlatform } from '../src/native/platform';
import { resetHttpRuntimeCache } from '../src/native/http';
import { tokenStorage } from '../src/native/storage';

vi.mock('../src/native/platform', () => ({
  isNativePlatform: vi.fn(() => false),
}));

const NOW = '2026-12-29T09:00:00.000Z';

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
];

const CHANNELS: PaymentMethod[] = [
  { id: 1, name: '微信支付', sort_order: 1, type: 'asset', initial_balance: 3000, credit_limit: 0, created_at: NOW },
];

const SAMPLE_TX: Transaction = {
  id: 1,
  type: 'expense',
  amount_cents: -3600,
  amount: -36,
  description: '牛肉面午餐',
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
  week_expense: 36,
  week_income: 0,
  month_expense: 36,
  month_income: 0,
  last_month_expense: 0,
  last_month_income: 0,
  month_balance: -36,
  savings_rate: 0,
  category_distribution: [
    { id: 1, name: '餐饮', amount: 36, percentage: 100, tags: [{ id: 10, name: '午餐', amount: 36, percentage: 100 }] },
  ],
  income_category_distribution: [],
  payment_distribution: [{ id: 1, name: '微信支付', amount: 36, percentage: 100 }],
  income_payment_distribution: [],
  monthly_trends: [{ month: '2026-12', expense: 36, income: 0 }],
  asset_summary: {
    total_assets: 2964,
    total_liabilities: 0,
    net_assets: 2964,
    asset_channels: [{ id: 1, name: '微信支付', type: 'asset', remaining_balance: 2964, initial_balance: 3000, percentage: 100 }],
    liability_channels: [],
  },
};

const RANGE: RangeStats = {
  days: 29,
  expense: 36,
  income: 0,
  balance: -36,
  previous_expense: 0,
  previous_income: 0,
  expense_count: 1,
  income_count: 0,
  category_distribution: SUMMARY.category_distribution,
  income_category_distribution: [],
  payment_distribution: SUMMARY.payment_distribution,
  income_payment_distribution: [],
  monthly_trends: SUMMARY.monthly_trends,
};

describe('End-to-end mobile App journeys', () => {
  beforeEach(() => {
    vi.mocked(isNativePlatform).mockReturnValue(false);
    resetHttpRuntimeCache();
    localStorage.clear();

    vi.spyOn(api, 'checkAuth').mockResolvedValue(true);
    vi.spyOn(api, 'getCategories').mockResolvedValue(CATEGORIES);
    vi.spyOn(api, 'getPaymentMethods').mockResolvedValue(CHANNELS);
    vi.spyOn(api, 'getExchangeRate').mockResolvedValue(defaultRate);
    vi.spyOn(api, 'getTransactionsWindow').mockResolvedValue(transactionWindow([SAMPLE_TX]));
    vi.spyOn(api, 'getTransactions').mockResolvedValue([SAMPLE_TX]);
    vi.spyOn(api, 'getStatsSummary').mockResolvedValue(SUMMARY);
    vi.spyOn(api, 'getStatsRange').mockResolvedValue(RANGE);
    vi.spyOn(api, 'getBudgets').mockResolvedValue([]);
    vi.spyOn(api, 'getSubscriptionGroups').mockResolvedValue([]);
    vi.spyOn(api, 'getSubscriptions').mockResolvedValue([]);
    vi.spyOn(api, 'getTemplates').mockResolvedValue([]);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('hydrates offline snapshot and drills down from Stats category into filtered Stream', async () => {
    const user = userEvent.setup();
    await tokenStorage.setToken('tok-e2e');
    await writeSnapshot(CACHE_KEYS.transactions, 'same-origin', [SAMPLE_TX]);

    render(<App />);
    expect(await screen.findByText('牛肉面午餐')).toBeInTheDocument();
    expect(document.documentElement.dataset.theme).toBe('mono');

    // Navigate to Stats
    await user.click(screen.getByRole('button', { name: '统计' }));
    expect(await screen.findByRole('heading', { name: '统计' })).toBeInTheDocument();

    // Expand category accordion and drill down into Stream
    await user.click(await screen.findByRole('button', { name: /餐饮/ }));
    await user.click(await screen.findByRole('button', { name: /在流水中查看「餐饮」/ }));

    expect(await screen.findByRole('heading', { name: '账目流水' })).toBeInTheDocument();
    await waitFor(() => {
      expect(api.getTransactions).toHaveBeenCalledWith(
        expect.objectContaining({ type: 'expense', categoryId: 1, all: true })
      );
    });
  });

  it('enforces Native server URL HTTPS policy on login gate', async () => {
    const user = userEvent.setup();
    vi.mocked(isNativePlatform).mockReturnValue(true);

    render(<App />);
    const serverInput = await screen.findByLabelText('服务器地址');
    const pwdInput = screen.getByLabelText('管理员密码');

    await user.type(serverInput, 'http://ledger.example.com');
    await user.type(pwdInput, 'secret');
    await user.click(screen.getByRole('button', { name: '连接并解锁' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(/HTTPS/);
  });
});
