import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { defaultRate, transactionWindow } from './fixtures';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { OverlayStackProvider } from '../src/components/OverlayStack';
import { PreferencesProvider } from '../src/state/PreferencesContext';
import { SessionProvider } from '../src/state/SessionContext';
import { LedgerProvider } from '../src/state/LedgerContext';
import { AppShell, useAppShell } from '../src/components/AppShell';
import { RecordSheet } from '../src/components/RecordSheet';
import { api } from '../src/lib/api';
import type { Category, PaymentMethod, Transaction, TransactionTemplate } from '../src/lib/api';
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
      { id: 10, category_id: 1, name: '早餐', sort_order: 1, created_at: NOW },
      { id: 11, category_id: 1, name: '午餐', sort_order: 2, created_at: NOW },
    ],
  },
  {
    id: 2,
    name: '空分类',
    sort_order: 2,
    type: 'expense',
    exclude_from_stats: false,
    created_at: NOW,
    tags: [],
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
];

const CHANNELS: PaymentMethod[] = [
  { id: 1, name: '招行储蓄卡', sort_order: 1, type: 'asset', initial_balance: 5000, credit_limit: 0, created_at: NOW },
  { id: 2, name: '微信钱包', sort_order: 2, type: 'asset', initial_balance: 1000, credit_limit: 0, created_at: NOW },
  { id: 3, name: '招行信用卡', sort_order: 3, type: 'liability', initial_balance: 0, credit_limit: 20000, created_at: NOW },
];

const TEMPLATES: TransactionTemplate[] = [
  {
    id: 1,
    name: '早高峰地铁',
    type: 'expense',
    amount_cents: 600,
    amount: 6,
    description: '通勤地铁',
    payment_method_id: 2,
    payment_method_name: '微信钱包',
    category_id: 1,
    category_name: '餐饮',
    tag_id: 10,
    tag_name: '早餐',
    sort_order: 1,
    created_at: NOW,
  },
];

function Harness() {
  const { activeTab, openNewRecord, settingsSection } = useAppShell();
  return (
    <div>
      <div data-testid="tab-state">
        {activeTab}:{settingsSection}
      </div>
      <button type="button" onClick={() => openNewRecord()}>
        打开记账
      </button>
    </div>
  );
}

function renderRecordHarness(opts?: {
  channels?: PaymentMethod[];
  templates?: TransactionTemplate[];
}) {
  vi.spyOn(api, 'checkAuth').mockResolvedValue(true);
  vi.spyOn(api, 'getCategories').mockResolvedValue(CATEGORIES);
  vi.spyOn(api, 'getPaymentMethods').mockResolvedValue(opts?.channels ?? CHANNELS);
  vi.spyOn(api, 'getExchangeRate').mockResolvedValue(defaultRate);
  vi.spyOn(api, 'getTransactionsWindow').mockResolvedValue(transactionWindow());
  vi.spyOn(api, 'getTransactions').mockResolvedValue([]);
  vi.spyOn(api, 'getTemplates').mockResolvedValue(opts?.templates ?? TEMPLATES);
  vi.spyOn(api, 'getStatsSummary').mockResolvedValue({
    week_expense: 0,
    week_income: 0,
    month_expense: 0,
    month_income: 0,
    last_month_expense: 0,
    last_month_income: 0,
    month_balance: 0,
    savings_rate: 0,
    category_distribution: [],
    income_category_distribution: [],
    payment_distribution: [],
    income_payment_distribution: [],
    monthly_trends: [],
    asset_summary: {
      total_assets: 6000,
      total_liabilities: 0,
      net_assets: 6000,
      asset_channels: [],
      liability_channels: [],
    },
  });
  vi.spyOn(api, 'getStatsRange').mockResolvedValue({
    days: 1,
    expense: 0,
    income: 0,
    balance: 0,
    previous_expense: 0,
    previous_income: 0,
    expense_count: 0,
    income_count: 0,
    category_distribution: [],
    income_category_distribution: [],
    payment_distribution: [],
    income_payment_distribution: [],
    monthly_trends: [],
  });
  vi.spyOn(api, 'getSubscriptionGroups').mockResolvedValue([]);
  vi.spyOn(api, 'getSubscriptions').mockResolvedValue([]);

  return render(
    <OverlayStackProvider>
      <PreferencesProvider>
        <SessionProvider>
          <LedgerProvider>
            <AppShell
              renderPage={() => <Harness />}
              renderRecordHost={() => <RecordSheet />}
            />
          </LedgerProvider>
        </SessionProvider>
      </PreferencesProvider>
    </OverlayStackProvider>
  );
}

