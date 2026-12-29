import { useMemo, useState } from 'react';
import type { FC } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowUpRight,
  ChevronDown,
  ChevronRight,
  Plus,
  SlidersHorizontal,
  Trash2,
} from 'lucide-react';
import { Button, SegmentedControl } from '../ui';
import type { SegmentedOption } from '../ui';
import { api } from '../lib/api';
import type { BudgetProgress } from '../lib/api';
import { formatMoney, formatPercent } from '../lib/format';
import { lifecycle } from '../native/lifecycle';
import {
  buildStatsDimensionSummary,
  dailyAverage,
  monthOverMonth,
  resolveStatsRange,
  statsRangeLabel,
} from './statsUtils';
import type { StatsRangePreset } from './statsUtils';
import { useLedger } from '../state/LedgerContext';
import { useSession } from '../state/SessionContext';
import { useAppShell } from '../components/AppShell';
import { MonthlyTrendChart } from '../components/Charts';
import {
  CategoryAvatar,
  CircularProgressRing,
  EmptyState,
  ErrorState,
  FittedSheet,
  getCategoryTone,
  MobileHeader,
  MoneyText,
  ProgressBar,
  SectionLabel,
  Skeleton,
} from '../components/primitives';

const MODE_OPTIONS: readonly SegmentedOption<'expense' | 'income'>[] = [
  { id: 'expense', label: '支出' },
  { id: 'income', label: '收入' },
];

const PRESET_LIST: ReadonlyArray<{ id: StatsRangePreset; label: string }> = [
  { id: 'week', label: '本周' },
  { id: 'month', label: '本月' },
  { id: 'lastMonth', label: '上月' },
  { id: 'last30', label: '近30天' },
  { id: 'custom', label: '自定义' },
];

