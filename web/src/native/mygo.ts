interface MyGoWindow extends Window {
  __mygo?: { runtime?: MyGoRuntime };
  mygo?: MyGoRuntime;
  __LEDGER_MYGO_PREVIEW__?: boolean;
}

export function isMyGoPlatform(): boolean {
  if (typeof window === 'undefined') return false;
  const w = window as MyGoWindow;
  if (w.__mygo || typeof w.mygo?.call === 'function') {
    return true;
  }
  if (w.__LEDGER_MYGO_PREVIEW__) {
    return true;
  }
  try {
    return new URLSearchParams(window.location.search).get('mobile_preview') === '1';
  } catch {
    return false;
  }
}

export function applyMyGoPlatformDataset(): void {
  if (typeof document === 'undefined') return;
  if (isMyGoPlatform()) {
    document.documentElement.dataset.platform = 'mygo';
  }
}

export type OverlayScrimMode = 'none' | 'top' | 'both';

export type DefaultEntryType = 'expense' | 'income' | 'transfer' | 'repayment';

export interface MobileClientSettings {
  auto_sync: boolean;
  sync_interval_minutes: number;
  wifi_only_sync: boolean;
  sync_on_launch: boolean;
  sync_on_resume: boolean;
  haptics_enabled: boolean;
  default_entry_type: DefaultEntryType;
  default_payment_method_id: number;
  compact_density: boolean;
  show_sync_badge: boolean;
}

export const DEFAULT_MOBILE_SETTINGS: MobileClientSettings = {
  auto_sync: true,
  sync_interval_minutes: 15,
  wifi_only_sync: false,
  sync_on_launch: true,
  sync_on_resume: true,
  haptics_enabled: true,
  default_entry_type: 'expense',
  default_payment_method_id: 0,
  compact_density: false,
  show_sync_badge: true,
};

export interface MobileConnectionTestResult {
  ok: boolean;
  url: string;
  insecure_local: boolean;
  latency_ms: number;
  db_status: string;
}

export interface MobileSyncStatus {
  platform: string;
  app_version: string;
  connected: boolean;
  session_expired?: boolean;
  server_url: string;
  insecure_local: boolean;
  online: boolean;
  metered: boolean;
  syncing: boolean;
  local_revision: number;
  remote_revision: number;
  pending_ops: number;
  failed_ops: number;
  last_sync_at: string;
  last_sync_error: string;
  db_size_bytes: number;
  transaction_rows: number;
}

export interface MobileOutboxItem {
  op_id: string;
  seq: number;
  method: string;
  path: string;
  body: string;
  local_id: number;
  status: 'pending' | 'failed';
  last_error: string;
  created_at: string;
  updated_at: string;
}

export interface MobileSyncLogEntry {
  id: number;
  trigger: string;
  pushed: number;
  pulled: boolean;
  status: 'ok' | 'skipped' | 'error';
  message: string;
  created_at: string;
}

interface MyGoRuntime {
  call: (method: string, ...args: unknown[]) => Promise<unknown>;
  on: <T = unknown>(event: string, listener: (payload: T) => void) => () => void;
}

function getMyGoRuntime(): MyGoRuntime | null {
  if (typeof window === 'undefined') return null;
  const w = window as Window & {
    __mygo?: { runtime?: MyGoRuntime };
    mygo?: MyGoRuntime;
  };
  const rt = w.__mygo?.runtime ?? w.mygo;
  if (rt && typeof rt.call === 'function') {
    return rt;
  }
  return null;
}

async function fetchMobileAPI<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    ...init,
    headers: {
      Accept: 'application/json',
      ...(init?.body ? { 'Content-Type': 'application/json' } : {}),
      ...(init?.headers ?? {}),
    },
  });
  const text = await res.text();
  let parsed: unknown;
  try {
    parsed = text ? JSON.parse(text) : null;
  } catch {
    parsed = null;
  }
  if (!res.ok) {
    const errMsg =
      parsed && typeof parsed === 'object' && 'error' in parsed && typeof (parsed as { error?: unknown }).error === 'string'
        ? (parsed as { error: string }).error
        : `请求失败 (${res.status})`;
    throw new Error(errMsg);
  }
  return parsed as T;
}

