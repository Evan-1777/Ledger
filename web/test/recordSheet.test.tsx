import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { TooltipProvider } from '../src/ui';
import { OverlayStackProvider } from '../src/components/OverlayStack';
import { PreferencesProvider } from '../src/state/PreferencesContext';
import { useSession } from '../src/state/SessionContext';
import { AppShell, useAppShell } from '../src/components/AppShell';
import { RecordSheet } from '../src/components/RecordSheet';
import { api } from '../src/lib/api';
import type { Category, PaymentMethod, TransactionTemplate } from '../src/lib/api';
import { useLedger } from '../src/state/LedgerContext';

vi.mock('../src/state/LedgerContext', () => ({
  useLedger: vi.fn(),
}));
vi.mock('../src/state/SessionContext', () => ({
  useSession: vi.fn(() => ({ serverKey: 'same-origin' })),
}));

const NOW = '2026-12-29T10:00:00.000Z';

const CATEGORIES: Category[] = [
  {
    id: 1,
    name: '餐饮',
    sort_order: 1,
    type: 'expense',
    created_at: NOW,
    tags: [{ id: 11, category_id: 1, name: '午餐', sort_order: 1, created_at: NOW }],
  },
  {
    id: 2,
    name: '工资',
    sort_order: 2,
    type: 'income',
    created_at: NOW,
    tags: [{ id: 21, category_id: 2, name: '薪资', sort_order: 1, created_at: NOW }],
  },
  {
    id: 9,
    name: '系统',
    sort_order: 99,
    type: 'system',
    created_at: NOW,
    tags: [{ id: 91, category_id: 9, name: '流转', sort_order: 1, created_at: NOW }],
  },
];

const CHANNELS: PaymentMethod[] = [
  { id: 1, name: '微信支付', sort_order: 1, type: 'asset', initial_balance: 1000, credit_limit: 0, created_at: NOW },
  { id: 2, name: '银行卡', sort_order: 2, type: 'asset', initial_balance: 5000, credit_limit: 0, created_at: NOW },
  { id: 3, name: '信用卡', sort_order: 3, type: 'liability', initial_balance: 0, credit_limit: 10000, created_at: NOW },
];

const TEMPLATES: TransactionTemplate[] = [
  {
    id: 1,
    name: '发工资',
    type: 'income',
    amount_cents: 1200000,
    amount: 12000,
    description: '月度工资',
    payment_method_id: 2,
    category_id: 2,
    tag_id: 21,
    sort_order: 1,
    created_at: NOW,
  },
];

function RecordTriggerPage() {
  const { openCreateRecord } = useAppShell();
  return (
    <button type="button" onClick={() => openCreateRecord()}>
      打开记账
    </button>
  );
}