export const StatsPage: FC = () => {
  const { serverKey } = useSession();
  const queryClient = useQueryClient();
  const {
    categories,
    statsSummary,
    rangeStats,
    statsQuery,
    rangeLoading,
    rangeLoaded,
    rangeError,
    setStatsQuery,
    refreshRangeStats,
    showToast,
  } = useLedger();
  const { scrolled, jumpToStream } = useAppShell();

  const [mode, setMode] = useState<'expense' | 'income'>('expense');
  const [preset, setPreset] = useState<StatsRangePreset>('month');
  const [customOpen, setCustomOpen] = useState(false);
  const [customStart, setCustomStart] = useState(statsQuery.start ?? '');
  const [customEnd, setCustomEnd] = useState(statsQuery.end ?? '');

  // Dimension filter sheet
  const [dimOpen, setDimOpen] = useState(false);
  const [draftCatId, setDraftCatId] = useState<number | undefined>(statsQuery.categoryId);
  const [draftTagId, setDraftTagId] = useState<number | undefined>(statsQuery.tagId);

  // Single-open accordion for category breakdown
  const [expandedCategoryId, setExpandedCategoryId] = useState<number | null>(null);

  // Budgets query & manager sheet
  const budgetsQuery = useQuery<BudgetProgress[]>({
    queryKey: ['ledger', serverKey, 'budgets'],
    queryFn: () => api.getBudgets(),
  });
  const budgets = budgetsQuery.data ?? [];

  const [budgetSheetOpen, setBudgetSheetOpen] = useState(false);
  const [budgetCatId, setBudgetCatId] = useState<string>('total');
  const [budgetAmountStr, setBudgetAmountStr] = useState('');
  const [budgetSaving, setBudgetSaving] = useState(false);

  const activeRange = useMemo(
    () =>
      resolveStatsRange(preset, {
        start: statsQuery.start,
        end: statsQuery.end,
      }),
    [preset, statsQuery.start, statsQuery.end]
  );

  const handlePresetClick = (next: StatsRangePreset) => {
    lifecycle.impactLight();
    setPreset(next);
    if (next === 'custom') {
      setCustomStart(statsQuery.start ?? activeRange.start);
      setCustomEnd(statsQuery.end ?? activeRange.end);
      setCustomOpen(true);
      return;
    }
    setCustomOpen(false);
    const resolved = resolveStatsRange(next);
    setStatsQuery({
      ...statsQuery,
      start: resolved.start,
      end: resolved.end,
    });
  };

  const applyCustomRange = () => {
    const resolved = resolveStatsRange('custom', { start: customStart, end: customEnd });
    setStatsQuery({
      ...statsQuery,
      start: resolved.start,
      end: resolved.end,
    });
    setCustomOpen(false);
  };

  const openDimFilter = () => {
    setDraftCatId(statsQuery.categoryId);
    setDraftTagId(statsQuery.tagId);
    setDimOpen(true);
  };

  const applyDimFilter = () => {
    setStatsQuery({
      ...statsQuery,
      categoryId: draftCatId,
      tagId: draftTagId,
    });
    setDimOpen(false);
  };

  const clearDimFilter = () => {
    setDraftCatId(undefined);
    setDraftTagId(undefined);
    setStatsQuery({
      ...statsQuery,
      categoryId: undefined,
      tagId: undefined,
    });
    setDimOpen(false);
  };

  const expenseCategories = useMemo(
    () => categories.filter((c) => c.type === 'expense'),
    [categories]
  );
  const filterableCategories = useMemo(
    () => categories.filter((c) => c.type !== 'system'),
    [categories]
  );
  const draftCatObj = useMemo(
    () => filterableCategories.find((c) => c.id === draftCatId) ?? null,
    [filterableCategories, draftCatId]
  );

  const handleSaveBudget = async () => {
    const val = Number(budgetAmountStr.trim());
    if (!Number.isFinite(val) || val <= 0) {
      showToast('error', '请输入大于 0 的预算金额');
      return;
    }
    setBudgetSaving(true);
    try {
      const next = await api.upsertBudget({
        category_id: budgetCatId === 'total' ? null : Number(budgetCatId),
        amount: Math.round(val * 100) / 100,
      });
      queryClient.setQueryData(['ledger', serverKey, 'budgets'], next);
      setBudgetAmountStr('');
      showToast('success', '预算已保存');
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : '保存预算失败');
    } finally {
      setBudgetSaving(false);
    }
  };

  const handleDeleteBudget = async (id: number) => {
    setBudgetSaving(true);
    try {
      await api.deleteBudget(id);
      await queryClient.invalidateQueries({ queryKey: ['ledger', serverKey, 'budgets'] });
      showToast('success', '预算已删除');
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : '删除预算失败');
    } finally {
      setBudgetSaving(false);
    }
  };

  const dimSummary = buildStatsDimensionSummary(statsQuery, categories);
  const hasDimFilter = Boolean(statsQuery.categoryId);

  const primaryAmount = rangeStats
    ? mode === 'income'
      ? rangeStats.income
      : rangeStats.expense
    : 0;
  const previousAmount = rangeStats
    ? mode === 'income'
      ? rangeStats.previous_income
      : rangeStats.previous_expense
    : 0;
  const txCount = rangeStats
    ? mode === 'income'
      ? rangeStats.income_count
      : rangeStats.expense_count
    : 0;
  const mom = monthOverMonth(primaryAmount, previousAmount);
  const avgDaily = dailyAverage(primaryAmount, rangeStats?.days ?? activeRange.days);

  const categoryDist = rangeStats
    ? mode === 'income'
      ? rangeStats.income_category_distribution
      : rangeStats.category_distribution
    : [];
  const paymentDist = rangeStats
    ? mode === 'income'
      ? rangeStats.income_payment_distribution
      : rangeStats.payment_distribution
    : [];
  const trends = rangeStats?.monthly_trends ?? statsSummary?.monthly_trends ?? [];

  const totalBudget = budgets.find((b) => b.category_id === null) ?? null;
  const categoryBudgets = budgets.filter((b) => b.category_id !== null);

  return (
    <div className="mobile-dock-clearance">
      <MobileHeader
        title="统计"
        scrolled={scrolled}
        actions={
          <>
            <Button
              variant={hasDimFilter ? 'solid' : 'ghost'}
              size="sm"
              iconOnly
              aria-label={`维度筛选：${dimSummary}`}
              onClick={openDimFilter}
            >
              <SlidersHorizontal size={16} strokeWidth={1.65} aria-hidden="true" />
            </Button>
            <SegmentedControl
              ariaLabel="统计视角"
              options={MODE_OPTIONS}
              value={mode}
              onValueChange={(next) => {
                lifecycle.impactLight();
                setMode(next);
                setExpandedCategoryId(null);
              }}
              size="sm"
              shape="pill"
            />
          </>
        }
      />

      {/* Clean 5-Option Period Strip */}
      <div className="px-4 pt-1 pb-2.5 flex items-center gap-1.5 overflow-x-auto no-scrollbar">
        {PRESET_LIST.map((item) => (
          <button
            key={item.id}
            type="button"
            data-active={preset === item.id ? 'true' : 'false'}
            onClick={() => handlePresetClick(item.id)}
            className="chip-pill shrink-0 !min-h-[30px] !px-3 !text-[12px]"
            style={
              preset === item.id
                ? undefined
                : {
                    background: 'var(--card-bg)',
                    boxShadow: '0 0 0 0.5px var(--ui-border-hairline)',
                  }
            }
          >
            {item.label}
          </button>
        ))}
      </div>

      {hasDimFilter && (
        <div className="px-4 pb-2.5 flex items-center gap-2">
          <span className="soft-tag" data-tone="info">
            维度：{dimSummary}
          </span>
          <button
            type="button"
            onClick={clearDimFilter}
            className="text-[11.5px] font-medium text-[var(--ui-text-muted)] underline underline-offset-2"
          >
            清除
          </button>
        </div>
      )}

      {/* Custom Date Range Inline Editor */}
      {customOpen && (
        <div className="mx-4 mb-3 bento-card flex flex-col gap-2.5 p-3.5">
          <div className="grid grid-cols-2 gap-2">
            <div className="flex flex-col gap-1">
              <label className="text-[11px] text-[var(--ui-text-muted)]">开始日期</label>
              <input
                type="date"
                value={customStart}
                onChange={(e) => setCustomStart(e.target.value)}
                className="mobile-input !min-h-[38px] tabular-nums"
              />
            </div>
            <div className="flex flex-col gap-1">
              <label className="text-[11px] text-[var(--ui-text-muted)]">结束日期</label>
              <input
                type="date"
                value={customEnd}
                onChange={(e) => setCustomEnd(e.target.value)}
                className="mobile-input !min-h-[38px] tabular-nums"
              />
            </div>
          </div>
          <div className="flex justify-end gap-2">
            <Button variant="ghost" size="sm" onClick={() => setCustomOpen(false)}>
              取消
            </Button>
            <Button variant="solid" size="sm" onClick={applyCustomRange}>
              应用区间
            </Button>
          </div>
        </div>
      )}

      {!rangeLoaded && rangeLoading ? (
        <div className="flex flex-col gap-3.5 px-4 pt-1">
          <Skeleton className="h-32 w-full rounded-[20px]" />
          <Skeleton className="h-44 w-full rounded-[20px]" />
          <Skeleton className="h-44 w-full rounded-[20px]" />
        </div>
      ) : rangeError && !rangeStats ? (
        <ErrorState message={rangeError} onRetry={() => void refreshRangeStats()} />
      ) : rangeStats ? (
        <div className="flex flex-col gap-3.5 px-4 pt-0.5">
          {/* Editorial Period Readout Bento Card */}
          <section aria-label="区间汇总" className="bento-card p-5">
            <div className="flex items-center justify-between gap-2 text-[12px] text-[var(--ui-text-muted)]">
              <span className="tabular-nums">
                {statsRangeLabel(preset, activeRange)}
                {preset !== 'custom' ? ` · ${activeRange.start} 至 ${activeRange.end}` : ''}
              </span>
              <span className="tabular-nums">{txCount} 笔</span>
            </div>

            <div className="mt-1.5 flex items-baseline gap-2.5 flex-wrap">
              <MoneyText
                value={formatMoney(primaryAmount, { sign: 'none' })}
                size="hero"
                style={{
                  color: mode === 'income' ? 'var(--fin-income)' : 'var(--ui-text-primary)',
                }}
              />
              {mom !== null && (
                <span
                  className="soft-tag tabular-nums"
                  data-tone={
                    mode === 'expense'
                      ? mom > 0
                        ? 'warning'
                        : 'success'
                      : mom >= 0
                        ? 'success'
                        : 'warning'
                  }
                >
                  较上期 {mom >= 0 ? '+' : ''}
                  {formatPercent(mom)}
                </span>
              )}
            </div>

            <div className="mt-4 grid grid-cols-3 gap-2">
              <div className="rounded-[12px] bg-[var(--card-inset-bg)] px-2.5 py-2">
                <div className="text-[10.5px] text-[var(--ui-text-muted)]">日均</div>
                <div className="mt-0.5 truncate text-[13px] font-medium tabular-nums text-[var(--ui-text-primary)]">
                  {formatMoney(avgDaily, { sign: 'none' })}
                </div>
              </div>
              <div className="rounded-[12px] bg-[var(--card-inset-bg)] px-2.5 py-2">
                <div className="text-[10.5px] text-[var(--ui-text-muted)]">净结余</div>
                <div className="mt-0.5 truncate text-[13px] font-medium tabular-nums text-[var(--ui-text-primary)]">
                  {formatMoney(rangeStats.balance)}
                </div>
              </div>
              <div className="rounded-[12px] bg-[var(--card-inset-bg)] px-2.5 py-2">
                <div className="text-[10.5px] text-[var(--ui-text-muted)]">
                  {mode === 'expense' ? '同期收入' : '同期支出'}
                </div>
                <div className="mt-0.5 truncate text-[13px] font-medium tabular-nums text-[var(--ui-text-secondary)]">
                  {formatMoney(mode === 'expense' ? rangeStats.income : rangeStats.expense, {
                    sign: 'none',
                  })}
                </div>
              </div>
            </div>
          </section>

          {/* 6-Month Trend Card */}
          {trends.length > 0 && (
            <section aria-label="近 6 个月趋势" className="bento-card p-4">
              <SectionLabel title="近 6 个月走势" />
              <MonthlyTrendChart data={trends} mode={mode} />
            </section>
          )}

          {/* Monthly Budget Ring Card (only in expense mode) */}
          {mode === 'expense' && (
            <section aria-label="本月预算" className="bento-card p-4">
              <SectionLabel
                title="本月预算"
                trailing={
                  <button
                    type="button"
                    onClick={() => setBudgetSheetOpen(true)}
                    className="inline-flex items-center gap-1 text-[12px] font-medium text-[var(--ui-text-muted)] active:text-[var(--ui-text-primary)]"
                  >
                    <Plus size={13} strokeWidth={1.8} aria-hidden="true" />
                    <span>{budgets.length > 0 ? '管理' : '设置预算'}</span>
                  </button>
                }
              />

              {budgets.length === 0 ? (
                <button
                  type="button"
                  onClick={() => setBudgetSheetOpen(true)}
                  className="flex w-full items-center justify-between rounded-[12px] bg-[var(--card-inset-bg)] px-3.5 py-3 text-left"
                >
                  <span className="text-[13px] text-[var(--ui-text-muted)]">
                    未设置月度预算，点击设定支出上限
                  </span>
                  <ChevronRight size={15} className="text-[var(--ui-text-quaternary)]" aria-hidden="true" />
                </button>
              ) : (
                <div className="flex flex-col gap-3.5">
                  {totalBudget && (
                    <div className="flex items-center gap-4">
                      {/* Signature 56px Circular Budget Ring */}
                      <div className="relative inline-flex shrink-0 items-center justify-center">
                        <CircularProgressRing
                          percent={totalBudget.usage_rate}
                          size={56}
                          strokeWidth={4.5}
                          tone={
                            totalBudget.status === 'exceeded'
                              ? 'danger'
                              : totalBudget.status === 'warning'
                                ? 'warning'
                                : 'lagoon'
                          }
                          ariaLabel={`总预算已用 ${formatPercent(totalBudget.usage_rate)}`}
                        />
                        <span className="pointer-events-none absolute text-[12px] font-semibold tabular-nums text-[var(--ui-text-primary)]">
                          {Math.round(totalBudget.usage_rate)}%
                        </span>
                      </div>

                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <span className="text-[14px] font-medium text-[var(--ui-text-primary)]">
                            月度总预算
                          </span>
                          <span
                            className="soft-tag"
                            data-tone={
                              totalBudget.status === 'exceeded'
                                ? 'danger'
                                : totalBudget.status === 'warning'
                                  ? 'warning'
                                  : 'success'
                            }
                          >
                            {totalBudget.status === 'exceeded'
                              ? '已超支'
                              : totalBudget.status === 'warning'
                                ? '接近上限'
                                : '正常'}
                          </span>
                        </div>
                        <div className="mt-1 text-[13px] font-medium tabular-nums text-[var(--ui-text-primary)]">
                          {totalBudget.remaining >= 0
                            ? `剩余 ${formatMoney(totalBudget.remaining, { sign: 'none' })}`
                            : `超出 ${formatMoney(Math.abs(totalBudget.remaining), { sign: 'none' })}`}
                        </div>
                        <div className="mt-0.5 text-[11.5px] tabular-nums text-[var(--ui-text-muted)]">
                          已用 {formatMoney(totalBudget.spent, { sign: 'none' })} / 预算{' '}
                          {formatMoney(totalBudget.amount, { sign: 'none' })}
                        </div>
                      </div>
                    </div>
                  )}

                  {categoryBudgets.length > 0 && (
                    <div className="flex flex-col gap-3 pt-3 hairline-t">
                      {categoryBudgets.map((b) => (
                        <div key={b.id} className="flex flex-col gap-1.5">
                          <div className="flex items-baseline justify-between gap-2 text-[13px]">
                            <div className="flex items-baseline gap-1.5 min-w-0">
                              <span className="truncate font-medium text-[var(--ui-text-primary)]">
                                {b.category_name}
                              </span>
                              <span className="shrink-0 text-[11px] tabular-nums text-[var(--ui-text-quaternary)]">
                                {formatPercent(b.usage_rate)}
                              </span>
                            </div>
                            <span className="shrink-0 tabular-nums text-[var(--ui-text-muted)]">
                              {formatMoney(b.spent, { sign: 'none' })} /{' '}
                              {formatMoney(b.amount, { sign: 'none' })}
                            </span>
                          </div>
                          <ProgressBar
                            percent={b.usage_rate}
                            tone={
                              b.status === 'exceeded'
                                ? 'danger'
                                : b.status === 'warning'
                                  ? 'warning'
                                  : 'lagoon'
                            }
                            height={4}
                          />
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </section>
          )}

          {/* Category Breakdown Bento Card with Stacked Composition Strip */}
          <section aria-label="分类构成" className="bento-card pt-4">
            <div className="px-4">
              <SectionLabel title={mode === 'income' ? '收入分类' : '支出分类'} />
            </div>
            {categoryDist.length === 0 ? (
              <EmptyState title="当前区间暂无分类数据" className="py-8" />
            ) : (
              <div className="flex flex-col">
                <div className="px-4 pb-2.5">
                  <div
                    aria-hidden="true"
                    className="flex h-[7px] w-full gap-[2px] overflow-hidden rounded-full bg-[var(--ui-surface-panel)]"
                  >
                    {categoryDist.slice(0, 6).map((cat) => (
                      <span
                        key={cat.id}
                        className="h-full first:rounded-l-full last:rounded-r-full"
                        style={{
                          width: `${Math.max(2, cat.percentage)}%`,
                          background: getCategoryTone(cat.name, mode),
                        }}
                      />
                    ))}
                  </div>
                </div>

                <div>
                  {categoryDist.map((cat) => {
                    const expanded = expandedCategoryId === cat.id;
                    const toneColor = getCategoryTone(cat.name, mode);
                    return (
                      <div key={cat.id} className="list-row-divider">
                        <button
                          type="button"
                          aria-expanded={expanded}
                          onClick={() => {
                            lifecycle.impactLight();
                            setExpandedCategoryId((prev) => (prev === cat.id ? null : cat.id));
                          }}
                          className="flex w-full items-center gap-3 px-4 py-3 text-left active:bg-[var(--ui-surface-interactive-hover)]"
                        >
                          <CategoryAvatar name={cat.name} type={mode} size={34} />
                          <div className="min-w-0 flex-1">
                            <div className="flex items-baseline justify-between gap-2">
                              <span className="truncate text-[14.5px] font-medium text-[var(--ui-text-primary)]">
                                {cat.name}
                              </span>
                              <MoneyText
                                value={formatMoney(cat.amount, { sign: 'none' })}
                                size="md"
                                className="shrink-0 text-[var(--ui-text-primary)]"
                              />
                            </div>
                            <div className="mt-1.5 flex items-center gap-2">
                              <div className="flex-1">
                                <ProgressBar
                                  percent={cat.percentage}
                                  color={toneColor}
                                  height={3}
                                />
                              </div>
                              <span className="w-11 shrink-0 text-right text-[11px] tabular-nums text-[var(--ui-text-muted)]">
                                {formatPercent(cat.percentage)}
                              </span>
                            </div>
                          </div>
                          <ChevronDown
                            size={14}
                            strokeWidth={1.7}
                            className={`shrink-0 text-[var(--ui-text-quaternary)] transition-transform ${
                              expanded ? 'rotate-180' : ''
                            }`}
                            aria-hidden="true"
                          />
                        </button>

                        {expanded && (
                          <div className="bg-[var(--card-inset-bg)] px-4 py-3 hairline-t">
                            <div className="flex flex-col gap-2">
                              {cat.tags.map((tag) => (
                                <button
                                  key={tag.id}
                                  type="button"
                                  onClick={() =>
                                    jumpToStream({
                                      type: mode,
                                      categoryId: cat.id,
                                      tagId: tag.id,
                                    })
                                  }
                                  className="flex items-center justify-between gap-2 py-1 text-[13px] text-left active:opacity-75"
                                >
                                  <span className="truncate text-[var(--ui-text-secondary)]">
                                    {tag.name}
                                  </span>
                                  <span className="shrink-0 tabular-nums text-[var(--ui-text-primary)]">
                                    {formatMoney(tag.amount, { sign: 'none' })}{' '}
                                    <span className="text-[11px] text-[var(--ui-text-muted)]">
                                      {formatPercent(tag.percentage)}
                                    </span>
                                  </span>
                                </button>
                              ))}
                              <button
                                type="button"
                                onClick={() =>
                                  jumpToStream({ type: mode, categoryId: cat.id })
                                }
                                className="mt-1 inline-flex items-center gap-1 self-end text-[12px] font-medium text-[var(--ui-text-secondary)]"
                              >
                                <span>在流水中查看「{cat.name}」</span>
                                <ArrowUpRight size={13} strokeWidth={1.7} aria-hidden="true" />
                              </button>
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </section>

          {/* Payment Channel Distribution Card */}
          {paymentDist.length > 0 && (
            <section aria-label="账户渠道分布" className="bento-card p-4">
              <SectionLabel title={mode === 'income' ? '收款渠道' : '支付渠道'} />
              <div className="flex flex-col">
                {paymentDist.map((pm) => (
                  <button
                    key={pm.id}
                    type="button"
                    onClick={() =>
                      jumpToStream({ type: mode, paymentMethodId: pm.id })
                    }
                    className="hairline-b last:shadow-none flex w-full items-center justify-between gap-3 py-2.5 text-left active:opacity-75"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-[14px] font-medium text-[var(--ui-text-primary)]">
                        {pm.name}
                      </div>
                      <div className="mt-1.5 flex items-center gap-2">
                        <div className="flex-1">
                          <ProgressBar percent={pm.percentage} tone="lagoon" height={3} />
                        </div>
                        <span className="w-11 shrink-0 text-right text-[11px] tabular-nums text-[var(--ui-text-muted)]">
                          {formatPercent(pm.percentage)}
                        </span>
                      </div>
                    </div>
                    <MoneyText
                      value={formatMoney(pm.amount, { sign: 'none' })}
                      size="md"
                      className="shrink-0 text-[var(--ui-text-primary)]"
                    />
                  </button>
                ))}
              </div>
            </section>
          )}
        </div>
      ) : null}

      {/* Dimension Filter Sheet */}
      <FittedSheet
        open={dimOpen}
        onClose={() => setDimOpen(false)}
        title="按分类与标签筛选"
      >
        <div className="flex flex-col gap-4 pb-2">
          <div className="flex flex-col gap-1.5">
            <span className="text-[12px] font-medium text-[var(--ui-text-muted)]">分类</span>
            <div className="flex flex-wrap gap-1.5">
              <button
                type="button"
                data-active={!draftCatId ? 'true' : 'false'}
                onClick={() => {
                  setDraftCatId(undefined);
                  setDraftTagId(undefined);
                }}
                className="chip-pill"
              >
                全部维度
              </button>
              {filterableCategories.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  data-active={draftCatId === c.id ? 'true' : 'false'}
                  onClick={() => {
                    setDraftCatId(draftCatId === c.id ? undefined : c.id);
                    setDraftTagId(undefined);
                  }}
                  className="chip-pill"
                >
                  {c.name}
                </button>
              ))}
            </div>
          </div>

          {draftCatObj && draftCatObj.tags.length > 0 && (
            <div className="flex flex-col gap-1.5">
              <span className="text-[12px] font-medium text-[var(--ui-text-muted)]">标签</span>
              <div className="flex flex-wrap gap-1.5">
                <button
                  type="button"
                  data-active={!draftTagId ? 'true' : 'false'}
                  onClick={() => setDraftTagId(undefined)}
                  className="chip-pill !min-h-[30px] !text-[12px]"
                >
                  全部标签
                </button>
                {draftCatObj.tags.map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    data-active={draftTagId === t.id ? 'true' : 'false'}
                    onClick={() => setDraftTagId(draftTagId === t.id ? undefined : t.id)}
                    className="chip-pill !min-h-[30px] !text-[12px]"
                  >
                    {t.name}
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="flex justify-end gap-2 pt-2 hairline-t">
            <Button variant="subtle" size="md" onClick={clearDimFilter}>
              重置
            </Button>
            <Button variant="solid" size="md" onClick={applyDimFilter}>
              应用
            </Button>
          </div>
        </div>
      </FittedSheet>

      {/* Budget Manager Sheet */}
      <FittedSheet
        open={budgetSheetOpen}
        onClose={() => setBudgetSheetOpen(false)}
        title="月度预算"
        locked={budgetSaving}
      >
        <div className="flex flex-col gap-4 pb-2">
          <div className="flex flex-col gap-2.5 rounded-[14px] bg-[var(--ui-surface-subtle)] p-3">
            <div className="grid grid-cols-2 gap-2">
              <select
                aria-label="预算对象"
                value={budgetCatId}
                onChange={(e) => setBudgetCatId(e.target.value)}
                className="mobile-select"
              >
                <option value="total">月度总预算</option>
                {expenseCategories.map((c) => (
                  <option key={c.id} value={String(c.id)}>
                    {c.name}
                  </option>
                ))}
              </select>
              <input
                type="text"
                inputMode="decimal"
                aria-label="预算金额"
                placeholder="输入金额（元）"
                value={budgetAmountStr}
                onChange={(e) => setBudgetAmountStr(e.target.value.replace(/[^\d.]/g, ''))}
                className="mobile-input tabular-nums"
              />
            </div>
            <Button
              variant="solid"
              size="sm"
              loading={budgetSaving}
              onClick={() => void handleSaveBudget()}
              className="self-end"
            >
              保存预算
            </Button>
          </div>

          {budgets.length > 0 && (
            <div className="surface-group divide-y divide-[var(--ui-border-hairline)]">
              {budgets.map((b) => (
                <div
                  key={b.id}
                  className="flex items-center justify-between gap-2 px-4 py-2.5 text-[14px]"
                >
                  <span className="font-medium text-[var(--ui-text-primary)]">
                    {b.category_id === null ? '月度总预算' : b.category_name}
                  </span>
                  <div className="flex items-center gap-2">
                    <span className="tabular-nums text-[var(--ui-text-secondary)]">
                      {formatMoney(b.amount, { sign: 'none' })}
                    </span>
                    <Button
                      variant="ghost"
                      size="xs"
                      iconOnly
                      aria-label={`删除 ${b.category_id === null ? '月度总预算' : b.category_name}`}
                      disabled={budgetSaving}
                      onClick={() => void handleDeleteBudget(b.id)}
                    >
                      <Trash2 size={14} strokeWidth={1.6} aria-hidden="true" />
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </FittedSheet>
    </div>
  );
};
