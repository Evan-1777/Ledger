import { useEffect, useState } from 'react';
import type { FC } from 'react';
import type { DefaultEntryType } from '../native/mygo';
import { validateServerUrlPolicy } from '../native/serverUrl';
import { useLedger } from '../state/LedgerContext';
import { useMobileClient } from '../state/MobileClientContext';
import {
  ChevronDownIcon,
  ChevronRightIcon,
  DownloadIcon,
  RefreshIcon,
  ServerIcon,
  TrashIcon,
} from './Icons';
import { Badge, Button, CapsuleTabs, ConfirmDialog, GroupedCard, SelectField } from './primitives';

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB';
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatSyncTime(iso: string): string {
  if (!iso) return '尚未同步';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

function formatOpSummary(method: string, path: string): string {
  const clean = path.split('?')[0];
  const verb =
    method === 'POST' ? '新增' : method === 'PUT' ? '更新' : method === 'DELETE' ? '删除' : method;
  if (clean.startsWith('/api/transactions')) return `${verb}账单`;
  if (clean.startsWith('/api/categories')) return `${verb}分类`;
  if (clean.startsWith('/api/tags')) return `${verb}标签`;
  if (clean.startsWith('/api/payment-methods')) return `${verb}账户渠道`;
  if (clean.startsWith('/api/subscriptions')) return `${verb}订阅`;
  if (clean.startsWith('/api/subscription-groups')) return `${verb}订阅分组`;
  if (clean.startsWith('/api/budgets')) return `${verb}预算`;
  if (clean.startsWith('/api/templates')) return `${verb}模板`;
  if (clean.startsWith('/api/exchange-rate')) return `${verb}汇率`;
  return `${method} ${clean}`;
}

const ToggleRow: FC<{
  label: string;
  checked: boolean;
  onChange: (next: boolean) => void;
}> = ({ label, checked, onChange }) => (
  <div className="flex items-center justify-between gap-3 py-2.5">
    <span className="text-[14px] text-[var(--ui-text-primary)]">{label}</span>
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={() => onChange(!checked)}
      className={`relative inline-flex h-[24px] w-[42px] shrink-0 items-center rounded-full border transition-colors cursor-pointer ${
        checked
          ? 'border-transparent bg-[var(--ui-accent-solid)]'
          : 'border-[var(--ui-border-default)] bg-[var(--ui-control-track)]'
      }`}
    >
      <span
        className={`inline-block h-[18px] w-[18px] rounded-full shadow-xs transition-transform ${
          checked
            ? 'translate-x-[20px] bg-[var(--ui-accent-contrast)]'
            : 'translate-x-[2px] bg-[var(--ui-surface-canvas)]'
        }`}
      />
    </button>
  </div>
);

export const MobileClientSettings: FC = () => {
  const {
    paymentMethods,
    showToast,
    refreshConfig,
    refreshTransactions,
    refreshStatsSummary,
    refreshRangeStats,
    refreshSubscriptions,
    refreshTemplates,
    refreshExchangeRate,
  } = useLedger();
  const refreshLedger = async () => {
    await Promise.all([
      refreshConfig(),
      refreshTransactions(),
      refreshStatsSummary(),
      refreshRangeStats(),
      refreshSubscriptions(),
      refreshTemplates(),
      refreshExchangeRate(),
    ]);
  };
  const {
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

  const [serverInput, setServerInput] = useState(status?.server_url ?? '');
  const [passwordInput, setPasswordInput] = useState('');
  const [editingServer, setEditingServer] = useState(false);
  const [connectBusy, setConnectBusy] = useState(false);
  const [pingBusy, setPingBusy] = useState(false);
  const [pingInfo, setPingInfo] = useState<string | null>(null);
  const [backupBusy, setBackupBusy] = useState(false);
  const [logsExpanded, setLogsExpanded] = useState(false);
  const [disconnectOpen, setDisconnectOpen] = useState(false);
  const [forcePullOpen, setForcePullOpen] = useState(false);

  useEffect(() => {
    if (status?.server_url && !editingServer) {
      setServerInput(status.server_url);
    }
  }, [status?.server_url, editingServer]);

  const connected = Boolean(status?.connected);
  const showConnectForm = !connected || editingServer;

  let syncBadgeTone: 'neutral' | 'success' | 'warning' | 'danger' = 'neutral';
  let syncBadgeText = '仅本地离线';
  if (syncing) {
    syncBadgeTone = 'neutral';
    syncBadgeText = '同步中';
  } else if (status?.failed_ops && status.failed_ops > 0) {
    syncBadgeTone = 'danger';
    syncBadgeText = `异常 ${status.failed_ops} 项`;
  } else if (status?.pending_ops && status.pending_ops > 0) {
    syncBadgeTone = 'warning';
    syncBadgeText = `待同步 ${status.pending_ops} 项`;
  } else if (connected) {
    syncBadgeTone = status?.online === false ? 'warning' : 'success';
    syncBadgeText = status?.online === false ? '离线暂存' : '已同步';
  }

  const handleConnect = async () => {
    try {
      validateServerUrlPolicy(serverInput);
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : '服务器地址无效');
      return;
    }
    if (!passwordInput.trim()) {
      showToast('error', '请输入管理员密码');
      return;
    }
    setConnectBusy(true);
    try {
      await connectServer(serverInput, passwordInput);
      setPasswordInput('');
      setEditingServer(false);
      await refreshLedger();
      showToast('success', '已连接服务器并完成同步');
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : '连接服务器失败');
    } finally {
      setConnectBusy(false);
    }
  };

  const handleSync = async (forcePull: boolean) => {
    try {
      const next = await syncNow(forcePull);
      await refreshLedger();
      if (next.failed_ops > 0) {
        showToast('error', `同步完成，另有 ${next.failed_ops} 项异常待处理`);
      } else {
        showToast('success', forcePull ? '已从云端拉取最新快照' : '数据同步完成');
      }
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : '同步失败');
    }
  };

  const handleSettingChange = async (patch: Parameters<typeof updateSettings>[0]) => {
    try {
      await updateSettings(patch);
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : '保存设置失败');
    }
  };

  const handlePing = async (targetUrl?: string) => {
    setPingBusy(true);
    setPingInfo(null);
    try {
      const res = await testConnection(targetUrl ?? '');
      setPingInfo(`连通 · ${res.latency_ms} ms`);
      showToast('success', `服务器连通正常 (${res.latency_ms} ms)`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : '连接检测失败';
      setPingInfo(msg);
      showToast('error', msg);
    } finally {
      setPingBusy(false);
    }
  };

  const handleExportLocalBackup = async () => {
    setBackupBusy(true);
    try {
      const jsonText = await exportLocalBackup();
      const blob = new Blob([jsonText], { type: 'application/json;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `ledger-mobile-backup-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      showToast('success', '已导出本地数据库备份');
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : '导出本地备份失败');
    } finally {
      setBackupBusy(false);
    }
  };

  return (
    <div className="flex flex-col gap-4">
      {/* Sync status & actions */}
      <GroupedCard
        title={
          <span className="inline-flex items-center gap-1.5">
            <ServerIcon size={15} />
            本地离线与云端同步
          </span>
        }
        trailing={<Badge tone={syncBadgeTone}>{syncBadgeText}</Badge>}
        padded
      >
        <div className="flex flex-col gap-3.5">
          <div className="grid grid-cols-2 gap-3 text-[13px]">
            <div className="flex flex-col gap-0.5">
              <span className="text-[12px] text-[var(--ui-text-muted)]">本地版本 / 云端版本</span>
              <span className="tabular-nums font-medium text-[var(--ui-text-primary)]">
                r{status?.local_revision ?? 1}
                {connected ? ` / r${status?.remote_revision || '-'}` : ' / 未绑定'}
              </span>
            </div>
            <div className="flex flex-col gap-0.5">
              <span className="text-[12px] text-[var(--ui-text-muted)]">最近同步</span>
              <span className="tabular-nums text-[var(--ui-text-primary)]">
                {formatSyncTime(status?.last_sync_at ?? '')}
              </span>
            </div>
            <div className="flex flex-col gap-0.5">
              <span className="text-[12px] text-[var(--ui-text-muted)]">网络状态</span>
              <span className="text-[var(--ui-text-primary)]">
                {status?.online === false ? '离线' : status?.metered ? '移动网络' : 'Wi-Fi / 在线'}
              </span>
            </div>
            <div className="flex flex-col gap-0.5">
              <span className="text-[12px] text-[var(--ui-text-muted)]">本地 SQLite</span>
              <span className="tabular-nums text-[var(--ui-text-primary)]">
                {status?.transaction_rows ?? 0} 笔 · {formatBytes(status?.db_size_bytes ?? 0)}
              </span>
            </div>
          </div>

          {connected && status?.server_url ? (
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--ui-border-hairline)] pt-3 text-[13px]">
              <div className="min-w-0 flex-1">
                <div className="truncate font-medium text-[var(--ui-text-primary)]">
                  {status.server_url}
                </div>
                {status.insecure_local ? (
                  <span className="text-[12px] text-[var(--ui-status-warning-fg)]">局域网明文连接</span>
                ) : null}
              </div>
              <div className="flex items-center gap-1.5">
                <Button
                  variant="ghost"
                  size="sm"
                  loading={pingBusy}
                  onClick={() => void handlePing(status.server_url)}
                >
                  测速
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => setEditingServer((v) => !v)}
                >
                  {editingServer ? '收起' : '更换'}
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => setDisconnectOpen(true)}
                >
                  解绑
                </Button>
              </div>
            </div>
          ) : null}

          {pingInfo ? (
            <div className="text-[12px] text-[var(--ui-text-secondary)]">
              最近检测：{pingInfo}
            </div>
          ) : null}

          {status?.last_sync_error ? (
            <div className="rounded-[var(--ui-radius-ctrl)] border border-[var(--ui-border-subtle)] bg-[var(--ui-surface-subtle)] px-3 py-2 text-[12.5px] text-[var(--ui-status-danger-fg)]">
              {status.last_sync_error}
            </div>
          ) : null}

          {connected ? (
            <div className="flex flex-wrap items-center gap-2 pt-0.5">
              <Button
                variant="primary"
                size="md"
                loading={syncing}
                onClick={() => void handleSync(false)}
              >
                <RefreshIcon size={14} />
                立即同步
              </Button>
              <Button
                variant="secondary"
                size="md"
                disabled={syncing}
                onClick={() => setForcePullOpen(true)}
              >
                全量拉取云端
              </Button>
            </div>
          ) : null}

          {showConnectForm ? (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void handleConnect();
              }}
              className="flex flex-col gap-2.5 border-t border-[var(--ui-border-hairline)] pt-3"
            >
              <input
                type="url"
                value={serverInput}
                onChange={(e) => setServerInput(e.target.value)}
                placeholder="https://ledger.example.com 或 192.168.x.x:8080"
                className="mono-input"
              />
              <input
                type="password"
                value={passwordInput}
                onChange={(e) => setPasswordInput(e.target.value)}
                placeholder="管理员密码"
                className="mono-input"
              />
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  type="submit"
                  variant={connected ? 'secondary' : 'primary'}
                  size="md"
                  loading={connectBusy}
                >
                  连接并同步
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  size="md"
                  loading={pingBusy}
                  disabled={!serverInput.trim()}
                  onClick={() => void handlePing(serverInput)}
                >
                  测速
                </Button>
                {editingServer ? (
                  <Button
                    type="button"
                    variant="ghost"
                    size="md"
                    onClick={() => setEditingServer(false)}
                  >
                    取消
                  </Button>
                ) : null}
              </div>
            </form>
          ) : null}
        </div>
      </GroupedCard>

      {/* Offline Outbox Queue */}
      {outbox.length > 0 ? (
        <GroupedCard
          title={`离线变更队列 (${outbox.length})`}
          trailing={
            outbox.some((o) => o.status === 'failed') ? (
              <Button
                variant="secondary"
                size="sm"
                loading={syncing}
                onClick={async () => {
                  try {
                    await retryFailedOps();
                    await refreshLedger();
                    showToast('success', '已重试异常队列');
                  } catch (err) {
                    showToast('error', err instanceof Error ? err.message : '重试失败');
                  }
                }}
              >
                重试异常项
              </Button>
            ) : undefined
          }
        >
          <ul className="mono-list">
            {outbox.map((item) => (
              <li
                key={item.op_id}
                className="flex items-center justify-between gap-2 px-4 py-2.5"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="truncate text-[13.5px] font-medium text-[var(--ui-text-primary)]">
                      {formatOpSummary(item.method, item.path)}
                    </span>
                    <Badge tone={item.status === 'failed' ? 'danger' : 'warning'}>
                      {item.status === 'failed' ? '失败' : '待推送'}
                    </Badge>
                  </div>
                  {item.last_error ? (
                    <div className="mt-0.5 truncate text-[12px] text-[var(--ui-status-danger-fg)]">
                      {item.last_error}
                    </div>
                  ) : null}
                </div>
                <Button
                  variant="ghost"
                  size="sm"
                  aria-label="丢弃此队列项"
                  onClick={async () => {
                    try {
                      await discardOp(item.op_id);
                      showToast('success', '已移出队列');
                    } catch (err) {
                      showToast('error', err instanceof Error ? err.message : '操作失败');
                    }
                  }}
                >
                  <TrashIcon size={14} />
                </Button>
              </li>
            ))}
          </ul>
        </GroupedCard>
      ) : null}

      {/* Android-exclusive Client Preferences */}
      <GroupedCard title="安卓客户端设置" padded>
        <div className="flex flex-col divide-y divide-[var(--ui-border-hairline)]">
          <ToggleRow
            label="自动同步变更"
            checked={settings.auto_sync}
            onChange={(auto_sync) => void handleSettingChange({ auto_sync })}
          />

          <div className="flex flex-wrap items-center justify-between gap-2 py-2.5">
            <span className="text-[14px] text-[var(--ui-text-primary)]">后台同步周期</span>
            <CapsuleTabs<string>
              value={String(settings.sync_interval_minutes)}
              onChange={(v) => void handleSettingChange({ sync_interval_minutes: Number(v) })}
              ariaLabel="后台同步周期"
              options={[
                { value: '0', label: '手动' },
                { value: '5', label: '5分' },
                { value: '15', label: '15分' },
                { value: '30', label: '30分' },
                { value: '60', label: '60分' },
              ]}
            />
          </div>

          <ToggleRow
            label="仅在 Wi-Fi 下自动同步"
            checked={settings.wifi_only_sync}
            onChange={(wifi_only_sync) => void handleSettingChange({ wifi_only_sync })}
          />

          <ToggleRow
            label="启动时自动同步"
            checked={settings.sync_on_launch}
            onChange={(sync_on_launch) => void handleSettingChange({ sync_on_launch })}
          />

          <ToggleRow
            label="切回前台自动同步"
            checked={settings.sync_on_resume}
            onChange={(sync_on_resume) => void handleSettingChange({ sync_on_resume })}
          />

          <ToggleRow
            label="触觉反馈"
            checked={settings.haptics_enabled}
            onChange={(haptics_enabled) => void handleSettingChange({ haptics_enabled })}
          />

          <ToggleRow
            label="顶栏显示同步状态"
            checked={settings.show_sync_badge}
            onChange={(show_sync_badge) => void handleSettingChange({ show_sync_badge })}
          />

          <ToggleRow
            label="紧凑流水列表"
            checked={settings.compact_density}
            onChange={(compact_density) => void handleSettingChange({ compact_density })}
          />

          <div className="flex flex-wrap items-center justify-between gap-2 py-2.5">
            <span className="text-[14px] text-[var(--ui-text-primary)]">默认记账类型</span>
            <CapsuleTabs<DefaultEntryType>
              value={settings.default_entry_type}
              onChange={(default_entry_type) => void handleSettingChange({ default_entry_type })}
              ariaLabel="默认记账类型"
              options={[
                { value: 'expense', label: '支出' },
                { value: 'income', label: '收入' },
                { value: 'transfer', label: '转账' },
                { value: 'repayment', label: '还款' },
              ]}
            />
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 py-2.5">
            <span className="text-[14px] text-[var(--ui-text-primary)]">默认支付渠道</span>
            <div className="w-[180px]">
              <SelectField
                value={String(settings.default_payment_method_id || 0)}
                onChange={(v) =>
                  void handleSettingChange({ default_payment_method_id: Number(v) || 0 })
                }
                ariaLabel="默认支付渠道"
                options={[
                  { value: '0', label: '自动选择首项' },
                  ...paymentMethods.map((pm) => ({
                    value: String(pm.id),
                    label: pm.name,
                  })),
                ]}
              />
            </div>
          </div>

          <div className="flex items-center justify-between gap-3 pt-3">
            <span className="text-[14px] text-[var(--ui-text-primary)]">本地离线备份</span>
            <Button
              variant="secondary"
              size="sm"
              loading={backupBusy}
              onClick={() => void handleExportLocalBackup()}
            >
              <DownloadIcon size={14} />
              导出本地 JSON
            </Button>
          </div>
        </div>
      </GroupedCard>

      {/* Sync Diagnostics Logs */}
      <GroupedCard
        title={
          <button
            type="button"
            onClick={() => setLogsExpanded((v) => !v)}
            className="inline-flex items-center gap-1.5 text-left cursor-pointer"
          >
            {logsExpanded ? <ChevronDownIcon size={14} /> : <ChevronRightIcon size={14} />}
            <span>同步记录 ({logs.length})</span>
          </button>
        }
        trailing={
          logs.length > 0 && logsExpanded ? (
            <Button
              variant="ghost"
              size="sm"
              onClick={async () => {
                await clearLogs();
                showToast('success', '已清空同步记录');
              }}
            >
              清空
            </Button>
          ) : (
            <span className="text-[12px] text-[var(--ui-text-muted)]">
              MyGo v{status?.app_version || '1.1.0beta1'}
            </span>
          )
        }
      >
        {logsExpanded ? (
          logs.length === 0 ? (
            <div className="px-4 py-4 text-[13px] text-[var(--ui-text-muted)]">暂无同步记录</div>
          ) : (
            <ul className="mono-list">
              {logs.map((entry) => (
                <li
                  key={entry.id}
                  className="flex items-center justify-between gap-2 px-4 py-2 text-[12.5px]"
                >
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[var(--ui-text-primary)]">{entry.message}</div>
                    <div className="tabular-nums text-[11.5px] text-[var(--ui-text-muted)]">
                      {formatSyncTime(entry.created_at)} · {entry.trigger}
                    </div>
                  </div>
                  <Badge
                    tone={
                      entry.status === 'ok'
                        ? 'success'
                        : entry.status === 'skipped'
                          ? 'warning'
                          : 'danger'
                    }
                  >
                    {entry.status === 'ok' ? '成功' : entry.status === 'skipped' ? '跳过' : '失败'}
                  </Badge>
                </li>
              ))}
            </ul>
          )
        ) : null}
      </GroupedCard>

      <ConfirmDialog
        open={disconnectOpen}
        onCancel={() => setDisconnectOpen(false)}
        title="解绑云端服务器"
        message="解绑后仅清除本地保存的服务器地址与登录凭证，手机本地 SQLite 账单数据会完整保留。"
        confirmLabel="解绑"
        destructive
        onConfirm={async () => {
          await disconnectServer();
          setDisconnectOpen(false);
          showToast('success', '已解绑云端服务器');
        }}
      />

      <ConfirmDialog
        open={forcePullOpen}
        onCancel={() => setForcePullOpen(false)}
        title="全量拉取云端数据"
        message="将先推送待同步队列，再以云端最新快照覆盖本地副本。"
        confirmLabel="开始拉取"
        onConfirm={async () => {
          setForcePullOpen(false);
          await handleSync(true);
        }}
      />
    </div>
  );
};
