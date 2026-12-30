import { useMemo, useState } from 'react';
import type { FC, FormEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  ArrowDownUp,
  ArrowLeftRight,
  ArrowUpRight,
  Building2,
  ChevronRight,
  CreditCard,
  Eye,
  EyeOff,
  Pencil,
  Plus,
  Scale,
  Trash2,
  Wallet,
} from 'lucide-react';
import { Button, SegmentedControl } from '../ui';
import type { SegmentedOption } from '../ui';
import { api } from '../lib/api';
import type { AssetChannelStat, LiabilityChannelStat, NetWorthPoint, PaymentMethod } from '../lib/api';
import { formatMoney, formatPercent } from '../lib/format';
import { lifecycle } from '../native/lifecycle';
import { deriveAssets } from './assetsUtils';
import { useLedger } from '../state/LedgerContext';
import { usePreferences } from '../state/PreferencesContext';
import { useSession } from '../state/SessionContext';
import { SettingsTriggerButton, useAppShell } from '../components/AppShell';
import { NetWorthTrendChart } from '../components/Charts';
import { Figure } from '../components/ledger/Transactions';
import {
  ConfirmDialog,
  EmptyState,
  ErrorState,
  FittedSheet,
  Skeleton,
} from '../components/primitives';

const ACCOUNT_TYPE_OPTIONS: readonly SegmentedOption<'asset' | 'liability'>[] = [
  { id: 'asset', label: '资产账户' },
  { id: 'liability', label: '信用/负债' },
];

type SelectedAccount =
  | { kind: 'asset'; stat: AssetChannelStat; pm: PaymentMethod | null }
  | { kind: 'liability'; stat: LiabilityChannelStat; pm: PaymentMethod | null };

