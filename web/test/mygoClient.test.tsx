import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import {
  applyMyGoPlatformDataset,
  DEFAULT_MOBILE_SETTINGS,
  isMyGoPlatform,
  mygoBridge,
} from '../src/native/mygo';
import type { MobileSyncStatus } from '../src/native/mygo';
import { OverlayStackProvider } from '../src/components/OverlayStack';
import { MobileClientProvider } from '../src/state/MobileClientContext';
import { MobileClientSettings } from '../src/components/MobileClientSettings';

const mockShowToast = vi.fn();
const mockRefresh = vi.fn().mockResolvedValue(undefined);

vi.mock('../src/state/LedgerContext', () => ({
  useLedger: () => ({
    paymentMethods: [
      { id: 1, name: '微信支付', type: 'asset', sort_order: 1, initial_balance: 0, credit_limit: 0 },
      { id: 2, name: '支付宝', type: 'asset', sort_order: 2, initial_balance: 0, credit_limit: 0 },
    ],
    showToast: mockShowToast,
    refreshConfig: mockRefresh,
    refreshTransactions: mockRefresh,
    refreshStatsSummary: mockRefresh,
    refreshRangeStats: mockRefresh,
    refreshSubscriptions: mockRefresh,
    refreshTemplates: mockRefresh,
    refreshExchangeRate: mockRefresh,
  }),
}));

const sampleStatus: MobileSyncStatus = {
  platform: 'mygo-android',
  app_version: '1.1.0beta2',
  connected: true,
  server_url: 'http://192.168.1.10:8080',
  insecure_local: true,
  online: true,
  metered: false,
  syncing: false,
  local_revision: 4,
  remote_revision: 4,
  pending_ops: 1,
  failed_ops: 0,
  last_sync_at: '2026-12-29T02:55:00Z',
  last_sync_error: '',
  db_size_bytes: 204800,
  transaction_rows: 42,
};

