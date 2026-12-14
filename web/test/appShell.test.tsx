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
import { ConfirmDialog, SheetDialog } from '../src/components/primitives';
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

describe('AppShell navigation, shortcuts, and Android backButton arbitration', () => {
  beforeEach(() => {
    resetHttpRuntimeCache();
    localStorage.clear();
    localStorage.setItem('ledger_token', 'tok-shell');
    backButtonHandler = null;

    vi.spyOn(api, 'checkAuth').mockResolvedValue(true);
    vi.spyOn(api, 'getCategories').mockResolvedValue([]);
    vi.spyOn(api, 'getPaymentMethods').mockResolvedValue([]);
    vi.spyOn(api, 'getTransactions').mockResolvedValue([]);
    vi.spyOn(api, 'getTransactionsWindow').mockResolvedValue(transactionWindow());
    vi.spyOn(api, 'getExchangeRate').mockResolvedValue(defaultRate);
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

  test('hides mobile floating record button on subscriptions tab and restores on other tabs', async () => {
    renderShell();
    await waitFor(() => expect(screen.getByTestId('active-tab')).toHaveTextContent('stream'));

    expect(screen.getByTestId('mobile-record-fab')).toBeInTheDocument();

    // Switch to subscriptions -> FAB hidden
    const subButtons = screen.getAllByRole('button', { name: '订阅' });
    fireEvent.click(subButtons[0]);
    expect(screen.getByTestId('active-tab')).toHaveTextContent('subscriptions');
    expect(screen.queryByTestId('mobile-record-fab')).not.toBeInTheDocument();

    // Switch to settings -> FAB stays hidden so bottom logout & forms are never covered
    const settingsButtons = screen.getAllByRole('button', { name: '设置' });
    fireEvent.click(settingsButtons[0]);
    expect(screen.getByTestId('active-tab')).toHaveTextContent('settings');
    expect(screen.queryByTestId('mobile-record-fab')).not.toBeInTheDocument();

    // Switch to assets -> FAB returns
    const assetsButtons = screen.getAllByRole('button', { name: '资产' });
    fireEvent.click(assetsButtons[0]);
    expect(screen.getByTestId('mobile-record-fab')).toBeInTheDocument();
  });

  test('navigateToStreamWithFilter updates transactionQuery and switches to stream tab', async () => {
    renderShell();
    await waitFor(() => expect(screen.getByTestId('active-tab')).toHaveTextContent('stream'));

    const statsButtons = screen.getAllByRole('button', { name: '统计' });
    fireEvent.click(statsButtons[0]);
    expect(screen.getByTestId('active-tab')).toHaveTextContent('stats');

    fireEvent.click(screen.getByText('drill-to-stream'));
    expect(screen.getByTestId('active-tab')).toHaveTextContent('stream');
    expect(screen.getByTestId('tx-query')).toHaveTextContent('"type":"expense","categoryId":7');
  });

  test('desktop N shortcut opens record sheet and is suppressed while an overlay is open', async () => {
    renderShell();
    await waitFor(() => expect(screen.getByTestId('active-tab')).toHaveTextContent('stream'));

    fireEvent.keyDown(window, { key: 'n' });
    expect(screen.getByText('record-form-body')).toBeInTheDocument();

    // Close record sheet, open settings drawer, verify N does NOT open record sheet
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByText('record-form-body')).not.toBeInTheDocument();

    fireEvent.click(screen.getAllByRole('button', { name: '设置' })[0]);
    fireEvent.click(screen.getByText('open-drawer'));
    expect(screen.getByText('open-confirm')).toBeInTheDocument();

    fireEvent.keyDown(window, { key: 'N' });
    expect(screen.queryByText('record-form-body')).not.toBeInTheDocument();
  });

  test('Android backButton follows 4-level arbitration: ConfirmDialog -> Drawer -> Stream -> exitApp', async () => {
    const exitSpy = vi.mocked(lifecycle.exitApp);
    renderShell();
    await waitFor(() => expect(screen.getByTestId('active-tab')).toHaveTextContent('stream'));

    // Go to settings -> open drawer -> open confirm dialog
    fireEvent.click(screen.getAllByRole('button', { name: '设置' })[0]);
    fireEvent.click(screen.getByText('open-drawer'));
    fireEvent.click(screen.getByText('open-confirm'));
    expect(screen.getByRole('alertdialog')).toBeInTheDocument();

    // Back #1: closes ConfirmDialog
    act(() => backButtonHandler?.());
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(screen.getByText('open-confirm')).toBeInTheDocument();
    expect(exitSpy).not.toHaveBeenCalled();

    // Back #2: closes Drawer
    act(() => backButtonHandler?.());
    expect(screen.queryByText('open-confirm')).not.toBeInTheDocument();
    expect(screen.getByTestId('active-tab')).toHaveTextContent('settings');
    expect(exitSpy).not.toHaveBeenCalled();

    // Back #3: returns from settings to stream
    act(() => backButtonHandler?.());
    expect(screen.getByTestId('active-tab')).toHaveTextContent('stream');
    expect(exitSpy).not.toHaveBeenCalled();

    // Back #4: exits app from stream with empty overlay stack
    act(() => backButtonHandler?.());
    expect(exitSpy).toHaveBeenCalledTimes(1);
  });

  test('unified topbar switches to glass state after scrolling past 36px', async () => {
    renderShell();
    await waitFor(() => expect(screen.getByTestId('active-tab')).toHaveTextContent('stream'));

    const topbar = document.querySelector('.shell-topbar');
    expect(topbar).not.toBeNull();
    expect(topbar).toHaveAttribute('data-scrolled', 'false');
    expect(screen.queryByTestId('mobile-safe-top-guard')).not.toBeInTheDocument();

    Object.defineProperty(window, 'scrollY', { value: 80, configurable: true });
    fireEvent.scroll(window);
    await waitFor(() => expect(topbar).toHaveAttribute('data-scrolled', 'true'));

    Object.defineProperty(window, 'scrollY', { value: 0, configurable: true });
    fireEvent.scroll(window);
    await waitFor(() => expect(topbar).toHaveAttribute('data-scrolled', 'false'));
  });

  test('mobile dock renders 5 icon-only items with aria labels, sliding indicator and haptics', async () => {
    const hapticSpy = vi.spyOn(lifecycle, 'impactLight').mockImplementation(() => {});
    renderShell();
    await waitFor(() => expect(screen.getByTestId('active-tab')).toHaveTextContent('stream'));

    const dock = document.querySelector('.shell-dock');
    expect(dock).not.toBeNull();
    const dockButtons = Array.from(dock!.querySelectorAll('button'));
    expect(dockButtons).toHaveLength(5);
    expect(dockButtons.map((b) => b.getAttribute('aria-label'))).toEqual([
      '流水',
      '统计',
      '订阅',
      '资产',
      '设置',
    ]);
    for (const btn of dockButtons) {
      expect(btn.textContent?.trim() ?? '').toBe('');
      expect(btn.querySelectorAll('svg')).toHaveLength(1);
    }
    expect(dockButtons[0]).toHaveAttribute('aria-current', 'page');

    const indicator = document.querySelector('.shell-dock-indicator') as HTMLElement;
    expect(indicator.style.transform).toBe('translateX(0%)');

    fireEvent.click(dockButtons[1]);
    await waitFor(() => expect(screen.getByTestId('active-tab')).toHaveTextContent('stats'));
    expect(indicator.style.transform).toBe('translateX(100%)');
    expect(dockButtons[1]).toHaveAttribute('aria-current', 'page');
    expect(hapticSpy).toHaveBeenCalled();
  });
});
