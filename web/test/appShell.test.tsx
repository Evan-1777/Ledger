import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { OverlayStackProvider } from '../src/components/OverlayStack';
import { AppShell, SettingsTriggerButton, useAppShell } from '../src/components/AppShell';
import type { NavTab } from '../src/components/AppShell';
import { ConfirmDialog, FittedSheet, MobileHeader } from '../src/components/primitives';
import { lifecycle } from '../src/native/lifecycle';
import { useLedger } from '../src/state/LedgerContext';
import { useState } from 'react';

vi.mock('../src/state/LedgerContext', () => ({
  useLedger: vi.fn(),
}));

describe('Mobile-only AppShell & Back-Button Arbitration', () => {
  let backCallback: (() => void) | null = null;
  const mockSetTxQuery = vi.fn();
  const mockDismissToast = vi.fn();
  const mockRefreshExchangeRate = vi.fn().mockResolvedValue(undefined);
  const mockExitApp = vi.fn();

  beforeEach(() => {
    backCallback = null;
    mockSetTxQuery.mockReset();
    mockDismissToast.mockReset();
    mockRefreshExchangeRate.mockClear();
    mockExitApp.mockReset();

    vi.mocked(useLedger).mockReturnValue({
      toasts: [],
      dismissToast: mockDismissToast,
      setTransactionQuery: mockSetTxQuery,
      refreshExchangeRate: mockRefreshExchangeRate,
    } as unknown as ReturnType<typeof useLedger>);

    vi.spyOn(lifecycle, 'onBackButton').mockImplementation((cb) => {
      backCallback = cb;
      return () => {
        backCallback = null;
      };
    });
    vi.spyOn(lifecycle, 'exitApp').mockImplementation(mockExitApp);
    vi.spyOn(lifecycle, 'bindKeyboardInset').mockImplementation(() => () => {});
    vi.spyOn(lifecycle, 'onForegroundResume').mockImplementation(() => () => {});
    vi.spyOn(lifecycle, 'impactLight').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('switches 4 main tabs + central entry dock, opens independent Settings, and arbitrates back button', async () => {
    const user = userEvent.setup();
    const TestPage = ({ tab }: { tab: NavTab }) => {
      const { openCreateRecord, jumpToStream, closeSettings } = useAppShell();
      const [sheetOpen, setSheetOpen] = useState(false);
      const [confirmOpen, setConfirmOpen] = useState(false);
      return (
        <div>
          <MobileHeader
            title={`页面:${tab}`}
            actions={
              tab === 'settings' ? (
                <button type="button" onClick={closeSettings}>
                  返回来源页
                </button>
              ) : (
                <SettingsTriggerButton />
              )
            }
          />
          <button type="button" onClick={() => setSheetOpen(true)}>
            打开抽屉
          </button>
          <button type="button" onClick={() => setConfirmOpen(true)}>
            打开确认
          </button>
          <button type="button" onClick={() => openCreateRecord({ type: 'income' })}>
            触发记账
          </button>
          <button type="button" onClick={() => jumpToStream({ type: 'expense', categoryId: 2 })}>
            跳流水
          </button>
          <FittedSheet open={sheetOpen} onClose={() => setSheetOpen(false)} title="测试抽屉">
            <span>抽屉内容</span>
          </FittedSheet>
          <ConfirmDialog
            open={confirmOpen}
            title="确认删除"
            description="确认删除测试项"
            onConfirm={() => setConfirmOpen(false)}
            onClose={() => setConfirmOpen(false)}
          />
        </div>
      );
    };

    const RecordHost = () => {
      const { recordSheetOpen, recordIntent, closeRecordSheet } = useAppShell();
      return recordSheetOpen ? (
        <div data-testid="record-host">
          <span>{recordIntent?.mode}</span>
          <button type="button" onClick={closeRecordSheet}>
            关闭记账
          </button>
        </div>
      ) : null;
    };

    render(
      <OverlayStackProvider>
        <AppShell
          renderPage={(tab) => <TestPage tab={tab} />}
          renderRecordHost={() => <RecordHost />}
        />
      </OverlayStackProvider>
    );

    expect(screen.getByTestId('mobile-app-frame')).toBeInTheDocument();
    const nav = screen.getByRole('navigation', { name: '主导航' });
    expect(nav.querySelectorAll('button')).toHaveLength(5);

    // Open record host via central dock '+' button
    await user.click(screen.getByRole('button', { name: '记一笔' }));
    expect(screen.getByTestId('record-host')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '关闭记账' }));
    expect(screen.queryByTestId('record-host')).not.toBeInTheDocument();

    // Switch to stats tab
    await user.click(screen.getByRole('button', { name: '统计' }));
    expect(screen.getByRole('heading', { name: '页面:stats' })).toBeInTheDocument();

    // Open Settings via topbar gear button -> Settings page mounts & hides dock
    await user.click(screen.getByRole('button', { name: '设置' }));
    expect(screen.getByTestId('settings-page-host')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: '页面:settings' })).toBeInTheDocument();

    // Hardware back from Settings returns to stats tab
    backCallback?.();
    await waitFor(() => {
      expect(screen.queryByTestId('settings-page-host')).not.toBeInTheDocument();
    });
    expect(screen.getByRole('heading', { name: '页面:stats' })).toBeInTheDocument();

    // Open overlay sheet, press hardware back -> closes sheet first
    await user.click(screen.getByRole('button', { name: '打开抽屉' }));
    expect(screen.getByText('抽屉内容')).toBeInTheDocument();
    backCallback?.();
    await waitFor(() => {
      expect(screen.queryByText('抽屉内容')).not.toBeInTheDocument();
    });
    expect(screen.getByRole('heading', { name: '页面:stats' })).toBeInTheDocument();

    // Press back on non-stream tab -> returns to stream
    backCallback?.();
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: '页面:stream' })).toBeInTheDocument();
    });

    // Press back on stream root -> exits app
    backCallback?.();
    expect(mockExitApp).toHaveBeenCalledTimes(1);

    // Jump to stream with query
    await user.click(screen.getByRole('button', { name: '跳流水' }));
    expect(mockSetTxQuery).toHaveBeenCalledWith({ type: 'expense', categoryId: 2 });
  });
});