describe('MyGo Android native bridge and redesigned client settings', () => {
  const mockCall = vi.fn();
  const mockOn = vi.fn(() => () => {});

  beforeEach(() => {
    mockCall.mockReset();
    mockOn.mockReset().mockReturnValue(() => {});
    mockShowToast.mockReset();
    mockRefresh.mockClear();

    (window as unknown as { mygo?: unknown }).mygo = {
      call: mockCall,
      on: mockOn,
    };

    mockCall.mockImplementation(async (method: string, ...args: unknown[]) => {
      switch (method) {
        case 'MobileBridge.GetStatus':
          return sampleStatus;
        case 'MobileBridge.GetSettings':
          return DEFAULT_MOBILE_SETTINGS;
        case 'MobileBridge.GetOutbox':
          return [
            {
              op_id: 'op-1',
              seq: 1,
              method: 'POST',
              path: '/api/transactions',
              body: '{}',
              local_id: 10,
              status: 'pending',
              last_error: '',
              created_at: '2026-12-29T02:55:00Z',
              updated_at: '2026-12-29T02:55:00Z',
            },
          ];
        case 'MobileBridge.GetSyncLogs':
          return [
            {
              id: 1,
              trigger: 'manual',
              pushed: 1,
              pulled: true,
              status: 'ok',
              message: '推送 1 条，拉取版本 r4',
              created_at: '2026-12-29T02:55:00Z',
            },
          ];
        case 'MobileBridge.UpdateSettings':
          return args[0];
        case 'MobileBridge.SyncNow':
          return { ...sampleStatus, pending_ops: 0 };
        case 'MobileBridge.DiscardOp':
          return { ...sampleStatus, pending_ops: 0 };
        case 'MobileBridge.TestConnection':
          return {
            ok: true,
            url: sampleStatus.server_url,
            insecure_local: true,
            latency_ms: 14,
            db_status: 'connected',
          };
        case 'MobileBridge.ExportLocalBackup':
          return '{"revision":4,"transactions":[]}';
        case 'MobileBridge.ShareLocalBackup':
          return null;
        default:
          return null;
      }
    });
  });

  afterEach(() => {
    delete (window as unknown as { mygo?: unknown }).mygo;
    delete document.documentElement.dataset.compactMobile;
    delete document.documentElement.dataset.platform;
  });

  it('detects MyGo runtime cleanly and stamps data-platform only on MyGo', () => {
    expect(isMyGoPlatform()).toBe(true);
    applyMyGoPlatformDataset();
    expect(document.documentElement.dataset.platform).toBe('mygo');

    delete document.documentElement.dataset.platform;
    delete (window as unknown as { mygo?: unknown }).mygo;
    expect(isMyGoPlatform()).toBe(false);
    applyMyGoPlatformDataset();
    expect(document.documentElement.dataset.platform).toBeUndefined();
  });

  it('routes bridge status, haptics, and share backup calls through window.mygo.call', async () => {
    const st = await mygoBridge.getStatus();
    expect(st.platform).toBe('mygo-android');
    expect(mockCall).toHaveBeenCalledWith('MobileBridge.GetStatus');

    mygoBridge.impactSuccess();
    expect(mockCall).toHaveBeenCalledWith('MobileBridge.ImpactSuccess');

    const shared = await mygoBridge.shareLocalBackup();
    expect(shared).toBe(true);
    expect(mockCall).toHaveBeenCalledWith('MobileBridge.ShareLocalBackup');
  });

  it('renders grouped MyGo client settings and updates sync & UX preferences via sub-sheets', async () => {
    render(
      <OverlayStackProvider>
        <MobileClientProvider>
          <MobileClientSettings />
        </MobileClientProvider>
      </OverlayStackProvider>
    );

    await waitFor(() => {
      expect(screen.getByText('已绑定同步服务器')).toBeInTheDocument();
    });
    expect(screen.getByText('局域网')).toBeInTheDocument();
    expect(screen.getByText('待同步 1')).toBeInTheDocument();

    // Open sync sheet and test connection + toggle Wi-Fi only
    fireEvent.click(screen.getByRole('button', { name: /云端服务器与同步/ }));
    await waitFor(() => {
      expect(screen.getByRole('button', { name: '测速' })).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: '测速' }));
    await waitFor(() => {
      expect(screen.getByText(/延迟 14ms/)).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('switch', { name: '仅在 Wi-Fi 下自动同步' }));
    await waitFor(() => {
      expect(mockCall).toHaveBeenCalledWith(
        'MobileBridge.UpdateSettings',
        expect.objectContaining({ wifi_only_sync: true })
      );
    });

    fireEvent.click(screen.getByRole('button', { name: '立即同步' }));
    await waitFor(() => {
      expect(mockCall).toHaveBeenCalledWith('MobileBridge.SyncNow', false);
    });

    // Close sync sheet and open UX sheet to toggle compact density
    fireEvent.click(screen.getByRole('button', { name: '关闭' }));
    fireEvent.click(screen.getByRole('button', { name: /记账偏好与触觉/ }));
    await waitFor(() => {
      expect(screen.getByRole('switch', { name: /紧凑流水密度/ })).toBeInTheDocument();
    });
    fireEvent.click(screen.getByRole('switch', { name: /紧凑流水密度/ }));
    await waitFor(() => {
      expect(document.documentElement.dataset.compactMobile).toBe('true');
    });
  });

  it('shows inline re-login only when session is expired and reconnects without disconnecting', async () => {
    const expiredStatus: MobileSyncStatus = {
      ...sampleStatus,
      session_expired: true,
      last_sync_error: '云端会话已过期，请重新验证密码以恢复同步',
    };

    let currentStatus = sampleStatus;
    mockCall.mockImplementation(async (method: string, ...args: unknown[]) => {
      switch (method) {
        case 'MobileBridge.GetStatus':
          return currentStatus;
        case 'MobileBridge.GetSettings':
          return DEFAULT_MOBILE_SETTINGS;
        case 'MobileBridge.GetOutbox':
          return [];
        case 'MobileBridge.GetSyncLogs':
          return [];
        case 'MobileBridge.ConnectServer':
          currentStatus = { ...sampleStatus, session_expired: false, last_sync_error: '', pending_ops: 0 };
          return currentStatus;
        default:
          return args[0] ?? null;
      }
    });

    // Healthy connected state omits inline re-login form.
    const { unmount } = render(
      <OverlayStackProvider>
        <MobileClientProvider>
          <MobileClientSettings />
        </MobileClientProvider>
      </OverlayStackProvider>
    );
    await waitFor(() => {
      expect(screen.getByText('已绑定同步服务器')).toBeInTheDocument();
    });
    fireEvent.click(screen.getByRole('button', { name: /云端服务器与同步/ }));
    await waitFor(() => {
      expect(screen.getByRole('button', { name: '立即同步' })).toBeInTheDocument();
    });
    expect(screen.queryByRole('button', { name: '重新登录' })).not.toBeInTheDocument();
    unmount();

    // Expired state renders danger summary, reconnect CTA, and inline password re-auth form.
    currentStatus = expiredStatus;
    render(
      <OverlayStackProvider>
        <MobileClientProvider>
          <MobileClientSettings />
        </MobileClientProvider>
      </OverlayStackProvider>
    );
    await waitFor(() => {
      expect(screen.getByText('会话已过期')).toBeInTheDocument();
    });
    fireEvent.click(screen.getByRole('button', { name: '重连' }));
    const passInput = await screen.findByPlaceholderText('输入管理密码重新验证');
    fireEvent.change(passInput, { target: { value: 'new-pass-123' } });
    fireEvent.click(screen.getByRole('button', { name: '重新登录' }));

    await waitFor(() => {
      expect(mockCall).toHaveBeenCalledWith(
        'MobileBridge.ConnectServer',
        sampleStatus.server_url,
        'new-pass-123'
      );
    });
    expect(mockCall).not.toHaveBeenCalledWith('MobileBridge.DisconnectServer');
  });
});
