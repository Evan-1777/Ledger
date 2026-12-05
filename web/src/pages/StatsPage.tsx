import { useMemo, useState } from 'react';
import type { FC } from 'react';
import { formatMoney, formatPercent } from '../lib/format';
import {
  buildStatsDimensionSummary,
  dailyAverage,
  monthOverMonth,
  ratioOf,
  resolveStatsRange,
  statsRangeLabel,
} from './statsUtils';
import type { StatsRangePreset } from './statsUtils';
import { useLedger } from '../state/LedgerContext';
import { useAppShell } from '../components/AppShell';
import {
  Badge,
  Button,
  EmptyState,
  ErrorState,
  GroupedCard,
  ProgressRail,
  SegmentedControl,
  SheetDialog,
  Skeleton,
} from '../components/primitives';
import { DonutChart, TrendChart, chartColor } from '../components/Charts';
import { AlertTriangleIcon, CalendarIcon, FilterIcon, StatsIcon } from '../components/Icons';

type Perspective = 'expense' | 'income';

const PERSPECTIVE_ITEMS = [
  { key: 'expense', label: '支出' },
  { key: 'income', label: '收入' },
];

const RANGE_PRESETS: { key: StatsRangePreset; label: string }[] = [
  { key: 'week', label: '本周' },
  { key: 'month', label: '本月' },
  { key: 'lastMonth', label: '上月' },
  { key: 'last30', label: '近 30 天' },
  { key: 'custom', label: '自定义' },
];

interface StatsFilterDraft {
  preset: StatsRangePreset;
  start: string;
  end: string;
  categoryId?: number;
  tagId?: number;
}

