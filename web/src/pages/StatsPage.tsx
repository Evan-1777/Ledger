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
  FilterChip,
  GroupedCard,
  HeroBand,
  HeroMetric,
  PageHeader,
  PAGE_WIDTH,
  ProgressRail,
  SegmentedControl,
  SheetDialog,
  Skeleton,
} from '../components/primitives';
import { DonutChart, TrendChart, chartColor } from '../components/Charts';
import {
  AlertTriangleIcon,
  CalendarIcon,
  FilterIcon,
  StatsIcon,
  UndoIcon,
} from '../components/Icons';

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
  const hasDraftFilter =
    draft.preset !== 'month' || Boolean(draft.categoryId || draft.tagId);
  const canResetFilter = hasDraftFilter || hasCustomFilter;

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
    setDraft({ preset: 'month', start: monthRange.start, end: monthRange.end });
    setDateError(null);
    if (hasCustomFilter) {
      setPreset('month');
      setSelectedCategoryId(null);
      setStatsQuery({ start: monthRange.start, end: monthRange.end });
      setFilterOpen(false);
    }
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
    <>
      <PageHeader title="统计" actions={
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <SegmentedControl items={PERSPECTIVE_ITEMS} value={perspective} onChange={(next) => {
            setPerspective(next as Perspective);
            setSelectedCategoryId(null);
          }} ariaLabel="统计视角" />
          <button type="button" onClick={openFilterSheet} aria-label="筛选统计区间与维度" aria-pressed={hasCustomFilter} className="inline-flex min-h-[44px] lg:min-h-[38px] min-w-0 items-center gap-2 rounded-[var(--r-pill)] bg-[var(--bg-surface)] shadow-[var(--shadow-card)] px-3 text-left text-[13px] font-semibold hover:bg-[var(--bg-fill)]">
            <CalendarIcon size={16} className="shrink-0 text-[var(--accent-text)]" />
            <span className="min-w-0 break-words">{rangeSummaryLabel} · {dimensionSummary}</span>
            <FilterIcon size={15} className="shrink-0 text-[var(--accent-text)]" />
          </button>
        </div>
      } />
      <div className={`${PAGE_WIDTH} space-y-5`}>
      {/* 4 states */}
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
            <HeroBand
              primary={<>
                <div className="text-[13px] font-medium text-[var(--label-secondary)]">区间净结余</div>
                <div className={`mt-1 break-words text-[36px] font-bold leading-tight tracking-tight tabular-nums sm:text-[40px] ${rangeStats.balance < 0 ? 'text-[var(--tone-expense)]' : ''}`}>
                  {formatMoney(rangeStats.balance, { sign: rangeStats.balance < 0 ? 'auto' : 'none' })}
                </div>
                {!hasDimensionFilter && savingsRate !== null && <Badge tone={savingsRate >= 0 ? 'income' : 'expense'} className="mt-2">储蓄率 {formatPercent(savingsRate)}</Badge>}
              </>}
              metrics={<>
                <HeroMetric label={perspective === 'expense' ? '本期支出' : '本期收入'}>
                  {formatMoney(currentTotal, { sign: 'none' })}
                  <span className="mt-1 block" title={`上期 ${formatMoney(previousTotal, { sign: 'none' })}`}>
                    <Badge tone={mom === null ? 'neutral' : (perspective === 'expense' ? mom <= 0 : mom >= 0) ? 'income' : 'expense'}>
                      较上期 {mom === null ? '—' : `${mom >= 0 ? '+' : ''}${mom.toFixed(1)}%`}
                    </Badge>
                  </span>
                </HeroMetric>
                <HeroMetric label="日均金额">{formatMoney(avgDaily, { sign: 'none' })}</HeroMetric>
                <HeroMetric label={perspective === 'expense' ? '支出笔数' : '收入笔数'}>
                  {currentCount}<span className="ml-1.5 text-[12px] font-normal text-[var(--label-secondary)]">· {days} 天</span>
                </HeroMetric>
              </>}
              footer={<ProgressRail value={expenseRatio} color="var(--tone-expense)" secondaryColor={totalFlow > 0 ? 'var(--tone-income)' : undefined} />}
            />

            {/* Charts grid: Donut + 6-month Trend */}
            <div className="grid grid-cols-1 items-stretch gap-4 lg:grid-cols-2">
              <GroupedCard className="p-4 sm:p-5">
                <h3 className="m-0 text-[15px] font-semibold text-[var(--label-primary)] mb-3">
                  {perspective === 'expense' ? '支出分类构成' : '收入分类构成'}
                </h3>
                <DonutChart
                  items={categoryItems}
                  title="合计"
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

              <GroupedCard className="p-4 sm:p-5">
                <h3 className="m-0 text-[15px] font-semibold text-[var(--label-primary)] mb-3">
                  近 6 个月趋势
                </h3>
                <TrendChart data={rangeStats.monthly_trends ?? []} />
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
                <div className="grid gap-x-10 gap-y-4 md:grid-cols-2">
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

      </div>
      {/* Range & dimension filter SheetDialog */}
      <SheetDialog
        open={filterOpen}
        onClose={() => setFilterOpen(false)}
        title="统计口径筛选"
        variant="drawer"
        footer={
          <div className="flex items-center gap-3">
            <Button
              type="button"
              variant="secondary"
              size="lg"
              disabled={!canResetFilter}
              onClick={resetFilterDraft}
              className="min-w-[100px]"
            >
              <UndoIcon size={15} />
              <span>重置</span>
            </Button>
            <Button
              type="button"
              variant="primary"
              size="lg"
              onClick={applyFilterDraft}
              className="flex-1 min-w-0"
            >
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
                <FilterChip
                  key={item.key}
                  label={item.label}
                  active={draft.preset === item.key}
                  onClick={() => handleSelectPreset(item.key)}
                />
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
                    className="w-full h-10 px-3 rounded-xl bg-[var(--bg-grouped)] border border-[var(--separator)] text-[14px] text-[var(--label-primary)] tabular-nums outline-none focus:border-[var(--accent)] focus:ring-2 focus:ring-[var(--accent-soft)] transition-shadow"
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
                    className="w-full h-10 px-3 rounded-xl bg-[var(--bg-grouped)] border border-[var(--separator)] text-[14px] text-[var(--label-primary)] tabular-nums outline-none focus:border-[var(--accent)] focus:ring-2 focus:ring-[var(--accent-soft)] transition-shadow"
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
                <FilterChip
                  label="全部维度"
                  active={!draft.categoryId}
                  onClick={() =>
                    setDraft((prev) => ({ ...prev, categoryId: undefined, tagId: undefined }))
                  }
                />
                {nonSystemCategories.map((cat) => (
                  <FilterChip
                    key={cat.id}
                    label={cat.name}
                    active={draft.categoryId === cat.id}
                    onClick={() =>
                      setDraft((prev) => ({
                        ...prev,
                        categoryId: cat.id,
                        tagId: prev.categoryId === cat.id ? prev.tagId : undefined,
                      }))
                    }
                  />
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
                <FilterChip
                  label="全部标签"
                  active={!draft.tagId}
                  onClick={() => setDraft((prev) => ({ ...prev, tagId: undefined }))}
                />
                {draftSelectedCategory.tags.map((tag) => (
                  <FilterChip
                    key={tag.id}
                    label={tag.name}
                    active={draft.tagId === tag.id}
                    onClick={() => setDraft((prev) => ({ ...prev, tagId: tag.id }))}
                  />
                ))}
              </div>
            </div>
          )}
        </div>
      </SheetDialog>
    </>
  );
};