describe('Redesigned RecordSheet', () => {
  const mockMutated = vi.fn().mockResolvedValue(undefined);
  const mockShowToast = vi.fn();

  beforeEach(() => {
    localStorage.clear();
    mockMutated.mockClear();
    mockShowToast.mockReset();
    vi.mocked(useSession).mockReturnValue({
      serverKey: 'same-origin',
    } as unknown as ReturnType<typeof useSession>);

    vi.mocked(useLedger).mockReturnValue({
      categories: CATEGORIES,
      paymentMethods: CHANNELS,
      templates: TEMPLATES,
      toasts: [],
      dismissToast: vi.fn(),
      showToast: mockShowToast,
      setTransactionQuery: vi.fn(),
      refreshExchangeRate: vi.fn().mockResolvedValue(undefined),
      onTransactionMutated: mockMutated,
      onTemplatesMutated: mockMutated,
    } as unknown as ReturnType<typeof useLedger>);

    vi.spyOn(api, 'createTransaction').mockResolvedValue({
      id: 200,
      type: 'expense',
      amount_cents: -3200,
      amount: -32,
      description: '午饭',
      payment_method_id: 1,
      payment_method_name: '微信支付',
      category_id: 1,
      category_name: '餐饮',
      tag_id: 11,
      tag_name: '午餐',
      transacted_at: NOW,
      created_at: NOW,
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('validates amount, applies cross-type template, and creates transaction cleanly', async () => {
    const user = userEvent.setup();

    render(
      <PreferencesProvider>
        <OverlayStackProvider>
          <TooltipProvider>
            <AppShell
              renderPage={() => <RecordTriggerPage />}
              renderRecordHost={() => <RecordSheet />}
            />
          </TooltipProvider>
        </OverlayStackProvider>
      </PreferencesProvider>
    );

    await user.click(screen.getByRole('button', { name: '打开记账' }));
    expect(screen.getByTestId('record-sheet')).toBeInTheDocument();

    // Submit empty amount -> shows validation error
    await user.click(screen.getByRole('button', { name: '保存' }));
    expect(await screen.findByText('请输入大于 0 的金额')).toBeInTheDocument();

    // Click cross-type template -> switches to income & prefills amount
    await user.click(screen.getByRole('button', { name: /发工资/ }));
    expect(screen.getByLabelText('金额')).toHaveValue('12000.00');
    expect(screen.getByLabelText('用途说明')).toHaveValue('月度工资');

    await user.click(screen.getByRole('button', { name: '保存' }));
    await waitFor(() => {
      expect(api.createTransaction).toHaveBeenCalledWith(
        expect.objectContaining({
          type: 'income',
          amount: 12000,
          description: '月度工资',
          category_id: 2,
          tag_id: 21,
          payment_method_id: 2,
        })
      );
    });
    expect(mockMutated).toHaveBeenCalled();
  });

  it('supports built-in numeric keypad expression evaluation (e.g. 38.5+12=50.5)', async () => {
    const user = userEvent.setup();

    render(
      <PreferencesProvider>
        <OverlayStackProvider>
          <TooltipProvider>
            <AppShell
              renderPage={() => <RecordTriggerPage />}
              renderRecordHost={() => <RecordSheet />}
            />
          </TooltipProvider>
        </OverlayStackProvider>
      </PreferencesProvider>
    );

    await user.click(screen.getByRole('button', { name: '打开记账' }));
    await user.click(screen.getByRole('button', { name: '3' }));
    await user.click(screen.getByRole('button', { name: '8' }));
    await user.click(screen.getByRole('button', { name: '.' }));
    await user.click(screen.getByRole('button', { name: '5' }));
    await user.click(screen.getByRole('button', { name: '加' }));
    await user.click(screen.getByRole('button', { name: '1' }));
    await user.click(screen.getByRole('button', { name: '2' }));
    expect(screen.getByLabelText('金额')).toHaveValue('38.5+12');

    await user.click(screen.getByRole('button', { name: '计算结果' }));
    expect(screen.getByLabelText('金额')).toHaveValue('50.5');
    expect(api.createTransaction).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: '保存' }));
    await waitFor(() => {
      expect(api.createTransaction).toHaveBeenCalledWith(
        expect.objectContaining({
          type: 'expense',
          amount: 50.5,
        })
      );
    });
  });

  it('retains draft on close/reopen and failure, submits strictly once on double click, and preserves ID on edit', async () => {
    const user = userEvent.setup();
    const existingTx = {
      id: 777,
      type: 'expense' as const,
      amount_cents: -4200,
      amount: -42,
      description: '旧备注',
      payment_method_id: 2,
      payment_method_name: '银行卡',
      category_id: 1,
      category_name: '餐饮',
      tag_id: 11,
      tag_name: '午餐',
      transacted_at: NOW,
      created_at: NOW,
    };

    const updateSpy = vi.spyOn(api, 'updateTransaction').mockResolvedValue(existingTx);
    let resolveCreate!: (val: typeof existingTx) => void;
    const createSpy = vi.spyOn(api, 'createTransaction')
      .mockRejectedValueOnce(new Error('网络中断'))
      .mockImplementationOnce(
        () =>
          new Promise((res) => {
            resolveCreate = res;
          })
      );

    function MultiTriggerPage() {
      const { openCreateRecord, openEditRecord } = useAppShell();
      return (
        <div>
          <button type="button" onClick={() => openCreateRecord()}>
            打开新建
          </button>
          <button type="button" onClick={() => openEditRecord(existingTx)}>
            打开编辑
          </button>
        </div>
      );
    }

    render(
      <PreferencesProvider>
        <OverlayStackProvider>
          <TooltipProvider>
            <AppShell
              renderPage={() => <MultiTriggerPage />}
              renderRecordHost={() => <RecordSheet />}
            />
          </TooltipProvider>
        </OverlayStackProvider>
      </PreferencesProvider>
    );

    // 1. Type draft, close sheet, reopen -> draft is preserved
    await user.click(screen.getByRole('button', { name: '打开新建' }));
    await user.click(screen.getByRole('button', { name: '9' }));
    await user.click(screen.getByRole('button', { name: '关闭' }));
    await user.click(screen.getByRole('button', { name: '打开新建' }));
    expect(screen.getByLabelText('金额')).toHaveValue('9');

    // 2. First submit fails -> draft stays open & intact
    await user.click(screen.getByRole('button', { name: '保存' }));
    await waitFor(() => expect(createSpy).toHaveBeenCalledTimes(1));
    expect(screen.getByLabelText('金额')).toHaveValue('9');

    // 3. Rapid double-click retry -> only one network call
    const saveBtn = screen.getByRole('button', { name: '保存' });
    await user.dblClick(saveBtn);
    expect(createSpy).toHaveBeenCalledTimes(2);
    resolveCreate({ ...existingTx, id: 778, amount: -9, amount_cents: -900 });
    await waitFor(() => expect(screen.queryByTestId('record-sheet')).not.toBeInTheDocument());

    // 4. Edit existing transaction -> calls updateTransaction with original ID 777
    await user.click(screen.getByRole('button', { name: '打开编辑' }));
    expect(screen.getByLabelText('金额')).toHaveValue('42.00');
    await user.click(screen.getByRole('button', { name: '保存修改' }));
    await waitFor(() => {
      expect(updateSpy).toHaveBeenCalledWith(
        777,
        expect.objectContaining({
          amount: 42,
          payment_method_id: 2,
        })
      );
    });
  });
});
