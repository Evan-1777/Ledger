import { useState } from 'react';
import type { FC, FormEvent } from 'react';
import {
  Activity,
  Cloud,
  CloudOff,
  Download,
  RefreshCw,
  Server,
  Sliders,
  Trash2,
  Wifi,
} from 'lucide-react';
import { Button, SegmentedControl } from '../ui';
import type { SegmentedOption } from '../ui';
import { mygoBridge } from '../native/mygo';
import type { DefaultEntryType } from '../native/mygo';
import { useLedger } from '../state/LedgerContext';
import { useMobileClient } from '../state/MobileClientContext';
import { downloadBlob } from '../lib/api';
import {
  ConfirmDialog,
  FittedSheet,
  SectionLabel,
  SettingRow,
  SwitchRow,
} from './primitives';

const ENTRY_TYPE_OPTIONS: readonly SegmentedOption<DefaultEntryType>[] = [
  { id: 'expense', label: '支出' },
  { id: 'income', label: '收入' },
  { id: 'transfer', label: '转账' },
  { id: 'repayment', label: '还款' },
];

const INTERVAL_OPTIONS = [5, 15, 30, 60] as const;

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatOutboxLabel(method: string, path: string): string {
  if (path.includes('/refund')) return method === 'DELETE' ? '撤销退款' : '账单退款';
  if (path.includes('/batch-delete')) return '批量删除账单';
  if (path.includes('/batch-update')) return '批量修改账单';
  if (path.startsWith('/api/transactions')) {
    if (method === 'POST') return '新增账单';
    if (method === 'PUT') return '更新账单';
    if (method === 'DELETE') return '删除账单';
  }
  if (path.includes('/record')) return '订阅入账';
  if (path.startsWith('/api/subscriptions')) return '变更订阅';
  if (path.startsWith('/api/subscription-groups')) return '变更订阅分组';
  if (path.includes('/calibrate')) return '账户余额校准';
  if (path.startsWith('/api/payment-methods')) return '变更支付账户';
  if (path.startsWith('/api/categories') || path.startsWith('/api/tags')) return '变更分类标签';
  if (path.startsWith('/api/budgets')) return '变更月度预算';
  if (path.startsWith('/api/templates')) return '变更记账模板';
  if (path.startsWith('/api/exchange-rate')) return '更新汇率';
  if (path.startsWith('/api/import')) return '导入账单';
  return '本地数据变更';
}

