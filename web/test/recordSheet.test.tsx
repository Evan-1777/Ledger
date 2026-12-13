import { beforeEach, describe, expect, it, vi } from 'vitest';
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
import type { Category, PaymentMethod, StatsSummary } from '../src/lib/api';
import { tokenStorage } from '../src/native/storage';

const NOW = '2026-12-01T08:00:00.000Z';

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
    id: 2,
    name: '交通',
    sort_order: 2,
    type: 'expense',
    exclude_from_stats: false,
    created_at: NOW,
    tags: [
      { id: 20, category_id: 2, name: '地铁', sort_order: 1, created_at: NOW },
      { id: 21, category_id: 2, name: '打车', sort_order: 2, created_at: NOW },
    ],
  },
  {
    id: 3,
    name: '空分类',
    sort_order: 3,
    type: 'expense',
    exclude_from_stats: false,
    created_at: NOW,
    tags: [],
  },
  {
    id: 4,
    name: '工资',
    sort_order: 4,
    type: 'income',
    exclude_from_stats: false,
    created_at: NOW,
    tags: [{ id: 40, category_id: 4, name: '月薪', sort_order: 1, created_at: NOW }],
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

const ASSET_ONLY_CHANNELS: PaymentMethod[] = [
  { id: 101, name: '招行储蓄卡', sort_order: 1, type: 'asset', initial_balance: 10000, credit_limit: 0, created_at: NOW },
  { id: 102, name: '微信零钱', sort_order: 2, type: 'asset', initial_balance: 500, credit_limit: 0, created_at: NOW },
];

const EMPTY_STATS: StatsSummary = {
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
    total_assets: 10500,
    total_liabilities: 0,
    net_assets: 10500,
    asset_channels: [],
    liability_channels: [],
  },
};

function HarnessPage() {
  const shell = useAppShell();
  return (
    <div>
      <div data-testid="active-tab">{shell.activeTab}</div>
      <div data-testid="settings-section">{shell.settingsSection}</div>
      <div data-testid="draft-amount">{shell.recordDraft?.amount ?? ''}</div>
      <div data-testid="return-flag">{shell.returnToRecord ? 'yes' : 'no'}</div>
      <button type="button" onClick={() => shell.openNewRecord()}>
        打开记账
      </button>
      {shell.returnToRecord && <button type="button" onClick={shell.resumeRecordFromSettings}>继续记账</button>}
    </div>
  );
}

