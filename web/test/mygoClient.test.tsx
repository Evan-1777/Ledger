import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { isMyGoPlatform, isNativePlatform } from '../src/native/platform';
import {
  applyMyGoPlatformDataset,
  DEFAULT_MOBILE_SETTINGS,
  mygoBridge,
} from '../src/native/mygo';
import type { MobileSyncStatus } from '../src/native/mygo';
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
  app_version: '1.1.0beta1',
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

describe('MyGo Android native bridge and client settings', () => {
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
    expect(isNativePlatform()).toBe(true);
    applyMyGoPlatformDataset();
    expect(document.documentElement.dataset.platform).toBe('mygo');

    delete document.documentElement.dataset.platform;
    delete (window as unknown as { mygo?: unknown }).mygo;
    expect(isMyGoPlatform()).toBe(false);
    applyMyGoPlatformDataset();
    expect(document.documentElement.dataset.platform).toBeUndefined();
  });

  it('routes bridge status and settings calls through window.mygo.call', async () => {
    const st = await mygoBridge.getStatus();
    expect(st.platform).toBe('mygo-android');
    expect(mockCall).toHaveBeenCalledWith('MobileBridge.GetStatus');
  });

  it('renders sync overview, outbox queue, and updates Android-specific settings', async () => {
    render(
      <MobileClientProvider>
        <MobileClientSettings />
      </MobileClientProvider>
    );

    await waitFor(() => {
      expect(screen.getByText('待同步 1 项')).toBeInTheDocument();
    });
    expect(screen.getByText('局域网明文连接')).toBeInTheDocument();
    expect(screen.getByText('离线变更队列 (1)')).toBeInTheDocument();
    expect(screen.getByText('新增账单')).toBeInTheDocument();

    // Toggle Wi-Fi only sync
    const wifiSwitch = screen.getByRole('switch', { name: '仅在 Wi-Fi 下自动同步' });
    fireEvent.click(wifiSwitch);
    await waitFor(() => {
      expect(mockCall).toHaveBeenCalledWith(
        'MobileBridge.UpdateSettings',
        expect.objectContaining({ wifi_only_sync: true })
      );
    });

    // Toggle compact mobile density and verify DOM attribute updates
    const compactSwitch = screen.getByRole('switch', { name: '紧凑流水列表' });
    fireEvent.click(compactSwitch);
    await waitFor(() => {
      expect(document.documentElement.dataset.compactMobile).toBe('true');
    });

    // Trigger manual sync
    fireEvent.click(screen.getByRole('button', { name: '立即同步' }));
    await waitFor(() => {
      expect(mockCall).toHaveBeenCalledWith('MobileBridge.SyncNow', false);
    });

    // Trigger connection ping
    fireEvent.click(screen.getByRole('button', { name: '测速' }));
    await waitFor(() => {
      expect(screen.getByText('最近检测：连通 · 14 ms')).toBeInTheDocument();
    });
  });
});
