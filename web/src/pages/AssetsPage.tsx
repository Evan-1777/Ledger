import { useMemo, useState } from 'react';
import type { FC } from 'react';
import { formatMoney, formatPercent } from '../lib/format';
import { deriveAssets } from './assetsUtils';
import { useLedger } from '../state/LedgerContext';
import { usePreferences } from '../state/PreferencesContext';
import { useAppShell } from '../components/AppShell';
import {
  Badge,
  Button,
  EmptyState,
  ErrorState,
  GroupedCard,
  IconButton,
  ProgressRail,
  Skeleton,
} from '../components/primitives';
import { chartColor } from '../components/Charts';
import { EyeIcon, EyeOffIcon, WalletIcon } from '../components/Icons';

const MASK = '••••';

export const AssetsPage: FC = () => {
  const ledger = useLedger();
  const { assetsHidden, toggleAssetsHidden } = usePreferences();
  const shell = useAppShell();
  const { statsSummary, statsLoading, statsLoaded, statsError, refreshStatsSummary } = ledger;

  const [activeAssetId, setActiveAssetId] = useState<number | null>(null);

  const derived = useMemo(
    () => (statsSummary?.asset_summary ? deriveAssets(statsSummary.asset_summary) : null),
    [statsSummary]
  );

  const positiveAssets = useMemo(
    () => (derived ? derived.assets.filter((a) => a.remaining_balance > 0) : []),
    [derived]
  );

  const displayMoney = (val: number, opts?: { sign?: 'auto' | 'none' }) =>
    assetsHidden ? MASK : formatMoney(val, opts);

  const manageChannels = () => shell.navigateToSettings('channels');

  if (statsLoading && !statsLoaded && !statsSummary) {
    return (
      <div className="space-y-4">
        <GroupedCard className="p-5 space-y-3">
          <Skeleton className="h-3.5 w-20" />
          <Skeleton className="h-10 w-44" />
          <Skeleton className="h-2.5 w-full rounded-full" />
        </GroupedCard>
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <GroupedCard className="p-4 space-y-3">
            <Skeleton className="h-4 w-24" />
            <Skeleton className="h-12 w-full" />
            <Skeleton className="h-12 w-full" />
          </GroupedCard>
          <GroupedCard className="p-4 space-y-3">
            <Skeleton className="h-4 w-24" />
            <Skeleton className="h-12 w-full" />
            <Skeleton className="h-12 w-full" />
          </GroupedCard>
        </div>
      </div>
    );
  }

  if (statsError && !derived) {
    return (
      <ErrorState
        title="资产概览加载失败"
        message={statsError}
        onRetry={() => void refreshStatsSummary()}
      />
    );
  }

  if (!derived || (derived.assets.length === 0 && derived.liabilities.length === 0)) {
    return (
      <EmptyState
        icon={<WalletIcon size={24} />}
        title="暂无资产或负债账户"
        action={{ label: '前往渠道管理', onClick: manageChannels }}
      />
    );
  }

  const positiveColorMap = new Map<number, string>();
  positiveAssets.forEach((ch, idx) => {
    positiveColorMap.set(ch.id, chartColor(idx, 'income'));
  });

  return (
    <div className="space-y-4">
      {/* Net Assets Hero */}
      <GroupedCard variant="hero" className="p-5 space-y-4">
        <div className="flex items-start justify-between gap-3">
          <div>
            <div className="text-[12.5px] font-medium text-[var(--label-secondary)]">净资产</div>
            <div
              className={`mt-1 text-[32px] leading-[1.1] font-bold tracking-[-0.025em] tabular-nums ${
                !assetsHidden && derived.netAssets < 0
                  ? 'text-[var(--tone-expense)]'
                  : 'text-[var(--label-primary)]'
              }`}
            >
              {displayMoney(derived.netAssets, {
                sign: derived.netAssets < 0 ? 'auto' : 'none',
              })}
            </div>
          </div>

          <IconButton
            label={assetsHidden ? '显示金额' : '隐藏金额'}
            pressed={assetsHidden}
            onClick={toggleAssetsHidden}
          >
            {assetsHidden ? <EyeOffIcon size={18} /> : <EyeIcon size={18} />}
          </IconButton>
        </div>

        {/* Summary matrix */}
        <div className="grid grid-cols-3 gap-3 pt-1">
          <div>
            <div className="text-[12px] text-[var(--label-secondary)]">资产总计</div>
            <div className="mt-0.5 text-[15px] sm:text-[16px] font-semibold tabular-nums text-[var(--tone-income)]">
              {displayMoney(derived.totalAssets, { sign: 'none' })}
            </div>
          </div>
          <div>
            <div className="text-[12px] text-[var(--label-secondary)]">负债总计</div>
            <div className="mt-0.5 text-[15px] sm:text-[16px] font-semibold tabular-nums text-[var(--tone-expense)]">
              {displayMoney(derived.totalLiabilities, { sign: 'none' })}
            </div>
          </div>
          <div className="text-right">
            <div className="text-[12px] text-[var(--label-secondary)]">资产负债率</div>
            <div className="mt-0.5 text-[15px] sm:text-[16px] font-semibold tabular-nums text-[var(--label-primary)]">
              {derived.debtRatio === null ? '—' : formatPercent(derived.debtRatio)}
            </div>
          </div>
        </div>

        {/* Positive asset distribution stacked bar */}
        {positiveAssets.length > 0 && (
          <div
            aria-label="正余额资产分布"
            className="h-2.5 w-full rounded-full overflow-hidden flex gap-0.5 bg-[var(--bg-fill)]"
          >
            {positiveAssets.map((ch) => {
              const dimmed = activeAssetId !== null && activeAssetId !== ch.id;
              return (
                <button
                  key={ch.id}
                  type="button"
                  aria-label={`${ch.name} 占比 ${formatPercent(ch.share)}`}
                  onMouseEnter={() => setActiveAssetId(ch.id)}
                  onMouseLeave={() => setActiveAssetId(null)}
                  onClick={() => setActiveAssetId((prev) => (prev === ch.id ? null : ch.id))}
                  style={{
                    width: `${ch.share}%`,
                    backgroundColor: positiveColorMap.get(ch.id),
                    opacity: dimmed ? 0.3 : 1,
                  }}
                  className="h-full first:rounded-l-full last:rounded-r-full transition-opacity duration-200 cursor-pointer border-0 p-0"
                />
              );
            })}
          </div>
        )}
      </GroupedCard>

      {/* Dual-column panels: Asset channels + Liability channels */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-start">
        {/* Asset Channels */}
        <GroupedCard className="overflow-hidden">
          <div className="flex items-center justify-between px-4 py-3 border-b border-[var(--separator)]">
            <div className="flex items-baseline gap-2">
              <h2 className="m-0 text-[15px] font-semibold text-[var(--label-primary)]">
                资产渠道
              </h2>
              <span className="text-[12px] text-[var(--label-tertiary)]">
                {derived.assets.length} 个
              </span>
            </div>
            <Button variant="ghost" size="sm" onClick={manageChannels}>
              管理
            </Button>
          </div>

          {derived.assets.length === 0 ? (
            <div className="px-4 py-8 text-center text-[13.5px] text-[var(--label-secondary)]">
              暂无资产渠道
            </div>
          ) : (
            <div className="divide-y divide-[var(--separator)]">
              {derived.assets.map((ch) => {
                const isPositive = ch.remaining_balance > 0;
                const isNegative = ch.remaining_balance < 0;
                const isHighlighted = isPositive && activeAssetId === ch.id;
                const isDimmed = activeAssetId !== null && !isHighlighted;
                const dotColor = positiveColorMap.get(ch.id) ?? 'var(--label-tertiary)';

                return (
                  <div
                    key={ch.id}
                    onMouseEnter={() => {
                      if (isPositive) setActiveAssetId(ch.id);
                    }}
                    onMouseLeave={() => {
                      if (isPositive) setActiveAssetId(null);
                    }}
                    onClick={() => {
                      if (!isPositive) return;
                      setActiveAssetId((prev) => (prev === ch.id ? null : ch.id));
                    }}
                    className={`flex items-center justify-between gap-3 px-4 py-3.5 transition-all ${
                      isPositive ? 'cursor-pointer hover:bg-[var(--bg-fill)]' : ''
                    } ${isHighlighted ? 'bg-[var(--accent-soft)]' : ''} ${
                      isDimmed ? 'opacity-55' : ''
                    }`}
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span
                        aria-hidden="true"
                        style={{ backgroundColor: dotColor }}
                        className="w-2.5 h-2.5 rounded-full flex-shrink-0"
                      />
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className="text-[15px] font-medium text-[var(--label-primary)] truncate">
                            {ch.name}
                          </span>
                          {isNegative && <Badge tone="expense">透支</Badge>}
                        </div>
                        <div className="text-[12px] text-[var(--label-tertiary)] tabular-nums">
                          {isPositive ? `占比 ${formatPercent(ch.share)}` : isNegative ? '负余额' : '余额为零'}
                        </div>
                      </div>
                    </div>

                    <div
                      className={`text-[15px] font-semibold tabular-nums flex-shrink-0 ${
                        !assetsHidden && isNegative
                          ? 'text-[var(--tone-expense)]'
                          : 'text-[var(--label-primary)]'
                      }`}
                    >
                      {displayMoney(ch.remaining_balance, {
                        sign: ch.remaining_balance < 0 ? 'auto' : 'none',
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </GroupedCard>

        {/* Liability Channels */}
        <GroupedCard className="overflow-hidden">
          <div className="flex items-center justify-between px-4 py-3 border-b border-[var(--separator)]">
            <div className="flex items-baseline gap-2">
              <h2 className="m-0 text-[15px] font-semibold text-[var(--label-primary)]">
                负债与信用
              </h2>
              <span className="text-[12px] text-[var(--label-tertiary)]">
                {derived.liabilities.length} 个
              </span>
            </div>
            <Button variant="ghost" size="sm" onClick={manageChannels}>
              管理
            </Button>
          </div>

          {derived.liabilities.length === 0 ? (
            <div className="px-4 py-8 text-center text-[13.5px] text-[var(--label-secondary)]">
              暂无负债渠道
            </div>
          ) : (
            <div className="divide-y divide-[var(--separator)]">
              {derived.liabilities.map((ch) => {
                const hasLimit = ch.credit_limit > 0;
                const usageRate = hasLimit ? Math.max(0, ch.usage_rate) : 0;
                const highUsage = hasLimit && usageRate >= 80;
                // Cap available credit at credit_limit when overpaid (current_debt < 0)
                const availableCredit = hasLimit
                  ? Math.min(ch.credit_limit, Math.max(0, ch.credit_limit - ch.current_debt))
                  : 0;

                return (
                  <div key={ch.id} className="px-4 py-3.5 space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="text-[15px] font-medium text-[var(--label-primary)] truncate">
                          {ch.name}
                        </span>
                        {highUsage && <Badge tone="expense">高使用率</Badge>}
                      </div>
                      <div className="text-right flex-shrink-0 tabular-nums">
                        <div className="text-[15px] font-semibold text-[var(--tone-expense)]">
                          {displayMoney(ch.current_debt, {
                            sign: ch.current_debt < 0 ? 'auto' : 'none',
                          })}
                        </div>
                        <div className="text-[11px] text-[var(--label-tertiary)]">当前欠款</div>
                      </div>
                    </div>

                    {hasLimit && (
                      <>
                        <ProgressRail
                          value={usageRate}
                          color={highUsage ? 'var(--tone-expense)' : 'var(--accent)'}
                        />
                        <div className="flex items-center justify-between gap-2 text-[12px] text-[var(--label-secondary)] tabular-nums">
                          <span>
                            可用 {displayMoney(availableCredit, { sign: 'none' })} / 额度{' '}
                            {displayMoney(ch.credit_limit, { sign: 'none' })}
                          </span>
                          <span
                            className={
                              highUsage ? 'font-semibold text-[var(--tone-expense)]' : ''
                            }
                          >
                            已用 {formatPercent(usageRate)}
                          </span>
                        </div>
                      </>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </GroupedCard>
      </div>
    </div>
  );
};
