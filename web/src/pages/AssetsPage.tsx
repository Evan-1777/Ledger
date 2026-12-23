import { useMemo, useState } from 'react';
import type { FC } from 'react';
import { formatMoney, formatPercent } from '../lib/format';
import { useAppShell } from '../components/AppShell';
import { donutColor } from '../lib/palette';
import { BankIcon, CreditCardIcon, EyeIcon, EyeOffIcon, WarningIcon } from '../components/Icons';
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
  Skeleton,
} from '../components/primitives';
import { useLedger } from '../state/LedgerContext';
import { usePreferences } from '../state/PreferencesContext';
import { deriveAssets } from './assetsUtils';

const MASK = '••••';

export const AssetsPage: FC = () => {
  const { statsSummary, statsLoading, statsLoaded, statsError, refreshStatsSummary } = useLedger();
  const { assetsHidden, toggleAssetsHidden } = usePreferences();
  const { navigateToSettings } = useAppShell();
  const [activeIndex, setActiveIndex] = useState<number | null>(null);

  const derived = useMemo(
    () => (statsSummary ? deriveAssets(statsSummary.asset_summary) : null),
    [statsSummary]
  );

  const renderMoney = (value: number, opts?: { sign?: 'auto' | 'none'; withCurrency?: boolean }) =>
    assetsHidden ? MASK : formatMoney(value, { sign: opts?.sign ?? 'none', withCurrency: opts?.withCurrency ?? false });

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        title="资产概览"
        trailing={
          <Button variant="secondary" size="sm" onClick={() => navigateToSettings('channels')}>
            管理渠道
          </Button>
        }
      />

      {statsError && !statsLoaded ? (
        <ErrorState message={statsError} onRetry={() => void refreshStatsSummary()} />
      ) : !statsLoaded && statsLoading ? (
        <div className="flex flex-col gap-4">
          <Skeleton className="h-44 w-full rounded-[var(--ui-radius-card)]" />
          <div className="grid grid-cols-1 gap-4 min-[840px]:grid-cols-2">
            <Skeleton className="h-56 w-full rounded-[var(--ui-radius-card)]" />
            <Skeleton className="h-56 w-full rounded-[var(--ui-radius-card)]" />
          </div>
        </div>
      ) : derived ? (
        <>
          <HeroBand
            eyebrow="净资产"
            primary={
              <span>
                {!assetsHidden ? (
                  <span className="mr-0.5 text-[22px] font-medium text-[var(--ui-text-muted)]">¥</span>
                ) : null}
                {renderMoney(derived.netAssets, { sign: 'auto', withCurrency: false })}
              </span>
            }
            action={
              <IconButton
                label={assetsHidden ? '显示金额' : '隐藏金额'}
                showTooltip
                onClick={toggleAssetsHidden}
              >
                {assetsHidden ? <EyeOffIcon size={17} /> : <EyeIcon size={17} />}
              </IconButton>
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
                value:
                  assetsHidden
                    ? MASK
                    : derived.debtRatio === null
                      ? '—'
                      : formatPercent(derived.debtRatio),
                tone: 'muted',
              },
            ]}
            footer={
              derived.assets.some((a) => a.share > 0) ? (
                <div className="flex flex-col gap-1.5">
                  <div
                    aria-label="正余额资产分布"
                    className="flex h-2 w-full overflow-hidden rounded-[var(--ui-radius-pill)] bg-[var(--ui-control-track)]"
                  >
                    {derived.assets.map((ch, idx) =>
                      ch.share > 0 ? (
                        <div
                          key={ch.id}
                          style={{
                            width: `${ch.share}%`,
                            backgroundColor: donutColor(idx),
                            opacity: activeIndex !== null && activeIndex !== idx ? 0.3 : 1,
                          }}
                          className="h-full transition-opacity duration-150"
                        />
                      ) : null
                    )}
                  </div>
                </div>
              ) : null
            }
          />

          {derived.assets.length === 0 && derived.liabilities.length === 0 ? (
            <EmptyState
              icon={<BankIcon size={22} />}
              title="暂无资产或负债渠道"
              action={
                <Button variant="primary" onClick={() => navigateToSettings('channels')}>
                  添加渠道
                </Button>
              }
            />
          ) : (
            <div className="grid grid-cols-1 gap-5 min-[840px]:grid-cols-2">
              {/* Asset Channels */}
              <GroupedCard
                title={
                  <span className="inline-flex items-center gap-2">
                    <BankIcon size={15} className="text-[var(--ui-text-muted)]" />
                    资产渠道
                  </span>
                }
                trailing={
                  <span className="num text-[13px] font-semibold text-[var(--ui-text-secondary)]">
                    {assetsHidden ? MASK : `¥${renderMoney(derived.totalAssets)}`}
                  </span>
                }
              >
                {derived.assets.length === 0 ? (
                  <p className="px-4 py-8 text-center text-[13px] text-[var(--ui-text-muted)]">
                    暂无资产渠道
                  </p>
                ) : (
                  <ul className="divide-y divide-[var(--ui-border-subtle)]">
                    {derived.assets.map((ch, idx) => {
                      const canHighlight = ch.share > 0;
                      const isOverdrawn = ch.remaining_balance < 0;
                      return (
                        <li
                          key={ch.id}
                          onMouseEnter={() => canHighlight && setActiveIndex(idx)}
                          onMouseLeave={() => setActiveIndex(null)}
                          className="flex items-center justify-between gap-3 px-4 py-3 transition-colors hover:bg-[var(--ui-surface-interactive-hover)]/45"
                        >
                          <div className="flex min-w-0 items-center gap-2.5">
                            <span
                              aria-hidden="true"
                              className="h-2.5 w-2.5 shrink-0 rounded-full"
                              style={{
                                backgroundColor: canHighlight
                                  ? donutColor(idx)
                                  : 'var(--ui-border-strong)',
                              }}
                            />
                            <div className="min-w-0">
                              <div className="truncate text-[14px] font-medium text-[var(--ui-text-primary)]">
                                {ch.name}
                              </div>
                              {canHighlight ? (
                                <div className="num text-[12px] text-[var(--ui-text-muted)]">
                                  占比 {formatPercent(ch.share)}
                                </div>
                              ) : isOverdrawn ? (
                                <div className="text-[12px] text-[var(--ui-status-danger-fg)]">
                                  已透支
                                </div>
                              ) : null}
                            </div>
                          </div>
                          <span
                            className="num shrink-0 text-[15px] font-semibold"
                            style={{
                              color: isOverdrawn
                                ? 'var(--ui-status-danger-fg)'
                                : 'var(--ui-text-primary)',
                            }}
                          >
                            {assetsHidden
                              ? MASK
                              : `${isOverdrawn ? '−' : ''}${renderMoney(ch.remaining_balance)}`}
                          </span>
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
                    <CreditCardIcon size={15} className="text-[var(--ui-text-muted)]" />
                    负债渠道
                  </span>
                }
                trailing={
                  <span className="num text-[13px] font-semibold text-[var(--ui-text-secondary)]">
                    {assetsHidden ? MASK : `¥${renderMoney(derived.totalLiabilities)}`}
                  </span>
                }
              >
                {derived.liabilities.length === 0 ? (
                  <p className="px-4 py-8 text-center text-[13px] text-[var(--ui-text-muted)]">
                    暂无负债渠道
                  </p>
                ) : (
                  <ul className="divide-y divide-[var(--ui-border-subtle)]">
                    {derived.liabilities.map((ch) => {
                      const highUsage = ch.credit_limit > 0 && ch.usage_rate >= 80;
                      return (
                        <li key={ch.id} className="flex flex-col gap-2 px-4 py-3.5">
                          <div className="flex items-center justify-between gap-3">
                            <div className="flex min-w-0 items-center gap-2">
                              <span className="truncate text-[14px] font-medium text-[var(--ui-text-primary)]">
                                {ch.name}
                              </span>
                              {highUsage ? (
                                <Badge tone="danger">
                                  <WarningIcon size={11} />
                                  高使用率
                                </Badge>
                              ) : null}
                            </div>
                            <span
                              className="num shrink-0 text-[15px] font-semibold"
                              style={{
                                color:
                                  ch.current_debt > 0
                                    ? 'var(--fin-expense)'
                                    : 'var(--ui-text-primary)',
                              }}
                            >
                              {assetsHidden ? MASK : renderMoney(ch.current_debt)}
                            </span>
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
                                height={5}
                                ariaLabel={`${ch.name} 信用额度使用率`}
                              />
                              <div className="num flex items-center justify-between text-[12px] text-[var(--ui-text-muted)]">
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
        </>
      ) : null}
    </div>
  );
};