export const StatsPage: FC = () => {
  const ledger = useLedger();
  const shell = useAppShell();
  const {
    categories,
    rangeStats,
    statsQuery,
    rangeLoading,
    rangeLoaded,
    rangeError,
    setStatsQuery,
    refreshRangeStats,
  } = ledger;

  const [perspective, setPerspective] = useState<Perspective>('expense');
  const [preset, setPreset] = useState<StatsRangePreset>('month');
  const [selectedCategoryId, setSelectedCategoryId] = useState<number | null>(null);
  const [filterOpen, setFilterOpen] = useState(false);
  const [draft, setDraft] = useState<StatsFilterDraft>(() => {
    const initial = resolveStatsRange('month');
    return { preset: 'month', start: initial.start, end: initial.end };
  });
  const [dateError, setDateError] = useState<string | null>(null);

  const nonSystemCategories = useMemo(
    () => categories.filter((c) => c.type !== 'system'),
    [categories]
  );

  const activeRange = useMemo(() => {
    if (statsQuery.start && statsQuery.end) {
      return resolveStatsRange('custom', { start: statsQuery.start, end: statsQuery.end });
    }
    return resolveStatsRange(preset);
  }, [preset, statsQuery.start, statsQuery.end]);

  const rangeSummaryLabel = statsRangeLabel(preset, activeRange);
  const dimensionSummary = useMemo(
    () => buildStatsDimensionSummary(statsQuery, categories),
    [statsQuery, categories]
  );
  const hasDimensionFilter = Boolean(statsQuery.categoryId || statsQuery.tagId);
  const hasCustomFilter = preset !== 'month' || hasDimensionFilter;

  const openFilterSheet = () => {
    setDraft({
      preset,
      start: statsQuery.start ?? activeRange.start,
      end: statsQuery.end ?? activeRange.end,
      categoryId: statsQuery.categoryId,
      tagId: statsQuery.tagId,
    });
    setDateError(null);
    setFilterOpen(true);
  };

  const handleSelectPreset = (nextPreset: StatsRangePreset) => {
    setDateError(null);
    if (nextPreset === 'custom') {
      setDraft((prev) => ({ ...prev, preset: 'custom' }));
      return;
    }
    const r = resolveStatsRange(nextPreset);
    setDraft((prev) => ({
      ...prev,
      preset: nextPreset,
      start: r.start,
      end: r.end,
    }));
  };

  const applyFilterDraft = () => {
    if (draft.preset === 'custom') {
      if (!draft.start || !draft.end) {
        setDateError('请选择完整的起止日期');
        return;
      }
      if (draft.start > draft.end) {
        setDateError('开始日期不能晚于结束日期');
        return;
      }
    }
    const resolved =
      draft.preset === 'custom'
        ? { start: draft.start, end: draft.end }
        : resolveStatsRange(draft.preset);

    setPreset(draft.preset);
    setSelectedCategoryId(null);
    setStatsQuery({
      start: resolved.start,
      end: resolved.end,
      categoryId: draft.categoryId,
      tagId: draft.categoryId ? draft.tagId : undefined,
    });
    setFilterOpen(false);
  };

  const resetFilterDraft = () => {
    const monthRange = resolveStatsRange('month');
    setPreset('month');
    setSelectedCategoryId(null);
    setDraft({ preset: 'month', start: monthRange.start, end: monthRange.end });
    setDateError(null);
    setStatsQuery({ start: monthRange.start, end: monthRange.end });
    setFilterOpen(false);
  };

  const draftSelectedCategory = useMemo(
    () => nonSystemCategories.find((c) => c.id === draft.categoryId) ?? null,
    [nonSystemCategories, draft.categoryId]
  );

  // Derived metrics for current perspective
  const currentTotal =
    perspective === 'expense' ? (rangeStats?.expense ?? 0) : (rangeStats?.income ?? 0);
  const previousTotal =
    perspective === 'expense'
      ? (rangeStats?.previous_expense ?? 0)
      : (rangeStats?.previous_income ?? 0);
  const currentCount =
    perspective === 'expense'
      ? (rangeStats?.expense_count ?? 0)
      : (rangeStats?.income_count ?? 0);
  const totalCount = (rangeStats?.expense_count ?? 0) + (rangeStats?.income_count ?? 0);
  const days = Math.max(1, rangeStats?.days ?? activeRange.days);
  const avgDaily = dailyAverage(currentTotal, days);
  const mom = monthOverMonth(currentTotal, previousTotal);

  const categoryItems =
    perspective === 'expense'
      ? (rangeStats?.category_distribution ?? [])
      : (rangeStats?.income_category_distribution ?? []);
  const paymentItems =
    perspective === 'expense'
      ? (rangeStats?.payment_distribution ?? [])
      : (rangeStats?.income_payment_distribution ?? []);

  const totalFlow = (rangeStats?.expense ?? 0) + (rangeStats?.income ?? 0);
  const expenseRatio = totalFlow > 0 ? ratioOf(rangeStats?.expense ?? 0, totalFlow) : 0;
  const savingsRate =
    (rangeStats?.income ?? 0) > 0
      ? ratioOf(rangeStats?.balance ?? 0, rangeStats?.income ?? 0)
      : null;

  const isZeroState =
    rangeLoaded &&
    rangeStats !== null &&
    rangeStats.expense === 0 &&
    rangeStats.income === 0 &&
    totalCount === 0;

  return (
    <div className="space-y-4">
      {/* Top scope bar */}
      <div className="flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={openFilterSheet}
          aria-label="筛选统计区间与维度"
          className="flex-1 min-w-0 h-11 lg:h-10 px-3.5 rounded-2xl bg-[var(--bg-surface)] border border-[var(--separator)] flex items-center justify-between gap-2 text-left hover:bg-[var(--bg-fill)] transition-colors cursor-pointer"
        >
          <span className="inline-flex items-center gap-2 min-w-0">
            <CalendarIcon size={16} className="text-[var(--accent)] flex-shrink-0" />
            <span className="text-[14px] font-semibold text-[var(--label-primary)] truncate">
              {rangeSummaryLabel} · {dimensionSummary}
            </span>
          </span>
          <span className="inline-flex items-center gap-1.5 text-[13px] font-medium text-[var(--accent)] flex-shrink-0">
            <FilterIcon size={15} />
            <span>口径</span>
            {hasCustomFilter && (
              <span aria-hidden="true" className="w-2 h-2 rounded-full bg-[var(--accent)]" />
            )}
          </span>
        </button>
      </div>

      {/* Perspective switcher (never resets range/dimension filters) */}
      <SegmentedControl
        items={PERSPECTIVE_ITEMS}
        value={perspective}
        onChange={(next) => {
          setPerspective(next as Perspective);
          setSelectedCategoryId(null);
        }}
        className="w-full"
        ariaLabel="统计视角"
      />

      {/* 4 states */}
      {rangeLoading && !rangeLoaded && !rangeStats ? (
        <div className="space-y-4">
          <GroupedCard className="p-5 space-y-3">
            <Skeleton className="h-3.5 w-24" />
            <Skeleton className="h-9 w-44" />
            <Skeleton className="h-2 w-full rounded-full" />
          </GroupedCard>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            {[0, 1, 2, 3].map((i) => (
              <GroupedCard key={i} className="p-4 space-y-2">
                <Skeleton className="h-3 w-16" />
                <Skeleton className="h-6 w-24" />
              </GroupedCard>
            ))}
          </div>
        </div>
      ) : rangeError && !rangeStats ? (
        <ErrorState
          title="统计数据加载失败"
          message={rangeError}
          onRetry={() => void refreshRangeStats()}
        />
      ) : isZeroState ? (
        <EmptyState
          icon={<StatsIcon size={24} />}
          title="当前口径下暂无交易数据"
          action={
            hasCustomFilter
              ? { label: '恢复本月全部', onClick: resetFilterDraft }
              : undefined
          }
        />
      ) : (
        rangeStats && (
          <>
            {/* Balance Hero Card */}
            <GroupedCard className="p-5 space-y-4">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <div className="text-[12.5px] font-medium text-[var(--label-secondary)]">
                    区间净结余
                  </div>
                  <div
                    className={`mt-1 text-[32px] leading-[1.1] font-bold tracking-[-0.025em] tabular-nums ${
                      rangeStats.balance < 0
                        ? 'text-[var(--tone-expense)]'
                        : 'text-[var(--label-primary)]'
                    }`}
                  >
                    {formatMoney(rangeStats.balance, {
                      sign: rangeStats.balance < 0 ? 'auto' : 'none',
                    })}
                  </div>
                </div>

                {hasDimensionFilter ? (
                  <Badge tone="accent">共 {totalCount} 笔</Badge>
                ) : (
                  <Badge tone={savingsRate !== null && savingsRate >= 0 ? 'income' : 'expense'}>
                    储蓄率 {savingsRate !== null ? formatPercent(savingsRate) : '—'}
                  </Badge>
                )}
              </div>

              <div className="grid grid-cols-2 gap-3 pt-1">
                <div>
                  <div className="text-[12px] text-[var(--label-secondary)]">区间收入</div>
                  <div className="mt-0.5 text-[16px] font-semibold tabular-nums text-[var(--tone-income)]">
                    {formatMoney(rangeStats.income, { sign: 'none', withCurrency: false })}
                  </div>
                </div>
                <div className="text-right">
                  <div className="text-[12px] text-[var(--label-secondary)]">区间支出</div>
                  <div className="mt-0.5 text-[16px] font-semibold tabular-nums text-[var(--tone-expense)]">
                    {formatMoney(rangeStats.expense, { sign: 'none', withCurrency: false })}
                  </div>
                </div>
              </div>

              <ProgressRail value={expenseRatio} color="var(--tone-expense)" />
            </GroupedCard>

            {/* 4 equal-height metrics */}
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
              <MetricCard
                label={perspective === 'expense' ? '本期支出' : '本期收入'}
                value={formatMoney(currentTotal, { sign: 'none' })}
                valueTone={perspective === 'expense' ? 'expense' : 'income'}
                footnote={
                  mom === null
                    ? '较上期 —'
                    : `较上期 ${mom >= 0 ? '+' : ''}${mom.toFixed(1)}%`
                }
                footnoteTone={
                  mom === null
                    ? 'neutral'
                    : perspective === 'expense'
                      ? mom > 0
                        ? 'expense'
                        : 'income'
                      : mom >= 0
                        ? 'income'
                        : 'expense'
                }
              />
              <MetricCard
                label={perspective === 'expense' ? '上期支出' : '上期收入'}
                value={formatMoney(previousTotal, { sign: 'none' })}
                footnote={`共 ${days} 天口径`}
              />
              <MetricCard
                label="日均金额"
                value={formatMoney(avgDaily, { sign: 'none' })}
                footnote={`${days} 天日均`}
              />
              <MetricCard
                label={perspective === 'expense' ? '支出笔数' : '收入笔数'}
                value={`${currentCount}`}
                footnote={perspective === 'expense' ? '不含已退款' : '不含已退款'}
              />
            </div>

            {/* Charts grid: Donut + 6-month Trend */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <GroupedCard className="p-4 sm:p-5">
                <DonutChart
                  items={categoryItems}
                  title={perspective === 'expense' ? '支出分类构成' : '收入分类构成'}
                  emptyLabel={perspective === 'expense' ? '暂无支出分类数据' : '暂无收入分类数据'}
                  total={currentTotal}
                  perspective={perspective}
                  selectedCategoryId={selectedCategoryId}
                  onSelectCategory={setSelectedCategoryId}
                  onViewStream={(cat) =>
                    shell.navigateToStreamWithFilter({
                      type: perspective,
                      categoryId: cat.id,
                    })
                  }
                />
              </GroupedCard>

              <GroupedCard className="p-4 sm:p-5 flex flex-col justify-between">
                <div>
                  <h3 className="m-0 text-[15px] font-semibold text-[var(--label-primary)] mb-3">
                    近 6 个月趋势
                  </h3>
                  <TrendChart data={rangeStats.monthly_trends ?? []} />
                </div>
              </GroupedCard>
            </div>

            {/* Payment channel distribution */}
            <GroupedCard className="p-4 sm:p-5 space-y-3">
              <h3 className="m-0 text-[15px] font-semibold text-[var(--label-primary)]">
                {perspective === 'expense' ? '支出渠道分布' : '收入渠道分布'}
              </h3>
              {paymentItems.length === 0 ? (
                <div className="py-6 text-center text-[13.5px] text-[var(--label-secondary)]">
                  暂无渠道统计
                </div>
              ) : (
                <div className="space-y-3">
                  {paymentItems.map((pm, idx) => (
                    <div key={pm.id} className="space-y-1.5">
                      <div className="flex items-baseline justify-between gap-3">
                        <span className="text-[14px] font-medium text-[var(--label-primary)] truncate">
                          {pm.name}
                        </span>
                        <span className="flex items-baseline gap-2 flex-shrink-0 tabular-nums">
                          <span className="text-[14px] font-semibold text-[var(--label-primary)]">
                            {formatMoney(pm.amount, { sign: 'none' })}
                          </span>
                          <span className="text-[12px] text-[var(--label-tertiary)] w-11 text-right">
                            {formatPercent(pm.percentage)}
                          </span>
                        </span>
                      </div>
                      <ProgressRail
                        value={pm.percentage}
                        color={chartColor(idx, perspective)}
                      />
                    </div>
                  ))}
                </div>
              )}
            </GroupedCard>
          </>
        )
      )}

      {/* Range & dimension filter SheetDialog */}
      <SheetDialog
        open={filterOpen}
        onClose={() => setFilterOpen(false)}
        title="统计口径筛选"
        footer={
          <div className="flex items-center gap-2.5">
            <Button type="button" variant="secondary" onClick={resetFilterDraft}>
              重置
            </Button>
            <Button type="button" variant="primary" fullWidth onClick={applyFilterDraft}>
              应用筛选
            </Button>
          </div>
        }
      >
        <div className="px-5 py-4 space-y-5">
          {/* Range presets */}
          <div className="space-y-2">
            <div className="text-[13px] font-semibold text-[var(--label-secondary)]">时间区间</div>
            <div className="flex flex-wrap gap-2">
              {RANGE_PRESETS.map((item) => (
                <button
                  key={item.key}
                  type="button"
                  aria-pressed={draft.preset === item.key}
                  onClick={() => handleSelectPreset(item.key)}
                  className={`px-3.5 py-1.5 rounded-full text-[13px] font-medium transition-colors cursor-pointer ${
                    draft.preset === item.key
                      ? 'bg-[var(--accent-fill)] text-white'
                      : 'bg-[var(--bg-fill)] text-[var(--label-primary)] hover:bg-[var(--bg-fill-hover)]'
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </div>
          </div>

          {/* Custom date inputs */}
          {draft.preset === 'custom' && (
            <div className="space-y-2">
              <div className="grid grid-cols-2 gap-3">
                <label className="block space-y-1">
                  <span className="text-[12.5px] font-medium text-[var(--label-secondary)]">
                    开始日期
                  </span>
                  <input
                    type="date"
                    aria-label="开始日期"
                    value={draft.start}
                    onChange={(e) => {
                      setDraft((prev) => ({ ...prev, start: e.target.value }));
                      setDateError(null);
                    }}
                    className="w-full h-10 px-3 rounded-xl bg-[var(--bg-grouped)] border border-[var(--separator)] text-[14px] text-[var(--label-primary)] tabular-nums"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-[12.5px] font-medium text-[var(--label-secondary)]">
                    结束日期
                  </span>
                  <input
                    type="date"
                    aria-label="结束日期"
                    value={draft.end}
                    onChange={(e) => {
                      setDraft((prev) => ({ ...prev, end: e.target.value }));
                      setDateError(null);
                    }}
                    className="w-full h-10 px-3 rounded-xl bg-[var(--bg-grouped)] border border-[var(--separator)] text-[14px] text-[var(--label-primary)] tabular-nums"
                  />
                </label>
              </div>
              {dateError && (
                <div
                  role="alert"
                  className="flex items-center gap-1.5 text-[12.5px] font-medium text-[var(--tone-expense)]"
                >
                  <AlertTriangleIcon size={14} />
                  <span>{dateError}</span>
                </div>
              )}
            </div>
          )}

          {/* Category filter */}
          {nonSystemCategories.length > 0 && (
            <div className="space-y-2">
              <div className="text-[13px] font-semibold text-[var(--label-secondary)]">分类维度</div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  aria-pressed={!draft.categoryId}
                  onClick={() =>
                    setDraft((prev) => ({ ...prev, categoryId: undefined, tagId: undefined }))
                  }
                  className={`px-3 py-1.5 rounded-full text-[13px] font-medium transition-colors cursor-pointer ${
                    !draft.categoryId
                      ? 'bg-[var(--accent-fill)] text-white'
                      : 'bg-[var(--bg-fill)] text-[var(--label-primary)] hover:bg-[var(--bg-fill-hover)]'
                  }`}
                >
                  全部维度
                </button>
                {nonSystemCategories.map((cat) => (
                  <button
                    key={cat.id}
                    type="button"
                    aria-pressed={draft.categoryId === cat.id}
                    onClick={() =>
                      setDraft((prev) => ({
                        ...prev,
                        categoryId: cat.id,
                        tagId: prev.categoryId === cat.id ? prev.tagId : undefined,
                      }))
                    }
                    className={`px-3 py-1.5 rounded-full text-[13px] font-medium transition-colors cursor-pointer ${
                      draft.categoryId === cat.id
                        ? 'bg-[var(--accent-fill)] text-white'
                        : 'bg-[var(--bg-fill)] text-[var(--label-primary)] hover:bg-[var(--bg-fill-hover)]'
                    }`}
                  >
                    {cat.name}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Progressive Tag filter */}
          {draftSelectedCategory && draftSelectedCategory.tags.length > 0 && (
            <div className="space-y-2">
              <div className="text-[13px] font-semibold text-[var(--label-secondary)]">
                细分标签 · {draftSelectedCategory.name}
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  aria-pressed={!draft.tagId}
                  onClick={() => setDraft((prev) => ({ ...prev, tagId: undefined }))}
                  className={`px-3 py-1.5 rounded-full text-[13px] font-medium transition-colors cursor-pointer ${
                    !draft.tagId
                      ? 'bg-[var(--accent-fill)] text-white'
                      : 'bg-[var(--bg-fill)] text-[var(--label-primary)] hover:bg-[var(--bg-fill-hover)]'
                  }`}
                >
                  全部标签
                </button>
                {draftSelectedCategory.tags.map((tag) => (
                  <button
                    key={tag.id}
                    type="button"
                    aria-pressed={draft.tagId === tag.id}
                    onClick={() => setDraft((prev) => ({ ...prev, tagId: tag.id }))}
                    className={`px-3 py-1.5 rounded-full text-[13px] font-medium transition-colors cursor-pointer ${
                      draft.tagId === tag.id
                        ? 'bg-[var(--accent-fill)] text-white'
                        : 'bg-[var(--bg-fill)] text-[var(--label-primary)] hover:bg-[var(--bg-fill-hover)]'
                    }`}
                  >
                    {tag.name}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      </SheetDialog>
    </div>
  );
};

interface MetricCardProps {
  label: string;
  value: string;
  footnote: string;
  valueTone?: 'default' | 'expense' | 'income';
  footnoteTone?: 'neutral' | 'expense' | 'income';
}

const MetricCard: FC<MetricCardProps> = ({
  label,
  value,
  footnote,
  valueTone = 'default',
  footnoteTone = 'neutral',
}) => {
  const valueColor =
    valueTone === 'expense'
      ? 'text-[var(--tone-expense)]'
      : valueTone === 'income'
        ? 'text-[var(--tone-income)]'
        : 'text-[var(--label-primary)]';
  const footColor =
    footnoteTone === 'expense'
      ? 'text-[var(--tone-expense)]'
      : footnoteTone === 'income'
        ? 'text-[var(--tone-income)]'
        : 'text-[var(--label-tertiary)]';

  return (
    <GroupedCard className="p-4 flex flex-col justify-between min-h-[96px]">
      <div className="text-[12.5px] font-medium text-[var(--label-secondary)]">{label}</div>
      <div className={`mt-1.5 text-[20px] font-bold tracking-[-0.015em] tabular-nums ${valueColor}`}>
        {value}
      </div>
      <div className={`mt-1 text-[12px] font-medium tabular-nums ${footColor}`}>{footnote}</div>
    </GroupedCard>
  );
};