export const mygoBridge = {
  isAvailable(): boolean {
    return isMyGoPlatform();
  },

  async getStatus(): Promise<MobileSyncStatus> {
    const rt = getMyGoRuntime();
    if (rt) return (await rt.call('MobileBridge.GetStatus')) as MobileSyncStatus;
    return fetchMobileAPI<MobileSyncStatus>('/api/mobile/status');
  },

  async getSettings(): Promise<MobileClientSettings> {
    const rt = getMyGoRuntime();
    if (rt) return (await rt.call('MobileBridge.GetSettings')) as MobileClientSettings;
    return fetchMobileAPI<MobileClientSettings>('/api/mobile/settings');
  },

  async updateSettings(next: MobileClientSettings): Promise<MobileClientSettings> {
    const rt = getMyGoRuntime();
    if (rt) return (await rt.call('MobileBridge.UpdateSettings', next)) as MobileClientSettings;
    return fetchMobileAPI<MobileClientSettings>('/api/mobile/settings', {
      method: 'PUT',
      body: JSON.stringify(next),
    });
  },

  async connectServer(serverUrl: string, password: string): Promise<MobileSyncStatus> {
    const rt = getMyGoRuntime();
    if (rt) return (await rt.call('MobileBridge.ConnectServer', serverUrl, password)) as MobileSyncStatus;
    return fetchMobileAPI<MobileSyncStatus>('/api/mobile/connect', {
      method: 'POST',
      body: JSON.stringify({ server_url: serverUrl, password }),
    });
  },

  async disconnectServer(): Promise<MobileSyncStatus> {
    const rt = getMyGoRuntime();
    if (rt) return (await rt.call('MobileBridge.DisconnectServer')) as MobileSyncStatus;
    return fetchMobileAPI<MobileSyncStatus>('/api/mobile/disconnect', { method: 'POST' });
  },

  async syncNow(forcePull = false): Promise<MobileSyncStatus> {
    const rt = getMyGoRuntime();
    if (rt) return (await rt.call('MobileBridge.SyncNow', forcePull)) as MobileSyncStatus;
    return fetchMobileAPI<MobileSyncStatus>('/api/mobile/sync', {
      method: 'POST',
      body: JSON.stringify({ force_pull: forcePull }),
    });
  },

  async getOutbox(): Promise<MobileOutboxItem[]> {
    const rt = getMyGoRuntime();
    if (rt) return (await rt.call('MobileBridge.GetOutbox')) as MobileOutboxItem[];
    return fetchMobileAPI<MobileOutboxItem[]>('/api/mobile/outbox');
  },

  async retryFailedOps(): Promise<MobileSyncStatus> {
    const rt = getMyGoRuntime();
    if (rt) return (await rt.call('MobileBridge.RetryFailedOps')) as MobileSyncStatus;
    return fetchMobileAPI<MobileSyncStatus>('/api/mobile/outbox/retry', { method: 'POST' });
  },

  async discardOp(opId: string): Promise<MobileSyncStatus> {
    const rt = getMyGoRuntime();
    if (rt) return (await rt.call('MobileBridge.DiscardOp', opId)) as MobileSyncStatus;
    return fetchMobileAPI<MobileSyncStatus>(`/api/mobile/outbox/${encodeURIComponent(opId)}`, {
      method: 'DELETE',
    });
  },

  async getSyncLogs(): Promise<MobileSyncLogEntry[]> {
    const rt = getMyGoRuntime();
    if (rt) return (await rt.call('MobileBridge.GetSyncLogs')) as MobileSyncLogEntry[];
    return fetchMobileAPI<MobileSyncLogEntry[]>('/api/mobile/logs');
  },

  async clearSyncLogs(): Promise<void> {
    const rt = getMyGoRuntime();
    if (rt) {
      await rt.call('MobileBridge.ClearSyncLogs');
      return;
    }
    await fetchMobileAPI('/api/mobile/logs', { method: 'DELETE' });
  },

  async testConnection(serverUrl = ''): Promise<MobileConnectionTestResult> {
    const rt = getMyGoRuntime();
    if (rt) {
      return (await rt.call('MobileBridge.TestConnection', serverUrl)) as MobileConnectionTestResult;
    }
    return fetchMobileAPI<MobileConnectionTestResult>('/api/mobile/ping', {
      method: 'POST',
      body: JSON.stringify({ server_url: serverUrl }),
    });
  },

  async exportLocalBackup(): Promise<string> {
    const rt = getMyGoRuntime();
    if (rt) {
      return (await rt.call('MobileBridge.ExportLocalBackup')) as string;
    }
    const res = await fetch('/api/mobile/backup.json', {
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) {
      throw new Error(`导出本地备份失败 (${res.status})`);
    }
    return res.text();
  },

  async shareLocalBackup(): Promise<boolean> {
    const rt = getMyGoRuntime();
    if (!rt) return false;
    await rt.call('MobileBridge.ShareLocalBackup');
    return true;
  },

  async shareExport(kind: 'csv' | 'json' | 'db'): Promise<boolean> {
    const rt = getMyGoRuntime();
    if (!rt) return false;
    await rt.call('MobileBridge.ShareExport', kind);
    return true;
  },

  impactLight(): void {
    const rt = getMyGoRuntime();
    if (rt) {
      void rt.call('MobileBridge.ImpactLight').catch(() => {});
    }
  },

  impactSelection(): void {
    const rt = getMyGoRuntime();
    if (rt) {
      void rt.call('MobileBridge.ImpactSelection').catch(() => {});
    }
  },

  impactSuccess(): void {
    const rt = getMyGoRuntime();
    if (rt) {
      void rt.call('MobileBridge.ImpactSuccess').catch(() => {});
    }
  },

  impactError(): void {
    const rt = getMyGoRuntime();
    if (rt) {
      void rt.call('MobileBridge.ImpactError').catch(() => {});
    }
  },

  setStatusBar(theme: 'light' | 'dark', scrim: OverlayScrimMode = 'none'): void {
    const rt = getMyGoRuntime();
    if (rt) {
      void rt.call('MobileBridge.SetStatusBar', theme, scrim).catch(() => {});
    }
  },

  onEvent<T = unknown>(name: string, listener: (payload: T) => void): () => void {
    const rt = getMyGoRuntime();
    if (rt && typeof rt.on === 'function') {
      return rt.on<T>(name, listener);
    }
    return () => {};
  },
};
