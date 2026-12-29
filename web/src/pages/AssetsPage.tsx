import { useMemo, useState } from 'react';
import type { FC, FormEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  ArrowDownUp,
  ArrowLeftRight,
  ArrowUpRight,
  CreditCard,
  Eye,
  EyeOff,
  Landmark,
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
import { useAppShell } from '../components/AppShell';
import { NetWorthTrendChart } from '../components/Charts';
import {
  ConfirmDialog,
  EmptyState,
  ErrorState,
  FittedSheet,
  MobileHeader,
  MoneyText,
  ProgressBar,
  SectionLabel,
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

  const mask = (value: number, sign: 'auto' | 'none' = 'none') =>
    assetsHidden ? '••••••' : formatMoney(value, { sign });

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

  return (
    <div className="mobile-dock-clearance">
      <MobileHeader
        title="资产"
        scrolled={scrolled}
        actions={
          <>
            <Button
              variant="ghost"
              size="sm"
              iconOnly
              aria-label={assetsHidden ? '显示金额' : '隐藏金额'}
              onClick={() => {
                lifecycle.impactLight();
                toggleAssetsHidden();
              }}
            >
              {assetsHidden ? (
                <EyeOff size={17} strokeWidth={1.65} aria-hidden="true" />
              ) : (
                <Eye size={17} strokeWidth={1.65} aria-hidden="true" />
              )}
            </Button>
            <Button variant="subtle" size="sm" onClick={openCreateAccount}>
              <Plus size={14} strokeWidth={1.8} aria-hidden="true" />
              账户
            </Button>
          </>
        }
      />

      {!statsLoaded && statsLoading ? (
        <div className="flex flex-col gap-3.5 px-4 pt-1">
          <Skeleton className="h-40 w-full rounded-[22px]" />
          <Skeleton className="h-44 w-full rounded-[20px]" />
          <Skeleton className="h-44 w-full rounded-[20px]" />
        </div>
      ) : statsError && !derived ? (
        <ErrorState message={statsError} onRetry={() => void refreshStatsSummary()} />
      ) : derived ? (
        <div className="flex flex-col gap-3.5 px-4 pt-1">
          {/* High-Contrast Editorial Net Worth Statement Card */}
          <section aria-label="净资产概览" className="statement-card p-5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[12.5px] font-medium opacity-70">净资产</span>
              <span
                className="rounded-full px-2.5 py-0.5 text-[11px] font-medium tabular-nums"
                style={{ background: 'color-mix(in oklch, currentColor 12%, transparent)' }}
              >
                负债率{' '}
                {assetsHidden
                  ? '••%'
                  : derived.debtRatio !== null
                    ? formatPercent(derived.debtRatio)
                    : '0.0%'}
              </span>
            </div>

            <div className="mt-1.5">
              {assetsHidden ? (
                <span className="money-hero text-[34px] leading-[40px]">••••••</span>
              ) : (
                <MoneyText
                  value={formatMoney(derived.netAssets, {
                    sign: derived.netAssets < 0 ? 'auto' : 'none',
                  })}
                  size="hero"
                />
              )}
            </div>

            {/* Asset vs Liability visual proportion bar */}
            {(() => {
              const total = Math.max(derived.totalAssets + derived.totalLiabilities, 1);
              const assetPct =
                derived.totalAssets > 0 ? Math.max(4, (derived.totalAssets / total) * 100) : 0;
              const debtPct =
                derived.totalLiabilities > 0
                  ? Math.max(3, (derived.totalLiabilities / total) * 100)
                  : 0;
              return (
                <div
                  aria-hidden="true"
                  className="mt-4 flex h-[6px] w-full gap-[2px] overflow-hidden rounded-full"
                  style={{ background: 'color-mix(in oklch, currentColor 14%, transparent)' }}
                >
                  {assetPct > 0 && (
                    <span
                      className="h-full rounded-l-full"
                      style={{ width: `${assetPct}%`, background: 'var(--ui-identity-lagoon)' }}
                    />
                  )}
                  {debtPct > 0 && (
                    <span
                      className="h-full rounded-r-full"
                      style={{ width: `${debtPct}%`, background: 'var(--ui-identity-copper)' }}
                    />
                  )}
                </div>
              );
            })()}

            <div className="mt-4 grid grid-cols-2 gap-2.5">
              <div
                className="rounded-[13px] px-3.5 py-2.5"
                style={{ background: 'color-mix(in oklch, currentColor 9%, transparent)' }}
              >
                <div className="flex items-center gap-1.5 text-[11px] opacity-75">
                  <span
                    className="h-2 w-2 rounded-full"
                    style={{ background: 'var(--ui-identity-lagoon)' }}
                    aria-hidden="true"
                  />
                  <span>总资产</span>
                </div>
                <div className="mt-0.5 truncate text-[15px] font-medium tabular-nums">
                  {mask(derived.totalAssets)}
                </div>
              </div>
              <div
                className="rounded-[13px] px-3.5 py-2.5"
                style={{ background: 'color-mix(in oklch, currentColor 9%, transparent)' }}
              >
                <div className="flex items-center gap-1.5 text-[11px] opacity-75">
                  <span
                    className="h-2 w-2 rounded-full"
                    style={{ background: 'var(--ui-identity-copper)' }}
                    aria-hidden="true"
                  />
                  <span>总负债</span>
                </div>
                <div className="mt-0.5 truncate text-[15px] font-medium tabular-nums">
                  {mask(derived.totalLiabilities)}
                </div>
              </div>
            </div>
          </section>

          {/* 6-Month Net Worth Smooth Spline Card */}
          {trendQuery.data && trendQuery.data.length > 0 && (
            <section aria-label="净资产走势" className="bento-card p-4">
              <SectionLabel title="近 6 个月净资产" />
              <NetWorthTrendChart data={trendQuery.data} hidden={assetsHidden} />
            </section>
          )}

          {/* Asset Accounts Card */}
          <section aria-label="资产账户" className="bento-card pt-3.5">
            <div className="px-4">
              <SectionLabel
                title="资产账户"
                trailing={
                  <span className="text-[12px] tabular-nums text-[var(--ui-text-muted)]">
                    {derived.assets.length} 个
                  </span>
                }
              />
            </div>
            {derived.assets.length === 0 ? (
              <EmptyState
                title="暂无资产账户"
                action={
                  <Button variant="subtle" size="sm" onClick={openCreateAccount}>
                    添加账户
                  </Button>
                }
                className="py-6"
              />
            ) : (
              <div>
                {derived.assets.map((ch) => {
                  const pm = paymentMethods.find((p) => p.id === ch.id) ?? null;
                  const Icon = /银行|卡|储蓄/.test(ch.name) ? Landmark : Wallet;
                  return (
                    <button
                      key={ch.id}
                      type="button"
                      onClick={() => {
                        setCalibrateMode(false);
                        setTargetBalanceStr(ch.remaining_balance.toFixed(2));
                        setSelected({ kind: 'asset', stat: ch, pm });
                      }}
                      className="list-row list-row-divider"
                    >
                      <span
                        aria-hidden="true"
                        className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-[11px]"
                        style={{
                          background: 'color-mix(in oklch, var(--ui-identity-lagoon) 11%, transparent)',
                          color: 'var(--ui-identity-lagoon)',
                        }}
                      >
                        <Icon size={17} strokeWidth={1.65} />
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-[15px] font-medium leading-5 text-[var(--ui-text-primary)]">
                          {ch.name}
                        </div>
                        <div className="mt-0.5 text-[12px] tabular-nums text-[var(--ui-text-muted)]">
                          占比 {assetsHidden ? '••%' : formatPercent(ch.share)}
                        </div>
                      </div>
                      {assetsHidden ? (
                        <span className="shrink-0 text-[15px] font-medium tabular-nums text-[var(--ui-text-primary)]">
                          ••••••
                        </span>
                      ) : (
                        <MoneyText
                          value={formatMoney(ch.remaining_balance, { sign: 'none' })}
                          size="md"
                          className="shrink-0 text-[var(--ui-text-primary)]"
                        />
                      )}
                    </button>
                  );
                })}
              </div>
            )}
          </section>

          {/* Liability & Credit Accounts Card */}
          <section aria-label="信用与负债" className="bento-card pt-3.5">
            <div className="px-4">
              <SectionLabel
                title="信用与负债"
                trailing={
                  derived.credit && (
                    <span className="text-[12px] tabular-nums text-[var(--ui-text-muted)]">
                      额度使用 {assetsHidden ? '••%' : formatPercent(derived.credit.usage)}
                    </span>
                  )
                }
              />
            </div>
            {derived.liabilities.length === 0 ? (
              <div className="px-4 pb-4 text-[13px] text-[var(--ui-text-muted)]">
                暂无信用或负债账户
              </div>
            ) : (
              <div>
                {derived.liabilities.map((ch) => {
                  const pm = paymentMethods.find((p) => p.id === ch.id) ?? null;
                  const tone =
                    ch.usage_rate >= 80
                      ? 'danger'
                      : ch.usage_rate >= 50
                        ? 'warning'
                        : 'lagoon';
                  return (
                    <button
                      key={ch.id}
                      type="button"
                      onClick={() => {
                        setCalibrateMode(false);
                        setTargetBalanceStr(ch.current_debt.toFixed(2));
                        setSelected({ kind: 'liability', stat: ch, pm });
                      }}
                      className="list-row list-row-divider"
                    >
                      <span
                        aria-hidden="true"
                        className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-[11px]"
                        style={{
                          background: 'color-mix(in oklch, var(--ui-identity-copper) 12%, transparent)',
                          color: 'var(--ui-identity-copper)',
                        }}
                      >
                        <CreditCard size={17} strokeWidth={1.65} />
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-baseline justify-between gap-2">
                          <span className="truncate text-[15px] font-medium leading-5 text-[var(--ui-text-primary)]">
                            {ch.name}
                          </span>
                          {assetsHidden ? (
                            <span className="shrink-0 text-[15px] font-medium tabular-nums text-[var(--ui-text-primary)]">
                              ••••••
                            </span>
                          ) : (
                            <MoneyText
                              value={formatMoney(ch.current_debt, { sign: 'none' })}
                              size="md"
                              className="shrink-0 text-[var(--ui-text-primary)]"
                            />
                          )}
                        </div>
                        {ch.credit_limit > 0 && (
                          <div className="mt-1.5 flex items-center gap-2">
                            <div className="flex-1">
                              <ProgressBar percent={ch.usage_rate} tone={tone} height={3} />
                            </div>
                            <span className="shrink-0 text-[11px] tabular-nums text-[var(--ui-text-muted)]">
                              可用 {mask(ch.remaining_credit)}
                            </span>
                          </div>
                        )}
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      ) : null}

      {/* Account Action & Calibration Sheet */}
      <FittedSheet
        open={selected !== null}
        onClose={() => {
          setSelected(null);
          setCalibrateMode(false);
        }}
        title={selected?.stat.name ?? '账户操作'}
      >
        {selected && (
          <div className="flex flex-col gap-4 pb-2">
            <div className="surface-group divide-y divide-[var(--ui-border-hairline)] text-[14px]">
              <div className="flex justify-between px-4 py-2.5">
                <span className="text-[var(--ui-text-muted)]">
                  {selected.kind === 'asset' ? '当前余额' : '当前待还'}
                </span>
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
                <div className="flex justify-between px-4 py-2.5">
                  <span className="text-[var(--ui-text-muted)]">授信额度</span>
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
            <label className="text-[12px] font-medium text-[var(--ui-text-muted)]">账户名称</label>
            <input
              type="text"
              placeholder={accType === 'asset' ? '例如 招商储蓄卡、支付宝' : '例如 招行信用卡、花呗'}
              value={accName}
              onChange={(e) => setAccName(e.target.value)}
              className="mobile-input"
            />
          </div>

          <div className="flex flex-col gap-1">
            <label className="text-[12px] font-medium text-[var(--ui-text-muted)]">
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
              <label className="text-[12px] font-medium text-[var(--ui-text-muted)]">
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

          <div className="flex justify-end gap-2 pt-2 hairline-t">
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