export const MobileClientSettings: FC = () => {
  const { paymentMethods, showToast } = useLedger();
  const {
    enabled,
    status,
    settings,
    outbox,
    logs,
    syncing,
    updateSettings,
    connectServer,
    disconnectServer,
    syncNow,
    retryFailedOps,
    discardOp,
    clearLogs,
    testConnection,
    exportLocalBackup,
  } = useMobileClient();

  const [syncSheetOpen, setSyncSheetOpen] = useState(false);
  const [uxSheetOpen, setUxSheetOpen] = useState(false);
  const [diagSheetOpen, setDiagSheetOpen] = useState(false);

  const [serverUrl, setServerUrl] = useState('');
  const [password, setPassword] = useState('');
  const [reconnectPassword, setReconnectPassword] = useState('');
  const [connecting, setConnecting] = useState(false);
  const [pinging, setPinging] = useState(false);
  const [pingMsg, setPingMsg] = useState<string | null>(null);
  const [confirmDisconnect, setConfirmDisconnect] = useState(false);
  const [exportingBackup, setExportingBackup] = useState(false);

  if (!enabled) return null;

  const connected = Boolean(status?.connected);
  const sessionExpired = Boolean(connected && status?.session_expired);
  const pendingCount = status?.pending_ops ?? 0;
  const failedCount = status?.failed_ops ?? 0;

  const openSyncSheet = () => {
    setServerUrl(status?.server_url ?? '');
    setPassword('');
    setReconnectPassword('');
    setPingMsg(null);
    setSyncSheetOpen(true);
  };

  const handlePing = async () => {
    const target = serverUrl.trim() || status?.server_url || '';
    if (!target) {
      showToast('error', '请先输入服务器地址');
      return;
    }
    setPinging(true);
    setPingMsg(null);
    try {
      const res = await testConnection(target);
      setPingMsg(
        res.ok
          ? `连接正常 · 延迟 ${res.latency_ms}ms${res.insecure_local ? '（局域网明文）' : ''}`
          : '服务器不可达'
      );
    } catch (err) {
      setPingMsg(err instanceof Error ? err.message : '测速失败');
    } finally {
      setPinging(false);
    }
  };

  const handleConnect = async (e: FormEvent) => {
    e.preventDefault();
    if (!serverUrl.trim() || !password.trim()) {
      showToast('error', '请填写服务器地址和管理员密码');
      return;
    }
    setConnecting(true);
    try {
      await connectServer(serverUrl.trim(), password.trim());
      setPassword('');
      showToast('success', '已连接服务器并完成同步');
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : '连接服务器失败');
    } finally {
      setConnecting(false);
    }
  };

  const handleReconnect = async (e: FormEvent) => {
    e.preventDefault();
    const targetUrl = status?.server_url ?? '';
    if (!targetUrl || !reconnectPassword.trim()) {
      showToast('error', '请输入管理员密码');
      return;
    }
    setConnecting(true);
    try {
      await connectServer(targetUrl, reconnectPassword.trim());
      setReconnectPassword('');
      showToast('success', '会话已恢复并完成同步');
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : '重新登录失败');
    } finally {
      setConnecting(false);
    }
  };

  const handleDisconnect = async () => {
    try {
      await disconnectServer();
      setConfirmDisconnect(false);
      showToast('success', '已解绑服务器，本地数据已保留');
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : '解绑失败');
    }
  };

  const handleSync = async (forcePull = false) => {
    try {
      const st = await syncNow(forcePull);
      if (st.last_sync_error) {
        showToast('error', st.last_sync_error);
      } else {
        showToast('success', forcePull ? '已从云端全量拉取' : '同步完成');
      }
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : '同步失败');
    }
  };

  const handleExportLocal = async () => {
    setExportingBackup(true);
    try {
      const sharedNatively = await mygoBridge.shareLocalBackup().catch(() => false);
      if (sharedNatively) {
        showToast('success', '已打开系统分享面板');
        return;
      }
      const jsonText = await exportLocalBackup();
      const blob = new Blob([jsonText], { type: 'application/json;charset=utf-8' });
      const filename = `ledger-local-backup-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}.json`;
      downloadBlob(blob, filename);
      showToast('success', `已导出 ${filename}`);
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : '导出本地备份失败');
    } finally {
      setExportingBackup(false);
    }
  };

  const syncSummaryText = connected
    ? sessionExpired
      ? '会话已过期'
      : failedCount > 0
        ? `失败 ${failedCount}`
        : pendingCount > 0
          ? `待同步 ${pendingCount}`
          : '已连接'
    : '仅本地';

  return (
    <section aria-label="安卓客户端">
      <SectionLabel title="安卓客户端" />

      {/* Live Sync Summary Banner */}
      <div className="surface-panel mb-2.5 flex items-center justify-between gap-3 px-4 py-3">
        <div className="flex items-center gap-3 min-w-0">
          <span
            aria-hidden="true"
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full"
            style={{
              background: connected
                ? sessionExpired || failedCount > 0
                  ? 'var(--ui-status-danger-bg)'
                  : 'var(--ui-status-success-bg)'
                : 'var(--ui-surface-panel)',
              color: connected
                ? sessionExpired || failedCount > 0
                  ? 'var(--ui-status-danger-fg)'
                  : 'var(--ui-status-success-fg)'
                : 'var(--ui-text-secondary)',
            }}
          >
            {connected && !sessionExpired ? <Cloud size={16} strokeWidth={1.7} /> : <CloudOff size={16} strokeWidth={1.7} />}
          </span>
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <span className="text-[14px] font-medium text-[var(--ui-text-primary)]">
                {connected ? '已绑定同步服务器' : '本地离线记账'}
              </span>
              {status?.insecure_local && (
                <span className="soft-tag" data-tone="warning">
                  局域网
                </span>
              )}
            </div>
            <div className="mt-0.5 truncate text-[12px] text-[var(--ui-text-muted)] tabular-nums">
              {status
                ? `${status.transaction_rows} 笔本地记录 · ${formatBytes(status.db_size_bytes)}`
                : '本地 SQLite 引擎运行中'}
            </div>
          </div>
        </div>

        {connected ? (
          sessionExpired ? (
            <Button variant="solid" size="sm" onClick={openSyncSheet}>
              重连
            </Button>
          ) : (
            <Button
              variant="subtle"
              size="sm"
              loading={syncing}
              onClick={() => void handleSync(false)}
            >
              <RefreshCw size={14} aria-hidden="true" />
              同步
            </Button>
          )
        ) : (
          <Button variant="solid" size="sm" onClick={openSyncSheet}>
            连接
          </Button>
        )}
      </div>

      {/* Sub-sheet Entries */}
      <div className="surface-group">
        <SettingRow
          icon={<Server size={15} />}
          label="云端服务器与同步"
          value={syncSummaryText}
          onClick={openSyncSheet}
        />
        <SettingRow
          icon={<Sliders size={15} />}
          label="记账偏好与触觉"
          value={settings.compact_density ? '紧凑' : '标准'}
          onClick={() => setUxSheetOpen(true)}
        />
        <SettingRow
          icon={<Activity size={15} />}
          label="离线队列与诊断日志"
          value={outbox.length > 0 ? `${outbox.length} 待处理` : `${logs.length} 条`}
          onClick={() => setDiagSheetOpen(true)}
        />
      </div>

      {/* Sheet 1: Cloud Server & Sync Settings */}
      <FittedSheet
        open={syncSheetOpen}
        onClose={() => setSyncSheetOpen(false)}
        title="云端服务器与同步"
        locked={connecting || syncing}
      >
        <div className="flex flex-col gap-4 pb-2">
          {connected ? (
            <div className="surface-panel flex flex-col gap-2.5 p-3.5">
              <div className="flex items-center justify-between gap-2 text-[13px]">
                <span className="text-[var(--ui-text-muted)]">当前服务器</span>
                <span className="truncate font-medium text-[var(--ui-text-primary)]">
                  {status?.server_url}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2 text-[12px] text-[var(--ui-text-muted)] tabular-nums">
                <span>本地版本 r{status?.local_revision ?? 0}</span>
                <span>云端版本 r{status?.remote_revision ?? 0}</span>
              </div>
              {status?.last_sync_error && (
                <p className="m-0 text-[12px] text-[var(--ui-status-danger-fg)]">
                  {status.last_sync_error}
                </p>
              )}
              {sessionExpired && (
                <form
                  onSubmit={(e) => void handleReconnect(e)}
                  className="flex flex-col gap-2 pt-1"
                >
                  <label
                    htmlFor="mobile-reconnect-password"
                    className="text-[12px] font-medium text-[var(--ui-text-muted)]"
                  >
                    管理员密码
                  </label>
                  <div className="flex items-center gap-2">
                    <input
                      id="mobile-reconnect-password"
                      type="password"
                      placeholder="输入管理密码重新验证"
                      value={reconnectPassword}
                      onChange={(e) => setReconnectPassword(e.target.value)}
                      className="mobile-input min-w-0 flex-1"
                    />
                    <Button type="submit" variant="solid" size="sm" loading={connecting} className="shrink-0">
                      重新登录
                    </Button>
                  </div>
                </form>
              )}
              <div className="flex flex-wrap gap-2 pt-1">
                <Button
                  variant={sessionExpired ? 'subtle' : 'solid'}
                  size="sm"
                  loading={syncing}
                  onClick={() => void handleSync(false)}
                >
                  立即同步
                </Button>
                <Button
                  variant="subtle"
                  size="sm"
                  loading={syncing}
                  onClick={() => void handleSync(true)}
                >
                  全量拉取
                </Button>
                <Button
                  variant="subtle"
                  size="sm"
                  loading={pinging}
                  onClick={() => void handlePing()}
                >
                  <Wifi size={14} aria-hidden="true" />
                  测速
                </Button>
                <Button
                  variant="danger"
                  size="sm"
                  onClick={() => setConfirmDisconnect(true)}
                >
                  解绑
                </Button>
              </div>
              {pingMsg && (
                <p className="m-0 text-[12px] text-[var(--ui-text-secondary)]">{pingMsg}</p>
              )}
            </div>
          ) : (
            <form onSubmit={(e) => void handleConnect(e)} className="flex flex-col gap-3">
              <div className="flex flex-col gap-1">
                <label className="text-[12px] font-medium text-[var(--ui-text-muted)]">
                  服务器地址
                </label>
                <input
                  type="url"
                  inputMode="url"
                  placeholder="https://ledger.example.com"
                  value={serverUrl}
                  onChange={(e) => setServerUrl(e.target.value)}
                  className="mobile-input"
                />
              </div>
              <div className="flex flex-col gap-1">
                <label className="text-[12px] font-medium text-[var(--ui-text-muted)]">
                  管理员密码
                </label>
                <input
                  type="password"
                  placeholder="输入 VPS 管理密码"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="mobile-input"
                />
              </div>
              {pingMsg && (
                <p className="m-0 text-[12px] text-[var(--ui-text-secondary)]">{pingMsg}</p>
              )}
              <div className="flex items-center justify-between gap-2">
                <Button
                  type="button"
                  variant="subtle"
                  size="sm"
                  loading={pinging}
                  onClick={() => void handlePing()}
                >
                  测试连通
                </Button>
                <Button type="submit" variant="solid" size="md" loading={connecting}>
                  连接并同步
                </Button>
              </div>
            </form>
          )}

          {/* Sync Policy Switches */}
          <div className="surface-group">
            <SwitchRow
              label="后台定时自动同步"
              checked={settings.auto_sync}
              onCheckedChange={(v) => void updateSettings({ auto_sync: v })}
            />
            {settings.auto_sync && (
              <div className="group-row-divider flex items-center justify-between gap-2 px-4 py-2.5">
                <span className="text-[13px] text-[var(--ui-text-secondary)]">同步间隔</span>
                <div className="flex items-center gap-1">
                  {INTERVAL_OPTIONS.map((min) => (
                    <button
                      key={min}
                      type="button"
                      data-active={settings.sync_interval_minutes === min ? 'true' : 'false'}
                      onClick={() => void updateSettings({ sync_interval_minutes: min })}
                      className="chip-pill !min-h-[26px] !px-2 !text-[12px] tabular-nums"
                    >
                      {min}分
                    </button>
                  ))}
                </div>
              </div>
            )}
            <SwitchRow
              label="仅在 Wi-Fi 下自动同步"
              checked={settings.wifi_only_sync}
              onCheckedChange={(v) => void updateSettings({ wifi_only_sync: v })}
            />
            <SwitchRow
              label="启动应用时同步"
              checked={settings.sync_on_launch}
              onCheckedChange={(v) => void updateSettings({ sync_on_launch: v })}
            />
            <SwitchRow
              label="切回前台时同步"
              checked={settings.sync_on_resume}
              onCheckedChange={(v) => void updateSettings({ sync_on_resume: v })}
            />
          </div>
        </div>
      </FittedSheet>

      {/* Sheet 2: Client UX & Defaults */}
      <FittedSheet
        open={uxSheetOpen}
        onClose={() => setUxSheetOpen(false)}
        title="记账偏好与触觉"
      >
        <div className="flex flex-col gap-4 pb-2">
          <div className="surface-group">
            <SwitchRow
              label="触觉反馈"
              description="切换页面、开关和记账时触发轻微震动"
              checked={settings.haptics_enabled}
              onCheckedChange={(v) => void updateSettings({ haptics_enabled: v })}
            />
            <SwitchRow
              label="紧凑流水密度"
              description="缩小流水行距以在单屏查看更多账单"
              checked={settings.compact_density}
              onCheckedChange={(v) => void updateSettings({ compact_density: v })}
            />
            <SwitchRow
              label="流水顶栏同步状态"
              checked={settings.show_sync_badge}
              onCheckedChange={(v) => void updateSettings({ show_sync_badge: v })}
            />
          </div>

          <div className="flex flex-col gap-1.5">
            <span className="text-[12px] font-medium text-[var(--ui-text-muted)]">
              默认记账类型
            </span>
            <SegmentedControl
              ariaLabel="默认记账类型"
              options={ENTRY_TYPE_OPTIONS}
              value={settings.default_entry_type}
              onValueChange={(v) => void updateSettings({ default_entry_type: v })}
              pageLevel
              size="sm"
            />
          </div>

          <div className="flex flex-col gap-1">
            <label className="text-[12px] font-medium text-[var(--ui-text-muted)]">
              默认支付账户
            </label>
            <select
              value={settings.default_payment_method_id}
              onChange={(e) =>
                void updateSettings({ default_payment_method_id: Number(e.target.value) })
              }
              className="mobile-select"
            >
              <option value={0}>自动使用首个账户</option>
              {paymentMethods.map((pm) => (
                <option key={pm.id} value={pm.id}>
                  {pm.name}
                </option>
              ))}
            </select>
          </div>
        </div>
      </FittedSheet>

      {/* Sheet 3: Offline Outbox & Sync Diagnostics */}
      <FittedSheet
        open={diagSheetOpen}
        onClose={() => setDiagSheetOpen(false)}
        title="离线队列与诊断日志"
      >
        <div className="flex flex-col gap-4 pb-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[12px] font-medium text-[var(--ui-text-muted)]">
              离线队列（{outbox.length} 项）
            </span>
            <div className="flex items-center gap-1.5">
              {failedCount > 0 && (
                <Button
                  variant="solid"
                  size="xs"
                  loading={syncing}
                  onClick={() => void retryFailedOps()}
                >
                  重试失败项
                </Button>
              )}
              <Button
                variant="subtle"
                size="xs"
                loading={exportingBackup}
                onClick={() => void handleExportLocal()}
              >
                <Download size={13} aria-hidden="true" />
                本地备份
              </Button>
            </div>
          </div>

          {outbox.length === 0 ? (
            <div className="surface-panel px-4 py-3 text-[13px] text-[var(--ui-text-muted)]">
              离线队列为空，所有本地变更均已同步
            </div>
          ) : (
            <div className="surface-group divide-y divide-[var(--ui-border-hairline)]">
              {outbox.map((item) => (
                <div key={item.op_id} className="flex items-center justify-between gap-2 px-4 py-2.5">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5 text-[13px] font-medium">
                      <span className="truncate">
                        {formatOutboxLabel(item.method, item.path)}
                      </span>
                      <span
                        className="soft-tag"
                        data-tone={item.status === 'failed' ? 'danger' : 'warning'}
                      >
                        {item.status === 'failed' ? '失败' : '待推'}
                      </span>
                    </div>
                    {item.last_error && (
                      <div className="mt-0.5 truncate text-[11px] text-[var(--ui-status-danger-fg)]">
                        {item.last_error}
                      </div>
                    )}
                  </div>
                  <Button
                    variant="ghost"
                    size="xs"
                    iconOnly
                    aria-label={`丢弃操作 ${item.op_id}`}
                    onClick={() => void discardOp(item.op_id)}
                  >
                    <Trash2 size={14} aria-hidden="true" />
                  </Button>
                </div>
              ))}
            </div>
          )}

          <div className="flex items-center justify-between gap-2 pt-1">
            <span className="text-[12px] font-medium text-[var(--ui-text-muted)]">
              近期同步日志（{logs.length} 条）
            </span>
            {logs.length > 0 && (
              <Button variant="ghost" size="xs" onClick={() => void clearLogs()}>
                清空日志
              </Button>
            )}
          </div>

          {logs.length === 0 ? (
            <div className="surface-panel px-4 py-3 text-[13px] text-[var(--ui-text-muted)]">
              暂无同步记录
            </div>
          ) : (
            <div className="surface-group divide-y divide-[var(--ui-border-hairline)]">
              {logs.map((entry) => (
                <div key={entry.id} className="flex flex-col gap-0.5 px-4 py-2.5 text-[12px]">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium text-[var(--ui-text-primary)]">
                      {entry.trigger} · 推 {entry.pushed} {entry.pulled ? '· 拉取快照' : ''}
                    </span>
                    <span
                      className="soft-tag"
                      data-tone={
                        entry.status === 'ok'
                          ? 'success'
                          : entry.status === 'error'
                            ? 'danger'
                            : undefined
                      }
                    >
                      {entry.status}
                    </span>
                  </div>
                  {entry.message && (
                    <span className="text-[var(--ui-text-muted)]">{entry.message}</span>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      </FittedSheet>

      <ConfirmDialog
        open={confirmDisconnect}
        title="解绑同步服务器"
        description="解绑后将清除本机保存的服务器凭据，已记录的本地账单数据会完整保留。"
        confirmLabel="解绑"
        danger
        onConfirm={() => void handleDisconnect()}
        onClose={() => setConfirmDisconnect(false)}
      />
    </section>
  );
};
