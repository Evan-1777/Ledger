import { useState } from 'react';
import { defaultRate, transactionWindow } from './fixtures';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { OverlayStackProvider } from '../src/components/OverlayStack';
import { PreferencesProvider } from '../src/state/PreferencesContext';
import { SessionProvider } from '../src/state/SessionContext';
import { AuthGate } from '../src/components/AuthGate';
import { LedgerProvider, useLedger } from '../src/state/LedgerContext';
import { AppShell, useAppShell } from '../src/components/AppShell';
import type { NavTab } from '../src/components/AppShell';
import { ConfirmDialog, PageHeader, SheetDialog } from '../src/components/primitives';
import { api } from '../src/lib/api';
import { lifecycle } from '../src/native/lifecycle';
import { resetHttpRuntimeCache } from '../src/native/http';

let backButtonHandler: (() => void) | null = null;

function TestPages({ tab }: { tab: NavTab }) {
  const shell = useAppShell();
  const ledger = useLedger();
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);

  return (
    <div>
      {tab === 'stream' && <PageHeader title="账目流水" />}
      {tab === 'subscriptions' && <PageHeader title="订阅开支" />}
      <div data-testid="active-tab">{tab}</div>
      <div data-testid="record-open">{shell.recordSheetOpen ? 'open' : 'closed'}</div>
      <div data-testid="tx-query">{JSON.stringify(ledger.transactionQuery)}</div>

      {tab === 'stats' && (
        <button
          type="button"
          onClick={() => shell.navigateToStreamWithFilter({ type: 'expense', categoryId: 7 })}
        >
          drill-to-stream
        </button>
      )}

      {tab === 'settings' && (
        <>
          <button type="button" onClick={() => setDrawerOpen(true)}>
            open-drawer
          </button>
          <SheetDialog
            open={drawerOpen}
            onClose={() => setDrawerOpen(false)}
            title="标签抽屉"
            variant="drawer"
          >
            <button type="button" onClick={() => setConfirmOpen(true)}>
              open-confirm
            </button>
          </SheetDialog>
          <ConfirmDialog
            open={confirmOpen}
            title="删除标签"
            onConfirm={vi.fn()}
            onCancel={() => setConfirmOpen(false)}
          />
        </>
      )}
    </div>
  );
}

function RecordHostMock() {
  const shell = useAppShell();
  return (
    <SheetDialog
      open={shell.recordSheetOpen}
      onClose={shell.closeRecordSheet}
      title="记一笔表单"
    >
      <div>record-form-body</div>
    </SheetDialog>
  );
}

function renderShell() {
  return render(
    <OverlayStackProvider>
      <PreferencesProvider>
        <SessionProvider>
          <AuthGate>
            <LedgerProvider>
              <AppShell
                renderPage={(tab) => <TestPages tab={tab} />}
                renderRecordHost={() => <RecordHostMock />}
              />
            </LedgerProvider>
          </AuthGate>
        </SessionProvider>
      </PreferencesProvider>
    </OverlayStackProvider>
  );
}