function renderRecordHarness() {
  return render(
    <OverlayStackProvider>
      <PreferencesProvider>
        <SessionProvider>
          <LedgerProvider>
            <AppShell
              renderPage={() => <HarnessPage />}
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
    vi.restoreAllMocks();
    window.localStorage.clear();
    await tokenStorage.setToken('test-token');
    vi.spyOn(api, 'checkAuth').mockResolvedValue(true);
    vi.spyOn(api, 'getCategories').mockResolvedValue(BASE_CATEGORIES);
    vi.spyOn(api, 'getPaymentMethods').mockResolvedValue(ASSET_ONLY_CHANNELS);
    vi.spyOn(api, 'getTransactions').mockResolvedValue([]);
    vi.spyOn(api, 'getTransactionsWindow').mockResolvedValue(transactionWindow());
    vi.spyOn(api, 'getExchangeRate').mockResolvedValue(defaultRate);
    vi.spyOn(api, 'getStatsSummary').mockResolvedValue(EMPTY_STATS);
    vi.spyOn(api, 'getStatsRange').mockResolvedValue({
      days: 30,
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
  });

  it('auto-selects first tag when choosing a category and allows switching tag', async () => {
    const user = userEvent.setup();
    const createSpy = vi.spyOn(api, 'createTransaction').mockResolvedValue({
      id: 1,
      type: 'expense',
      amount_cents: -3800,
      amount: -38,
      description: '打车',
      payment_method_id: 101,
      payment_method_name: '招行储蓄卡',
      category_id: 2,
      category_name: '交通',
      tag_id: 21,
      tag_name: '打车',
      transacted_at: NOW,
      created_at: NOW,
    });

    renderRecordHarness();
    await waitFor(() => expect(api.getCategories).toHaveBeenCalled());

    await user.click(screen.getByRole('button', { name: '打开记账' }));
    const dialog = await screen.findByRole('dialog', { name: '记一笔' });

    // Default category 餐饮 -> tag 早餐
    expect(within(dialog).getByRole('button', { name: '分类' })).toHaveTextContent('餐饮');
    expect(within(dialog).getByRole('button', { name: '细分标签' })).toHaveTextContent('早餐');

    // Switch category to 交通 -> auto-matches 地铁
    await user.click(within(dialog).getByRole('button', { name: '分类' }));
    const catPicker = await screen.findByRole('dialog', { name: '选择分类' });
    await user.click(within(catPicker).getByRole('option', { name: /交通/ }));
    expect(within(dialog).getByRole('button', { name: '细分标签' })).toHaveTextContent('地铁');

    // Re-select tag to 打车
    await user.click(within(dialog).getByRole('button', { name: '细分标签' }));
    const tagPicker = await screen.findByRole('dialog', { name: /选择「交通」标签/ });
    await user.click(within(tagPicker).getByRole('option', { name: '打车' }));
    expect(within(dialog).getByRole('button', { name: '细分标签' })).toHaveTextContent('打车');

    // Empty description auto-fills with tag name on submit
    await user.type(within(dialog).getByLabelText('金额'), '38');
    await user.click(within(dialog).getByRole('button', { name: '保存' }));

    await waitFor(() => expect(createSpy).toHaveBeenCalledTimes(1));
    expect(createSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'expense',
        amount: -38,
        description: '打车',
        category_id: 2,
        tag_id: 21,
        payment_method_id: 101,
      })
    );
  });

  it('blocks submit when selected category has no tags and jumps to Settings preserving draft', async () => {
    const user = userEvent.setup();
    renderRecordHarness();
    await waitFor(() => expect(api.getCategories).toHaveBeenCalled());

    await user.click(screen.getByRole('button', { name: '打开记账' }));
    const dialog = await screen.findByRole('dialog', { name: '记一笔' });

    await user.type(within(dialog).getByLabelText('金额'), '52.5');
    await user.click(within(dialog).getByRole('button', { name: '分类' }));
    const catPicker = await screen.findByRole('dialog', { name: '选择分类' });
    await user.click(within(catPicker).getByRole('option', { name: /空分类/ }));

    expect(within(dialog).getByText(/暂无细分标签/)).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: '保存' })).toBeDisabled();

    await user.click(within(dialog).getByRole('button', { name: '前往添加标签' }));

    expect(screen.getByTestId('active-tab')).toHaveTextContent('settings');
    expect(screen.getByTestId('settings-section')).toHaveTextContent('categories');
    expect(screen.getByTestId('draft-amount')).toHaveTextContent('52.5');
    expect(screen.getByTestId('return-flag')).toHaveTextContent('yes');
  });

  it('supports transfer fee expansion and enforces distinct source/target asset channels', async () => {
    const user = userEvent.setup();
    const createSpy = vi.spyOn(api, 'createTransaction').mockResolvedValue({
      id: 2,
      type: 'transfer',
      amount_cents: 20000,
      amount: 200,
      fee_cents: 150,
      fee: 1.5,
      description: '账户转账',
      payment_method_id: 102,
      payment_method_name: '微信零钱',
      source_payment_method_id: 101,
      source_payment_method_name: '招行储蓄卡',
      category_id: 90,
      category_name: '账户转账',
      tag_id: 900,
      tag_name: '内部转账',
      transacted_at: NOW,
      created_at: NOW,
    });

    renderRecordHarness();
    await waitFor(() => expect(api.getCategories).toHaveBeenCalled());

    await user.click(screen.getByRole('button', { name: '打开记账' }));
    const dialog = await screen.findByRole('dialog', { name: '记一笔' });

    await user.click(within(dialog).getByRole('tab', { name: '转账' }));
    expect(within(dialog).getByRole('button', { name: '转出账户' })).toHaveTextContent('招行储蓄卡');
    expect(within(dialog).getByRole('button', { name: '转入账户' })).toHaveTextContent('微信零钱');

    // Target picker disables currently selected source channel (招行储蓄卡)
    await user.click(within(dialog).getByRole('button', { name: '转入账户' }));
    const targetPicker = await screen.findByRole('dialog', { name: '选择转入账户' });
    expect(within(targetPicker).getByRole('option', { name: /招行储蓄卡/ })).toBeDisabled();
    await user.click(within(targetPicker).getByRole('option', { name: /微信零钱/ }));

    // Expand fee and submit with empty description -> auto fills 账户转账
    await user.click(within(dialog).getByRole('button', { name: /手续费/ }));
    await user.type(within(dialog).getByLabelText('金额'), '200');
    await user.type(within(dialog).getByLabelText('手续费'), '1.5');
    await user.click(within(dialog).getByRole('button', { name: '保存' }));

    await waitFor(() => expect(createSpy).toHaveBeenCalledTimes(1));
    expect(createSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'transfer',
        amount: 200,
        fee: 1.5,
        description: '账户转账',
        source_payment_method_id: 101,
        payment_method_id: 102,
      })
    );
  });

  it('blocks repayment when no liability channels exist and preserves draft on jump to Settings', async () => {
    const user = userEvent.setup();
    renderRecordHarness();
    await waitFor(() => expect(api.getCategories).toHaveBeenCalled());

    await user.click(screen.getByRole('button', { name: '打开记账' }));
    const dialog = await screen.findByRole('dialog', { name: '记一笔' });

    await user.type(within(dialog).getByLabelText('金额'), '1280');
    await user.click(within(dialog).getByRole('tab', { name: '还款' }));

    expect(within(dialog).getByText(/暂无负债账户/)).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: '保存' })).toBeDisabled();

    await user.click(within(dialog).getByRole('button', { name: '去添加负债账户' }));

    expect(screen.getByTestId('active-tab')).toHaveTextContent('settings');
    expect(screen.getByTestId('settings-section')).toHaveTextContent('channels');
    expect(screen.getByTestId('draft-amount')).toHaveTextContent('1280');
    expect(screen.getByTestId('return-flag')).toHaveTextContent('yes');
    await user.click(screen.getByRole('button', { name: '继续记账' }));
    const resumed = await screen.findByRole('dialog', { name: '记一笔' });
    expect(within(resumed).getByLabelText('金额')).toHaveValue('1280');
    expect(within(resumed).getByRole('tab', { name: '还款' })).toHaveAttribute('aria-selected', 'true');
    await user.click(within(resumed).getByRole('button', { name: '关闭' }));
    expect(screen.getByTestId('draft-amount')).toBeEmptyDOMElement();
    expect(screen.getByTestId('return-flag')).toHaveTextContent('no');
    await user.click(screen.getByRole('button', { name: '打开记账' }));
    expect(within(await screen.findByRole('dialog', { name: '记一笔' })).getByLabelText('金额')).toHaveValue('');
  });

  it('preserves user input on network failure and prevents duplicate double-click submissions', async () => {
    const user = userEvent.setup();
    let rejectFirst!: (err: Error) => void;
    const createSpy = vi
      .spyOn(api, 'createTransaction')
      .mockImplementationOnce(
        () =>
          new Promise((_resolve, reject) => {
            rejectFirst = reject;
          })
      );

    renderRecordHarness();
    await waitFor(() => expect(api.getCategories).toHaveBeenCalled());

    await user.click(screen.getByRole('button', { name: '打开记账' }));
    const dialog = await screen.findByRole('dialog', { name: '记一笔' });

    await user.type(within(dialog).getByLabelText('金额'), '99.9');
    await user.type(within(dialog).getByLabelText('用途说明'), '晚餐聚会');

    const saveBtn = within(dialog).getByRole('button', { name: '保存' });
    await user.dblClick(saveBtn);
    expect(createSpy).toHaveBeenCalledTimes(1);

    rejectFirst(new Error('网络连接失败'));

    expect(await within(dialog).findByRole('alert')).toHaveTextContent('网络连接失败');
    expect(within(dialog).getByLabelText('金额')).toHaveValue('99.9');
    expect(within(dialog).getByLabelText('用途说明')).toHaveValue('晚餐聚会');
  });

  it('blurs active input before opening tag picker and restores body scroll lock cleanly', async () => {
    const user = userEvent.setup();
    renderRecordHarness();
    await waitFor(() => expect(api.getCategories).toHaveBeenCalled());

    await user.click(screen.getByRole('button', { name: '打开记账' }));
    const dialog = await screen.findByRole('dialog', { name: '记一笔' });

    const amountInput = within(dialog).getByLabelText('金额');
    await user.click(amountInput);
    expect(document.activeElement).toBe(amountInput);

    // Open tag picker -> blurs active input and keeps root scroll locked
    await user.click(within(dialog).getByRole('button', { name: '细分标签' }));
    expect(document.activeElement).not.toBe(amountInput);
    const tagPicker = await screen.findByRole('dialog', { name: /选择「餐饮」标签/ });
    await user.click(within(tagPicker).getByRole('option', { name: '午餐' }));

    expect(screen.queryByRole('dialog', { name: /选择「餐饮」标签/ })).toBeNull();
    expect(document.documentElement.style.overflow).toBe('hidden');

    await user.click(within(dialog).getByRole('button', { name: '关闭' }));
    expect(document.documentElement.style.overflow).toBe('');
    expect(document.body.style.overflow).toBe('');
  });
});