describe('RecordSheet', () => {
  beforeEach(async () => {
    localStorage.clear();
    await tokenStorage.setToken('tok-record');
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('applies quick template to prefill amount/description and creates transaction', async () => {
    const user = userEvent.setup();
    const createSpy = vi.spyOn(api, 'createTransaction').mockResolvedValue({
      id: 99,
      type: 'expense',
      amount_cents: -600,
      amount: -6,
      description: '通勤地铁',
      payment_method_id: 2,
      payment_method_name: '微信钱包',
      category_id: 1,
      category_name: '餐饮',
      tag_id: 10,
      tag_name: '早餐',
      transacted_at: NOW,
      created_at: NOW,
    } as Transaction);

    renderRecordHarness();
    await user.click(await screen.findByRole('button', { name: '打开记账' }));
    const dialog = await screen.findByRole('dialog', { name: '记一笔' });

    await user.click(within(dialog).getByRole('button', { name: /早高峰地铁/ }));
    expect(within(dialog).getByLabelText('金额')).toHaveValue('6.00');
    expect(within(dialog).getByLabelText('用途说明')).toHaveValue('通勤地铁');

    await user.click(within(dialog).getByRole('button', { name: '保存' }));
    await waitFor(() => expect(createSpy).toHaveBeenCalledTimes(1));
    expect(createSpy.mock.calls[0][0]).toMatchObject({
      type: 'expense',
      amount: 6,
      description: '通勤地铁',
      payment_method_id: 2,
      category_id: 1,
      tag_id: 10,
    });
  });

  it('blocks submit when selected category has no tags and jumps to Settings preserving draft', async () => {
    const user = userEvent.setup();
    renderRecordHarness({ templates: [] });

    await user.click(await screen.findByRole('button', { name: '打开记账' }));
    const dialog = await screen.findByRole('dialog', { name: '记一笔' });

    await user.type(within(dialog).getByLabelText('金额'), '48');
    await user.click(within(dialog).getByRole('button', { name: '分类' }));
    const catPicker = await screen.findByRole('dialog', { name: '选择分类' });
    await user.click(within(catPicker).getByRole('option', { name: /空分类/ }));

    expect(within(dialog).getByText(/尚未添加细分标签/)).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: '保存' })).toBeDisabled();

    await user.click(within(dialog).getByRole('button', { name: '去添加标签' }));
    expect(screen.getByTestId('tab-state')).toHaveTextContent('settings:categories');
  });

  it('supports transfer fee expansion and distinct source/target asset channels', async () => {
    const user = userEvent.setup();
    const createSpy = vi.spyOn(api, 'createTransaction').mockResolvedValue({
      id: 100,
      type: 'transfer',
      amount_cents: 50000,
      amount: 500,
      fee_cents: 150,
      fee: 1.5,
      description: '账户转账',
      payment_method_id: 1,
      payment_method_name: '招行储蓄卡',
      source_payment_method_id: 2,
      source_payment_method_name: '微信钱包',
      category_id: 0,
      category_name: '账户转账',
      tag_id: 0,
      tag_name: '资金互转',
      transacted_at: NOW,
      created_at: NOW,
    });

    renderRecordHarness({ templates: [] });
    await user.click(await screen.findByRole('button', { name: '打开记账' }));
    const dialog = await screen.findByRole('dialog', { name: '记一笔' });

    await user.click(within(dialog).getByRole('tab', { name: '转账' }));
    await user.type(within(dialog).getByLabelText('金额'), '500');
    await user.click(within(dialog).getByRole('button', { name: /手续费/ }));
    await user.type(within(dialog).getByLabelText('手续费 ¥'), '1.5');
    await user.click(within(dialog).getByRole('button', { name: '保存' }));

    await waitFor(() => expect(createSpy).toHaveBeenCalledTimes(1));
    expect(createSpy.mock.calls[0][0]).toMatchObject({
      type: 'transfer',
      amount: 500,
      fee: 1.5,
      description: '账户转账',
    });
  });

  it('blocks repayment when no liability channels exist and navigates to channel settings', async () => {
    const user = userEvent.setup();
    renderRecordHarness({
      channels: CHANNELS.filter((c) => c.type === 'asset'),
      templates: [],
    });

    await user.click(await screen.findByRole('button', { name: '打开记账' }));
    const dialog = await screen.findByRole('dialog', { name: '记一笔' });

    await user.click(within(dialog).getByRole('tab', { name: '还款' }));
    expect(within(dialog).getByText(/暂无负债渠道/)).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: '保存' })).toBeDisabled();

    await user.click(within(dialog).getByRole('button', { name: '去添加负债渠道' }));
    expect(screen.getByTestId('tab-state')).toHaveTextContent('settings:channels');
  });

  it('saves current form entry as a new template', async () => {
    const user = userEvent.setup();
    const createTplSpy = vi.spyOn(api, 'createTemplate').mockResolvedValue(TEMPLATES[0]);

    renderRecordHarness({ templates: [] });
    await user.click(await screen.findByRole('button', { name: '打开记账' }));
    const dialog = await screen.findByRole('dialog', { name: '记一笔' });

    await user.type(within(dialog).getByLabelText('金额'), '28');
    await user.type(within(dialog).getByLabelText('用途说明'), '工作日午餐');
    await user.click(within(dialog).getByRole('button', { name: '存为模板' }));
    await user.click(within(dialog).getByRole('button', { name: '保存模板' }));

    await waitFor(() => expect(createTplSpy).toHaveBeenCalledTimes(1));
    expect(createTplSpy.mock.calls[0][0]).toMatchObject({
      name: '工作日午餐',
      amount: 28,
    });
  });

  it('labels cross-type templates semantically and switches tab on click', async () => {
    const user = userEvent.setup();
    const transferTpl: TransactionTemplate = {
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
      sort_order: 2,
      created_at: NOW,
    };

    renderRecordHarness({ templates: [TEMPLATES[0], transferTpl] });
    await user.click(await screen.findByRole('button', { name: '打开记账' }));
    const dialog = await screen.findByRole('dialog', { name: '记一笔' });

    const expBtn = within(dialog).getByRole('button', { name: /支出模板：早高峰地铁/ });
    const trBtn = within(dialog).getByRole('button', { name: /转账模板：周转备用金/ });
    expect(expBtn).toHaveAttribute('title', '早高峰地铁（支出）');
    expect(trBtn).toHaveAttribute('title', '周转备用金（转账）');

    await user.click(trBtn);
    expect(within(dialog).getByRole('tab', { name: '转账' })).toHaveAttribute('aria-selected', 'true');
    expect(within(dialog).getByLabelText('金额')).toHaveValue('1000.00');
  });
});