export const AssetsPage: FC = () => {
  const { serverKey } = useSession();
  const { assetsHidden, toggleAssetsHidden } = usePreferences();
  const {
    paymentMethods,
    statsSummary,
    statsLoading,
    statsLoaded,
    statsError,
    refreshStatsSummary,
    onConfigMutated,
    showToast,
  } = useLedger();
  const { scrolled, openCreateRecord, jumpToStream } = useAppShell();

  const trendQuery = useQuery<NetWorthPoint[]>({
    queryKey: ['ledger', serverKey, 'netWorthTrend'],
    queryFn: () => api.getNetWorthTrend(),
  });

  const derived = useMemo(
    () => (statsSummary ? deriveAssets(statsSummary.asset_summary) : null),
    [statsSummary]
  );

  // Selected account action sheet + calibration
  const [selected, setSelected] = useState<SelectedAccount | null>(null);
  const [calibrateMode, setCalibrateMode] = useState(false);
  const [targetBalanceStr, setTargetBalanceStr] = useState('');
  const [calibrating, setCalibrating] = useState(false);

  // Add / Edit account sheet
  const [accountSheetOpen, setAccountSheetOpen] = useState(false);
  const [editingPm, setEditingPm] = useState<PaymentMethod | null>(null);
  const [accName, setAccName] = useState('');
  const [accType, setAccType] = useState<'asset' | 'liability'>('asset');
  const [accInitial, setAccInitial] = useState('');
  const [accLimit, setAccLimit] = useState('');
  const [accSaving, setAccSaving] = useState(false);

  // Delete confirm
  const [deleteTarget, setDeleteTarget] = useState<PaymentMethod | null>(null);
  const [deleting, setDeleting] = useState(false);

  const openCreateAccount = () => {
    setEditingPm(null);
    setAccName('');
    setAccType('asset');
    setAccInitial('0');
    setAccLimit('0');
    setAccountSheetOpen(true);
  };

  const openEditAccount = (pm: PaymentMethod) => {
    setEditingPm(pm);
    setAccName(pm.name);
    setAccType(pm.type);
    setAccInitial(String(pm.initial_balance));
    setAccLimit(String(pm.credit_limit));
    setSelected(null);
    setAccountSheetOpen(true);
  };

  const handleSaveAccount = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = accName.trim();
    if (!trimmed) {
      showToast('error', '请输入账户名称');
      return;
    }
    const initVal = Number(accInitial.trim() || '0');
    const limitVal = accType === 'liability' ? Number(accLimit.trim() || '0') : 0;
    if (!Number.isFinite(initVal) || !Number.isFinite(limitVal) || limitVal < 0) {
      showToast('error', '请输入有效金额');
      return;
    }

    setAccSaving(true);
    try {
      if (editingPm) {
        await api.updatePaymentMethod(
          editingPm.id,
          trimmed,
          editingPm.sort_order,
          accType,
          initVal,
          limitVal
        );
        showToast('success', '账户已更新');
      } else {
        await api.createPaymentMethod(
          trimmed,
          paymentMethods.length + 1,
          accType,
          initVal,
          limitVal
        );
        showToast('success', '账户已添加');
      }
      await onConfigMutated();
      setAccountSheetOpen(false);
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : '保存账户失败');
    } finally {
      setAccSaving(false);
    }
  };

  const handleCalibrate = async () => {
    if (!selected || calibrating) return;
    const val = Number(targetBalanceStr.trim());
    if (!Number.isFinite(val)) {
      showToast('error', '请输入有效的目标金额');
      return;
    }
    setCalibrating(true);
    try {
      const res = await api.calibratePaymentMethod(selected.stat.id, Math.round(val * 100) / 100);
      lifecycle.impactLight();
      showToast('success', `已校准（调整 ${formatMoney(res.delta)}）`);
      setCalibrateMode(false);
      setSelected(null);
      await onConfigMutated();
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : '余额校准失败');
    } finally {
      setCalibrating(false);
    }
  };

  const handleDeleteConfirm = async () => {
    if (!deleteTarget || deleting) return;
    setDeleting(true);
    try {
      await api.deletePaymentMethod(deleteTarget.id);
      showToast('success', `已删除账户「${deleteTarget.name}」`);
      setDeleteTarget(null);
      setSelected(null);
      await onConfigMutated();
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : '该账户已有账单引用，无法删除');
    } finally {
      setDeleting(false);
    }
  };

  const totalAccountCount = derived ? derived.assets.length + derived.liabilities.length : 0;

  return (
    <div className="mobile-dock-clearance">
      <header className="ld-header" data-scrolled={scrolled ? 'true' : undefined}>
        <h1>资产</h1>
        <div className="ld-end" />
        <Button variant="ghost" iconOnly aria-label="添加账户" onClick={openCreateAccount}>
          <Plus aria-hidden="true" />
        </Button>
        <SettingsTriggerButton />
      </header>

      <div className="ld-page">
        {!statsLoaded && statsLoading ? (
          <div className="flex flex-col gap-4 pt-4">
            <Skeleton className="h-24 w-48" />
            <Skeleton className="h-32 w-full" />
            <Skeleton className="h-16 w-full" />
          </div>
        ) : statsError && !derived ? (
          <ErrorState message={statsError} onRetry={() => void refreshStatsSummary()} />
        ) : derived ? (
          <>
            {/* Editorial Net Worth Hero (matches Demo Assets) */}
            <section aria-label="净资产概览" className="ld-report">
              <div className="ld-line" style={{ maxWidth: 112 }}>
                <h2>净资产</h2>
                <Button
                  variant="ghost"
                  iconOnly
                  aria-label={assetsHidden ? '显示金额' : '隐藏金额'}
                  onClick={() => {
                    lifecycle.impactLight();
                    toggleAssetsHidden();
                  }}
                >
                  {assetsHidden ? <EyeOff aria-hidden="true" /> : <Eye aria-hidden="true" />}
                </Button>
              </div>

              {assetsHidden ? (
                <div className="ld-figure">••••••</div>
              ) : (
                <Figure cents={Math.round(derived.netAssets * 100)} />
              )}

              <div className="ld-summary">
                <span>
                  资产{' '}
                  <b>
                    {assetsHidden
                      ? '••••'
                      : formatMoney(derived.totalAssets, { sign: 'none' })}
                  </b>
                </span>
                <span>
                  负债{' '}
                  <b>
                    {assetsHidden
                      ? '••••'
                      : formatMoney(derived.totalLiabilities, { sign: 'none' })}
                  </b>
                </span>
                {derived.debtRatio !== null && (
                  <span>
                    负债率 <b>{assetsHidden ? '••%' : formatPercent(derived.debtRatio)}</b>
                  </span>
                )}
              </div>

              {!assetsHidden && trendQuery.data && trendQuery.data.length > 0 && (
                <div className="ld-history">
                  <NetWorthTrendChart data={trendQuery.data} />
                </div>
              )}
            </section>

            {/* Accounts Section */}
            <h2 className="ld-heading">
              账户
              <small>{totalAccountCount} 个</small>
            </h2>

            {totalAccountCount === 0 ? (
              <EmptyState
                title="暂无账户"
                action={
                  <Button variant="subtle" size="sm" onClick={openCreateAccount}>
                    添加账户
                  </Button>
                }
              />
            ) : (
              <>
                {derived.assets.map((ch) => {
                  const pm = paymentMethods.find((p) => p.id === ch.id) ?? null;
                  const Icon = /银行|卡|储蓄/.test(ch.name) ? Building2 : Wallet;
                  return (
                    <Button
                      key={`asset-${ch.id}`}
                      variant="ghost"
                      className="ld-row"
                      disabled={assetsHidden}
                      onClick={() => {
                        if (assetsHidden) return;
                        setCalibrateMode(false);
                        setTargetBalanceStr(ch.remaining_balance.toFixed(2));
                        setSelected({ kind: 'asset', stat: ch, pm });
                      }}
                    >
                      <Icon className="ld-account" aria-hidden="true" />
                      <span className="ld-label">
                        {ch.name}
                        {!assetsHidden && (
                          <small>资产占比 {formatPercent(ch.share)}</small>
                        )}
                      </span>
                      <span className="tabular-nums">
                        {assetsHidden
                          ? '••••'
                          : formatMoney(ch.remaining_balance, {
                              sign: ch.remaining_balance < 0 ? 'auto' : 'none',
                            })}
                      </span>
                      {!assetsHidden && <ChevronRight aria-hidden="true" />}
                    </Button>
                  );
                })}

                {derived.liabilities.map((ch) => {
                  const pm = paymentMethods.find((p) => p.id === ch.id) ?? null;
                  return (
                    <Button
                      key={`liability-${ch.id}`}
                      variant="ghost"
                      className="ld-row"
                      disabled={assetsHidden}
                      onClick={() => {
                        if (assetsHidden) return;
                        setCalibrateMode(false);
                        setTargetBalanceStr(ch.current_debt.toFixed(2));
                        setSelected({ kind: 'liability', stat: ch, pm });
                      }}
                    >
                      <CreditCard className="ld-account" aria-hidden="true" />
                      <span className="ld-label">
                        {ch.name}
                        {!assetsHidden && (
                          <small>
                            {ch.credit_limit > 0
                              ? `负债 · 可用 ${formatMoney(ch.remaining_credit, { sign: 'none' })} (${formatPercent(ch.usage_rate)})`
                              : '负债'}
                          </small>
                        )}
                      </span>
                      <span className="tabular-nums">
                        {assetsHidden
                          ? '••••'
                          : `${ch.current_debt > 0 ? '−' : ''}${formatMoney(Math.abs(ch.current_debt), { sign: 'none' })}`}
                      </span>
                      {!assetsHidden && <ChevronRight aria-hidden="true" />}
                    </Button>
                  );
                })}
              </>
            )}
          </>
        ) : null}
      </div>

      {/* Account Action & Calibration Sheet */}
      <FittedSheet
        open={selected !== null && !assetsHidden}
        onClose={() => {
          setSelected(null);
          setCalibrateMode(false);
        }}
        title={selected?.stat.name ?? '账户操作'}
      >
        {selected && (
          <div className="flex flex-col gap-4 pb-2">
            <div>
              <div className="ld-setting">
                <span>{selected.kind === 'asset' ? '当前余额' : '当前待还'}</span>
                <span className="font-medium tabular-nums">
                  {formatMoney(
                    selected.kind === 'asset'
                      ? selected.stat.remaining_balance
                      : selected.stat.current_debt,
                    { sign: 'none' }
                  )}
                </span>
              </div>
              {selected.kind === 'liability' && selected.stat.credit_limit > 0 && (
                <div className="ld-setting">
                  <span>授信额度</span>
                  <span className="font-medium tabular-nums">
                    {formatMoney(selected.stat.credit_limit, { sign: 'none' })}
                  </span>
                </div>
              )}
            </div>

            {calibrateMode && (
              <div className="flex flex-col gap-2 rounded-[14px] bg-[var(--ui-surface-subtle)] p-3">
                <span className="text-[12px] text-[var(--ui-text-secondary)]">
                  输入实际{selected.kind === 'asset' ? '余额' : '欠款'}（自动调整初始余额，不计入收支统计）
                </span>
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    inputMode="decimal"
                    value={targetBalanceStr}
                    onChange={(e) => setTargetBalanceStr(e.target.value.replace(/[^\d.-]/g, ''))}
                    className="mobile-input !min-h-[38px] flex-1 tabular-nums"
                  />
                  <Button
                    variant="solid"
                    size="sm"
                    loading={calibrating}
                    onClick={() => void handleCalibrate()}
                  >
                    确认校准
                  </Button>
                </div>
              </div>
            )}

            <div className="grid grid-cols-2 gap-2">
              {selected.kind === 'liability' ? (
                <Button
                  variant="solid"
                  size="md"
                  onClick={() => {
                    const id = selected.stat.id;
                    setSelected(null);
                    openCreateRecord({ type: 'repayment', paymentMethodId: id });
                  }}
                >
                  <ArrowDownUp size={15} aria-hidden="true" />
                  立即还款
                </Button>
              ) : (
                <Button
                  variant="solid"
                  size="md"
                  onClick={() => {
                    const id = selected.stat.id;
                    setSelected(null);
                    openCreateRecord({ type: 'transfer', sourcePaymentMethodId: id });
                  }}
                >
                  <ArrowLeftRight size={15} aria-hidden="true" />
                  转出资金
                </Button>
              )}

              <Button
                variant="subtle"
                size="md"
                onClick={() => setCalibrateMode((v) => !v)}
              >
                <Scale size={15} aria-hidden="true" />
                余额校准
              </Button>

              <Button
                variant="subtle"
                size="md"
                onClick={() => {
                  const id = selected.stat.id;
                  setSelected(null);
                  jumpToStream({ paymentMethodId: id });
                }}
              >
                <ArrowUpRight size={15} aria-hidden="true" />
                查看流水
              </Button>

              {selected.pm && (
                <Button
                  variant="subtle"
                  size="md"
                  onClick={() => openEditAccount(selected.pm!)}
                >
                  <Pencil size={15} aria-hidden="true" />
                  编辑账户
                </Button>
              )}

              {selected.pm && (
                <Button
                  variant="danger"
                  size="md"
                  onClick={() => setDeleteTarget(selected.pm)}
                  className="col-span-2"
                >
                  <Trash2 size={15} aria-hidden="true" />
                  删除账户
                </Button>
              )}
            </div>
          </div>
        )}
      </FittedSheet>

      {/* Add / Edit Account Sheet */}
      <FittedSheet
        open={accountSheetOpen}
        onClose={() => setAccountSheetOpen(false)}
        title={editingPm ? '编辑账户' : '添加账户'}
        locked={accSaving}
      >
        <form onSubmit={(e) => void handleSaveAccount(e)} className="flex flex-col gap-3.5 pb-2">
          <SegmentedControl
            ariaLabel="账户类型"
            options={ACCOUNT_TYPE_OPTIONS}
            value={accType}
            onValueChange={setAccType}
            pageLevel
            size="sm"
          />

          <div className="flex flex-col gap-1">
            <label className="text-[12px] font-medium text-[var(--muted)]">账户名称</label>
            <input
              type="text"
              placeholder={accType === 'asset' ? '例如 招商储蓄卡、支付宝' : '例如 招行信用卡、花呗'}
              value={accName}
              onChange={(e) => setAccName(e.target.value)}
              className="mobile-input"
            />
          </div>

          <div className="flex flex-col gap-1">
            <label className="text-[12px] font-medium text-[var(--muted)]">
              {accType === 'asset' ? '初始余额（元）' : '初始欠款（元）'}
            </label>
            <input
              type="text"
              inputMode="decimal"
              value={accInitial}
              onChange={(e) => setAccInitial(e.target.value.replace(/[^\d.-]/g, ''))}
              className="mobile-input tabular-nums"
            />
          </div>

          {accType === 'liability' && (
            <div className="flex flex-col gap-1">
              <label className="text-[12px] font-medium text-[var(--muted)]">
                信用额度（元，无则填 0）
              </label>
              <input
                type="text"
                inputMode="decimal"
                value={accLimit}
                onChange={(e) => setAccLimit(e.target.value.replace(/[^\d.]/g, ''))}
                className="mobile-input tabular-nums"
              />
            </div>
          )}

          <div className="flex justify-end gap-2 pt-3 hairline-t">
            <Button
              type="button"
              variant="subtle"
              size="md"
              onClick={() => setAccountSheetOpen(false)}
            >
              取消
            </Button>
            <Button type="submit" variant="solid" size="md" loading={accSaving}>
              保存
            </Button>
          </div>
        </form>
      </FittedSheet>

      <ConfirmDialog
        open={deleteTarget !== null}
        title="删除账户"
        description={
          deleteTarget
            ? `删除账户「${deleteTarget.name}」？若已被历史账单引用，系统将拒绝删除以保护数据完整性。`
            : ''
        }
        confirmLabel="删除"
        danger
        busy={deleting}
        onConfirm={() => void handleDeleteConfirm()}
        onClose={() => setDeleteTarget(null)}
      />
    </div>
  );
};