describe('AppShell navigation, shortcuts, and Android backButton arbitration', () => {
  beforeEach(() => {
    resetHttpRuntimeCache();
    localStorage.clear();
    localStorage.setItem('ledger_token', 'tok-shell');
    backButtonHandler = null;

    vi.spyOn(api, 'checkAuth').mockResolvedValue(true);
    vi.spyOn(api, 'getCategories').mockResolvedValue([
      {
        id: 7,
        name: '餐饮',
        type: 'expense',
        exclude_from_stats: false,
        sort_order: 1,
        created_at: '2026-01-01T00:00:00Z',
        tags: [],
      },
    ]);
    vi.spyOn(api, 'getPaymentMethods').mockResolvedValue([]);
    vi.spyOn(api, 'getTransactions').mockResolvedValue([]);
    vi.spyOn(api, 'getTransactionsWindow').mockResolvedValue(transactionWindow());
    vi.spyOn(api, 'getExchangeRate').mockResolvedValue(defaultRate);
    vi.spyOn(api, 'getTemplates').mockResolvedValue([]);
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
        total_assets: 0,
        total_liabilities: 0,
        net_assets: 0,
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

    vi.spyOn(lifecycle, 'onBackButton').mockImplementation((cb) => {
      backButtonHandler = cb;
      return () => {
        backButtonHandler = null;
      };
    });
    vi.spyOn(lifecycle, 'exitApp').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  test('switches tabs, shows split-dock primary action except on settings, and supports N shortcut', async () => {
    renderShell();
    await waitFor(() => expect(screen.getByTestId('active-tab')).toHaveTextContent('stream'));
    expect(screen.getByTestId('mobile-primary-action')).toHaveAttribute('aria-label', '记一笔');

    fireEvent.click(screen.getAllByRole('button', { name: '订阅' })[0]);
    expect(screen.getByTestId('active-tab')).toHaveTextContent('subscriptions');
    expect(screen.getByTestId('mobile-primary-action')).toBeInTheDocument();

    fireEvent.click(screen.getAllByRole('button', { name: '设置' })[0]);
    expect(screen.getByTestId('active-tab')).toHaveTextContent('settings');
    expect(screen.queryByTestId('mobile-primary-action')).not.toBeInTheDocument();

    fireEvent.click(screen.getAllByRole('button', { name: '统计' })[0]);
    expect(screen.getByTestId('active-tab')).toHaveTextContent('stats');
    expect(screen.getByTestId('mobile-primary-action')).toHaveAttribute('aria-label', '记一笔');

    fireEvent.keyDown(window, { key: 'n' });
    expect(screen.getByTestId('record-open')).toHaveTextContent('open');
  });

  test('4-level Android back button closes confirm -> drawer -> returns to stream -> exits app', async () => {
    renderShell();
    await waitFor(() => expect(screen.getByTestId('active-tab')).toHaveTextContent('stream'));

    fireEvent.click(screen.getAllByRole('button', { name: '设置' })[0]);
    fireEvent.click(screen.getByText('open-drawer'));
    fireEvent.click(screen.getByText('open-confirm'));
    expect(screen.getByRole('alertdialog')).toBeInTheDocument();

    act(() => backButtonHandler?.());
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(screen.getByRole('dialog', { name: '标签抽屉' })).toBeInTheDocument();

    act(() => backButtonHandler?.());
    expect(screen.queryByRole('dialog', { name: '标签抽屉' })).not.toBeInTheDocument();
    expect(screen.getByTestId('active-tab')).toHaveTextContent('settings');

    act(() => backButtonHandler?.());
    expect(screen.getByTestId('active-tab')).toHaveTextContent('stream');

    act(() => backButtonHandler?.());
    expect(lifecycle.exitApp).toHaveBeenCalledTimes(1);
  });

  test('navigateToStreamWithFilter switches to stream and applies query', async () => {
    renderShell();
    await waitFor(() => expect(screen.getByTestId('active-tab')).toHaveTextContent('stream'));

    fireEvent.click(screen.getAllByRole('button', { name: '统计' })[0]);
    fireEvent.click(screen.getByText('drill-to-stream'));
    expect(screen.getByTestId('active-tab')).toHaveTextContent('stream');
    expect(screen.getByTestId('tx-query')).toHaveTextContent('"categoryId":7');
  });

  test('collapses and restores desktop sidebar while persisting preference', async () => {
    renderShell();
    await waitFor(() => expect(screen.getByTestId('active-tab')).toHaveTextContent('stream'));

    fireEvent.click(screen.getByRole('button', { name: '收起侧栏' }));
    expect(localStorage.getItem('ledger_sidebar_collapsed')).toBe('1');
    expect(screen.getByRole('button', { name: '展开侧栏' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '展开侧栏' }));
    expect(localStorage.getItem('ledger_sidebar_collapsed')).toBe('0');
  });

  test('preserves mobile PageHeader title on mount and tab switch while falling back per tab', async () => {
    const prevWidth = window.innerWidth;
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 390 });
    try {
      const { container } = renderShell();
      await waitFor(() =>
        expect(screen.getByRole('heading', { name: '账目流水' })).toBeInTheDocument()
      );

      const scroller = container.querySelector('.mobile-scroll-viewport') as HTMLDivElement | null;
      expect(scroller).toBeInTheDocument();
      if (scroller) {
        scroller.scrollTop = 120;
        expect(scroller.scrollTop).toBe(120);
      }

      fireEvent.click(screen.getAllByRole('button', { name: '订阅' })[0]);
      expect(await screen.findByRole('heading', { name: '订阅开支' })).toBeInTheDocument();
      if (scroller) {
        expect(scroller.scrollTop).toBe(0);
      }

      fireEvent.click(screen.getAllByRole('button', { name: '统计' })[0]);
      expect(await screen.findByRole('heading', { name: '统计' })).toBeInTheDocument();
    } finally {
      Object.defineProperty(window, 'innerWidth', { configurable: true, value: prevWidth });
    }
  });
});
