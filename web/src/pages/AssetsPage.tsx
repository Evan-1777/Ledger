import { useMemo, useState } from 'react';
import type { FC } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../lib/api';
import type { NetWorthPoint } from '../lib/api';
import { formatMoney, formatPercent } from '../lib/format';
import { useAppShell } from '../components/AppShell';
import { NetWorthTrendChart } from '../components/Charts';
import { donutColor } from '../lib/palette';
import {
  BankIcon,
  ChevronRightIcon,
  CreditCardIcon,
  EditIcon,
  EyeIcon,
  EyeOffIcon,
  WarningIcon,
} from '../components/Icons';
import {
  Badge,
  Button,
  EmptyState,
  ErrorState,
  GroupedCard,
  HeroBand,
  IconButton,
  PageHeader,
  ProgressRail,
  SheetDialog,
  Skeleton,
} from '../components/primitives';
import { useLedger } from '../state/LedgerContext';
import { useSession } from '../state/SessionContext';
import { usePreferences } from '../state/PreferencesContext';
import { deriveAssets } from './assetsUtils';

const MASK = '••••';

interface CalibrateTarget {
  id: number;
  name: string;
  type: 'asset' | 'liability';
  currentValue: number;
}

export const AssetsPage: FC = () => {
  const {
    statsSummary,
    statsLoading,
    statsLoaded,
    statsError,
    refreshStatsSummary,
    onConfigMutated,
    showToast,
  } = useLedger();
  const { assetsHidden, toggleAssetsHidden } = usePreferences();
  const { navigateToSettings, isMobile } = useAppShell();
  const { serverKey } = useSession();
  const queryClient = useQueryClient();

  const [activeIndex, setActiveIndex] = useState<number | null>(null);
  const [calibrateTarget, setCalibrateTarget] = useState<CalibrateTarget | null>(null);
  const [calibrateInput, setCalibrateInput] = useState('');
  const [calibrateError, setCalibrateError] = useState('');
  const [calibrating, setCalibrating] = useState(false);

  const trendQuery = useQuery<NetWorthPoint[]>({
    queryKey: ['ledger', serverKey, 'netWorthTrend'],
    queryFn: () => api.getNetWorthTrend(),
  });
  const trendData = useMemo(() => trendQuery.data ?? [], [trendQuery.data]);

  const derived = useMemo(
    () => (statsSummary ? deriveAssets(statsSummary.asset_summary) : null),
    [statsSummary]
  );

  const sixMonthDelta = useMemo(() => {
    if (trendData.length < 2) return null;
    return trendData[trendData.length - 1].net_assets - trendData[0].net_assets;
  }, [trendData]);

  const renderMoney = (value: number, opts?: { sign?: 'auto' | 'none'; withCurrency?: boolean }) =>
    assetsHidden
      ? MASK
      : formatMoney(value, { sign: opts?.sign ?? 'none', withCurrency: opts?.withCurrency ?? false });

  const openCalibrate = (target: CalibrateTarget) => {
    setCalibrateTarget(target);
    setCalibrateInput(target.currentValue.toFixed(2));
    setCalibrateError('');
  };

  const parsedTarget = useMemo(() => {
    const trimmed = calibrateInput.trim();
    if (!trimmed || trimmed === '-' || trimmed === '.' || trimmed === '-.') return null;
    const n = Number(trimmed);
    return Number.isFinite(n) ? n : null;
  }, [calibrateInput]);

  const previewDelta =
    calibrateTarget && parsedTarget !== null ? parsedTarget - calibrateTarget.currentValue : null;

  const handleConfirmCalibrate = async () => {
    if (!calibrateTarget) return;
    if (parsedTarget === null) {
      setCalibrateError('请输入有效金额');
      document.getElementById('calibrate-amount')?.focus();
      return;
    }
    if (calibrateTarget.type === 'liability' && parsedTarget < 0) {
      setCalibrateError('负债欠款不能为负数');
      document.getElementById('calibrate-amount')?.focus();
      return;
    }
    setCalibrating(true);
    try {
      const res = await api.calibratePaymentMethod(calibrateTarget.id, parsedTarget);
      setCalibrateTarget(null);
      showToast(
        'success',
        `${calibrateTarget.name}已校准（${res.delta >= 0 ? '+' : '−'}¥${formatMoney(
          Math.abs(res.delta),
          { sign: 'none', withCurrency: false }
        )}）`
      );
      await Promise.all([
        onConfigMutated(),
        queryClient.invalidateQueries({ queryKey: ['ledger', serverKey, 'netWorthTrend'] }),
      ]);
    } catch (err) {
      setCalibrateError(err instanceof Error ? err.message : '校准失败');
    } finally {
      setCalibrating(false);
    }
  };

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="资产概览"
        actions={
          !isMobile ? (
            <>
              <IconButton
                label={assetsHidden ? '显示金额' : '隐藏金额'}
                showTooltip
                size={28}
                onClick={toggleAssetsHidden}
              >
                {assetsHidden ? <EyeOffIcon size={15} /> : <EyeIcon size={15} />}
              </IconButton>
              <Button variant="ghost" size="sm" onClick={() => navigateToSettings('channels')}>
                管理渠道
                <ChevronRightIcon size={13} />
              </Button>
            </>
          ) : undefined
        }
        mobileAction={
          <IconButton
            label={assetsHidden ? '显示金额' : '隐藏金额'}
            size={36}
            onClick={toggleAssetsHidden}
          >
            {assetsHidden ? <EyeOffIcon size={17} /> : <EyeIcon size={17} />}
          </IconButton>
        }
      />

      {statsError && !statsLoaded ? (
        <ErrorState message={statsError} onRetry={() => void refreshStatsSummary()} />
      ) : !statsLoaded && statsLoading ? (
        <div className="flex flex-col gap-4">
          <Skeleton className="h-36 w-full rounded-[var(--ui-radius-card)]" />
          <Skeleton className="h-52 w-full rounded-[var(--ui-radius-card)]" />
          <div className="grid grid-cols-1 gap-4 min-[840px]:grid-cols-2">
            <Skeleton className="h-52 w-full rounded-[var(--ui-radius-card)]" />
            <Skeleton className="h-52 w-full rounded-[var(--ui-radius-card)]" />
          </div>
        </div>
      ) : derived ? (
        <>
          <HeroBand
            eyebrow="净资产"
            primary={
              assetsHidden ? (
                MASK
              ) : (
                <>
                  {derived.netAssets < 0 ? <span className="hero-amount-sign">−</span> : null}
                  <span className="hero-amount-currency">¥</span>
                  <span>
                    {formatMoney(Math.abs(derived.netAssets), {
                      sign: 'none',
                      withCurrency: false,
                    })}
                  </span>
                </>
              )
            }
            metrics={[
              {
                label: '资产总计',
                value: assetsHidden ? MASK : `¥${renderMoney(derived.totalAssets)}`,
                tone: 'income',
              },
              {
                label: '负债总计',
                value: assetsHidden ? MASK : `¥${renderMoney(derived.totalLiabilities)}`,
                tone: derived.totalLiabilities > 0 ? 'expense' : 'default',
              },
              {
                label: '资产负债率',
                value: assetsHidden
                  ? MASK
                  : derived.debtRatio === null
                    ? '—'
                    : formatPercent(derived.debtRatio),
                tone: 'muted',
              },
            ]}
            footer={
              derived.assets.some((a) => a.share > 0) ? (
                <div
                  aria-label="正余额资产分布"
                  className="flex h-1.5 w-full overflow-hidden rounded-[var(--ui-radius-pill)] bg-[var(--ui-control-track)]"
                >
                  {derived.assets.map((ch, idx) =>
                    ch.share > 0 ? (
                      <div
                        key={ch.id}
                        style={{
                          width: `${ch.share}%`,
                          backgroundColor: donutColor(idx),
                          opacity: activeIndex !== null && activeIndex !== idx ? 0.25 : 1,
                        }}
                        className="h-full transition-opacity duration-150"
                      />
                    ) : null
                  )}
                </div>
              ) : null
            }
          />

          {trendQuery.isError ? (
            <GroupedCard title="近 6 个月净资产趋势" padded>
              <div className="flex items-center justify-between gap-3 py-1 text-[13px] text-[var(--ui-status-danger-fg)]">
                <span>趋势数据加载失败</span>
                <Button variant="secondary" size="xs" onClick={() => void trendQuery.refetch()}>
                  重试
                </Button>
              </div>
            </GroupedCard>
          ) : trendData.length > 0 ? (
            <GroupedCard
              title="近 6 个月净资产趋势"
              trailing={
                sixMonthDelta !== null && !assetsHidden ? (
                  <Badge tone={sixMonthDelta >= 0 ? 'success' : 'danger'}>
                    近 6 月 {sixMonthDelta >= 0 ? '+' : '−'}¥
                    {formatMoney(Math.abs(sixMonthDelta), { sign: 'none', withCurrency: false })}
                  </Badge>
                ) : null
              }
              padded
            >
              <NetWorthTrendChart data={trendData} masked={assetsHidden} />
            </GroupedCard>
          ) : null}

          {derived.assets.length === 0 && derived.liabilities.length === 0 ? (
            <EmptyState
              icon={<BankIcon size={20} />}
              title="暂无资产或负债渠道"
              action={
                <Button variant="primary" size="sm" onClick={() => navigateToSettings('channels')}>
                  添加渠道
                </Button>
              }
            />
          ) : (
            <div className="grid grid-cols-1 gap-4 min-[840px]:grid-cols-2">
              {/* Asset Channels */}
              <GroupedCard
                title={
                  <span className="inline-flex items-center gap-2">
                    <BankIcon size={14} className="text-[var(--ui-text-muted)]" />
                    资产渠道
                  </span>
                }
                trailing={
                  <span className="num text-[12.5px] font-medium text-[var(--ui-text-secondary)]">
                    {assetsHidden ? MASK : `¥${renderMoney(derived.totalAssets)}`}
                  </span>
                }
              >
                {derived.assets.length === 0 ? (
                  <p className="px-4 py-7 text-center text-[13px] text-[var(--ui-text-muted)]">
                    暂无资产渠道
                  </p>
                ) : (
                  <ul className="mono-list">
                    {derived.assets.map((ch, idx) => {
                      const canHighlight = ch.share > 0;
                      const isOverdrawn = ch.remaining_balance < 0;
                      return (
                        <li
                          key={ch.id}
                          onMouseEnter={() => canHighlight && setActiveIndex(idx)}
                          onMouseLeave={() => setActiveIndex(null)}
                          className="flex items-center justify-between gap-2.5 px-4 py-2.5 transition-colors hover:bg-[var(--ui-surface-interactive-hover)]"
                        >
                          <div className="flex min-w-0 flex-1 items-center gap-2.5">
                            <span
                              aria-hidden="true"
                              className="h-2 w-2 shrink-0 rounded-full"
                              style={{
                                backgroundColor: canHighlight
                                  ? donutColor(idx)
                                  : 'var(--ui-border-strong)',
                              }}
                            />
                            <div className="min-w-0">
                              <div className="truncate text-[13.5px] font-medium text-[var(--ui-text-primary)]">
                                {ch.name}
                              </div>
                              {canHighlight ? (
                                <div className="num text-[11.5px] text-[var(--ui-text-muted)]">
                                  占比 {formatPercent(ch.share)}
                                </div>
                              ) : isOverdrawn ? (
                                <div className="text-[11.5px] text-[var(--ui-status-danger-fg)]">
                                  已透支
                                </div>
                              ) : null}
                            </div>
                          </div>
                          <div className="flex shrink-0 items-center gap-1.5">
                            <span
                              className="num text-[14px] font-medium"
                              style={{
                                color: isOverdrawn
                                  ? 'var(--ui-status-danger-fg)'
                                  : 'var(--ui-text-primary)',
                              }}
                            >
                              {assetsHidden ? (
                                MASK
                              ) : (
                                <>
                                  {isOverdrawn ? '−' : ''}
                                  <span className="mr-0.5 text-[11.5px] text-[var(--ui-text-muted)]">
                                    ¥
                                  </span>
                                  {formatMoney(Math.abs(ch.remaining_balance), {
                                    sign: 'none',
                                    withCurrency: false,
                                  })}
                                </>
                              )}
                            </span>
                            <div className="row-actions-reveal">
                              <IconButton
                                label={`校准余额：${ch.name}`}
                                size={26}
                                showTooltip
                                className="text-[var(--ui-text-muted)]"
                                onClick={() =>
                                  openCalibrate({
                                    id: ch.id,
                                    name: ch.name,
                                    type: 'asset',
                                    currentValue: ch.remaining_balance,
                                  })
                                }
                              >
                                <EditIcon size={13} />
                              </IconButton>
                            </div>
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </GroupedCard>

              {/* Liability Channels */}
              <GroupedCard
                title={
                  <span className="inline-flex items-center gap-2">
                    <CreditCardIcon size={14} className="text-[var(--ui-text-muted)]" />
                    负债渠道
                  </span>
                }
                trailing={
                  <span className="num text-[12.5px] font-medium text-[var(--ui-text-secondary)]">
                    {assetsHidden ? MASK : `¥${renderMoney(derived.totalLiabilities)}`}
                  </span>
                }
              >
                {derived.liabilities.length === 0 ? (
                  <p className="px-4 py-7 text-center text-[13px] text-[var(--ui-text-muted)]">
                    暂无负债渠道
                  </p>
                ) : (
                  <ul className="mono-list">
                    {derived.liabilities.map((ch) => {
                      const highUsage = ch.credit_limit > 0 && ch.usage_rate >= 80;
                      return (
                        <li key={ch.id} className="flex flex-col gap-2 px-4 py-3">
                          <div className="flex items-center justify-between gap-2.5">
                            <div className="flex min-w-0 items-center gap-2">
                              <span className="truncate text-[13.5px] font-medium text-[var(--ui-text-primary)]">
                                {ch.name}
                              </span>
                              {highUsage ? (
                                <Badge tone="danger">
                                  <WarningIcon size={11} />
                                  高使用率
                                </Badge>
                              ) : null}
                            </div>
                            <div className="flex shrink-0 items-center gap-1.5">
                              <span
                                className="num text-[14px] font-medium"
                                style={{
                                  color:
                                    ch.current_debt > 0
                                      ? 'var(--fin-expense)'
                                      : 'var(--ui-text-primary)',
                                }}
                              >
                                {assetsHidden ? (
                                  MASK
                                ) : (
                                  <>
                                    <span className="mr-0.5 text-[11.5px] opacity-70">¥</span>
                                    {formatMoney(ch.current_debt, {
                                      sign: 'none',
                                      withCurrency: false,
                                    })}
                                  </>
                                )}
                              </span>
                              <div className="row-actions-reveal">
                                <IconButton
                                  label={`校准欠款：${ch.name}`}
                                  size={26}
                                  showTooltip
                                  className="text-[var(--ui-text-muted)]"
                                  onClick={() =>
                                    openCalibrate({
                                      id: ch.id,
                                      name: ch.name,
                                      type: 'liability',
                                      currentValue: ch.current_debt,
                                    })
                                  }
                                >
                                  <EditIcon size={13} />
                                </IconButton>
                              </div>
                            </div>
                          </div>

                          {ch.credit_limit > 0 ? (
                            <div className="flex flex-col gap-1.5">
                              <ProgressRail
                                ratio={ch.usage_rate}
                                color={
                                  highUsage
                                    ? 'var(--ui-status-danger-fg)'
                                    : 'var(--ui-accent-solid)'
                                }
                                height={4}
                                ariaLabel={`${ch.name} 信用额度使用率`}
                              />
                              <div className="num flex items-center justify-between text-[11.5px] text-[var(--ui-text-muted)]">
                                <span>
                                  可用 {assetsHidden ? MASK : `¥${renderMoney(ch.remaining_credit)}`}
                                </span>
                                <span>
                                  额度 {assetsHidden ? MASK : `¥${renderMoney(ch.credit_limit)}`} ·{' '}
                                  {formatPercent(ch.usage_rate)}
                                </span>
                              </div>
                            </div>
                          ) : null}
                        </li>
                      );
                    })}
                  </ul>
                )}
              </GroupedCard>
            </div>
          )}

          {isMobile && (derived.assets.length > 0 || derived.liabilities.length > 0) ? (
            <div className="flex justify-center pt-1">
              <Button variant="ghost" size="sm" onClick={() => navigateToSettings('channels')}>
                管理渠道
                <ChevronRightIcon size={13} />
              </Button>
            </div>
          ) : null}
        </>
      ) : null}

      {/* Balance / Debt Calibration Dialog */}
      <SheetDialog
        open={Boolean(calibrateTarget)}
        onClose={() => setCalibrateTarget(null)}
        title={
          calibrateTarget
            ? `${calibrateTarget.name} · ${calibrateTarget.type === 'liability' ? '欠款校准' : '余额校准'}`
            : '余额校准'
        }
        maxWidthClass="min-[840px]:max-w-[388px]"
        busy={calibrating}
        footer={
          <div className="flex items-center gap-2">
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setCalibrateTarget(null)}
              disabled={calibrating}
            >
              取消
            </Button>
            <Button
              variant="primary"
              size="sm"
              loading={calibrating}
              onClick={() => void handleConfirmCalibrate()}
            >
              确认校准
            </Button>
          </div>
        }
      >
        {calibrateTarget ? (
          <div className="flex flex-col gap-3.5">
            <div className="flex items-center justify-between rounded-[var(--ui-radius-ctrl)] bg-[var(--ui-surface-subtle)] px-3.5 py-2.5 text-[12.5px]">
              <span className="text-[var(--ui-text-muted)]">
                {calibrateTarget.type === 'liability' ? '当前账面欠款' : '当前账面余额'}
              </span>
              <span className="num font-medium text-[var(--ui-text-primary)]">
                ¥{formatMoney(calibrateTarget.currentValue, { sign: 'none', withCurrency: false })}
              </span>
            </div>

            <div className="flex flex-col gap-1">
              <label
                htmlFor="calibrate-amount"
                className="text-[12px] font-medium text-[var(--ui-text-muted)]"
              >
                {calibrateTarget.type === 'liability' ? '实际当前欠款（元）' : '实际当前余额（元）'}
              </label>
              <input
                id="calibrate-amount"
                type="text"
                inputMode="decimal"
                value={calibrateInput}
                aria-invalid={Boolean(calibrateError)}
                aria-describedby={calibrateError ? 'calibrate-amount-err' : undefined}
                onChange={(e) => {
                  const re =
                    calibrateTarget.type === 'liability'
                      ? /^\d*\.?\d{0,2}$/
                      : /^-?\d*\.?\d{0,2}$/;
                  if (re.test(e.target.value)) {
                    setCalibrateInput(e.target.value);
                    setCalibrateError('');
                  }
                }}
                className="mono-input num text-[15px] font-medium"
              />
            </div>

            {previewDelta !== null && Math.abs(previewDelta) >= 0.005 ? (
              <div className="flex items-center justify-between text-[12px] text-[var(--ui-text-secondary)]">
                <span>校准差额 · 不计收支</span>
                <span
                  className="num font-medium"
                  style={{
                    color:
                      calibrateTarget.type === 'liability'
                        ? previewDelta > 0
                          ? 'var(--fin-expense)'
                          : 'var(--fin-income)'
                        : previewDelta >= 0
                          ? 'var(--fin-income)'
                          : 'var(--fin-expense)',
                  }}
                >
                  {previewDelta >= 0 ? '+' : '−'}¥
                  {formatMoney(Math.abs(previewDelta), { sign: 'none', withCurrency: false })}
                </span>
              </div>
            ) : null}

            {calibrateError ? (
              <p id="calibrate-amount-err" className="text-[12px] text-[var(--ui-status-danger-fg)]">
                {calibrateError}
              </p>
            ) : null}
          </div>
        ) : null}
      </SheetDialog>
    </div>
  );
};
