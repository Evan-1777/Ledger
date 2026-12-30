import { useMemo, useState } from 'react';
import type { FC } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowUpRight,
  Check,
  ChevronDown,
  ChevronRight,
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
  formatYmd,
  monthOverMonth,
  resolveStatsRange,
  statsRangeLabel,
} from './statsUtils';
import type { StatsRangePreset } from './statsUtils';
import { listRecentMonths } from './streamUtils';
import { useLedger } from '../state/LedgerContext';
import { useSession } from '../state/SessionContext';
import { SettingsTriggerButton, useAppShell } from '../components/AppShell';
import { MonthlyTrendChart } from '../components/Charts';
import { BudgetDial } from '../components/ledger/Reports';
import { Figure, money, monthName } from '../components/ledger/Transactions';
import {
  CategoryGlyph,
  ErrorState,
  FittedSheet,
  Skeleton,
} from '../components/primitives';

const MODE_OPTIONS: readonly SegmentedOption<'expense' | 'income'>[] = [
  { id: 'expense', label: '支出' },
  { id: 'income', label: '收入' },
];

const PRESET_LIST: ReadonlyArray<{ id: StatsRangePreset; label: string }> = [
  { id: 'month', label: '本月' },
  { id: 'lastMonth', label: '上月' },
  { id: 'week', label: '本周' },
  { id: 'last30', label: '近 30 天' },
  { id: 'custom', label: '自定义区间' },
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
  const [pickedMonth, setPickedMonth] = useState<string | null>(null);
  const [periodSheetOpen, setPeriodSheetOpen] = useState(false);
  const [customStart, setCustomStart] = useState(statsQuery.start ?? '');
  const [customEnd, setCustomEnd] = useState(statsQuery.end ?? '');

  // Dimension filter sheet
  const [dimOpen, setDimOpen] = useState(false);
  const [draftCatId, setDraftCatId] = useState<number | undefined>(statsQuery.categoryId);
  const [draftTagId, setDraftTagId] = useState<number | undefined>(statsQuery.tagId);

  // Single-open accordion for category breakdown
  const [expandedCategoryId, setExpandedCategoryId] = useState<number | null>(null);

  // Budgets query & manager sheet (shared queryKey with SettingsPage)
  const budgetsQuery = useQuery<BudgetProgress[]>({
    queryKey: ['ledger', serverKey, 'budgets'],
    queryFn: () => api.getBudgets(),
  });
  const budgets = budgetsQuery.data ?? [];

  const [budgetSheetOpen, setBudgetSheetOpen] = useState(false);
  const [budgetCatId, setBudgetCatId] = useState<string>('total');
  const [budgetAmountStr, setBudgetAmountStr] = useState('');
  const [budgetSaving, setBudgetSaving] = useState(false);

  const now = useMemo(() => new Date(), []);
  const recentMonths = useMemo(() => listRecentMonths(now, 6), [now]);

  const activeRange = useMemo(
    () =>
      resolveStatsRange(preset, {
        start: statsQuery.start,
        end: statsQuery.end,
      }),
    [preset, statsQuery.start, statsQuery.end]
  );

  const handlePresetSelect = (next: StatsRangePreset) => {
    lifecycle.impactLight();
    setPreset(next);
    setPickedMonth(null);
    if (next === 'custom') {
      setCustomStart(statsQuery.start ?? activeRange.start);
      setCustomEnd(statsQuery.end ?? activeRange.end);
      return;
    }
    const resolved = resolveStatsRange(next);
    setStatsQuery({
      ...statsQuery,
      start: resolved.start,
      end: resolved.end,
    });
    setPeriodSheetOpen(false);
  };

  const handleMonthSelect = (monthKey: string) => {
    lifecycle.impactLight();
    const [y, m] = monthKey.split('-').map(Number);
    const start = formatYmd(new Date(y, m - 1, 1));
    const monthEnd = new Date(y, m, 0);
    const isCurrentMonth = y === now.getFullYear() && m === now.getMonth() + 1;
    const end = formatYmd(isCurrentMonth ? now : monthEnd);
    setPreset('custom');
    setPickedMonth(monthKey);
    setStatsQuery({
      ...statsQuery,
      start,
      end,
    });
    setPeriodSheetOpen(false);
  };

  const applyCustomRange = () => {
    const resolved = resolveStatsRange('custom', { start: customStart, end: customEnd });
    setPreset('custom');
    setPickedMonth(null);
    setStatsQuery({
      ...statsQuery,
      start: resolved.start,
      end: resolved.end,
    });
    setPeriodSheetOpen(false);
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

  const periodButtonLabel = pickedMonth
    ? monthName(pickedMonth)
    : preset === 'month'
      ? monthName(recentMonths[0])
      : statsRangeLabel(preset, activeRange);

  const maxCatAmount = categoryDist.length > 0 ? Math.max(...categoryDist.map((c) => c.amount), 0) : 0;
  const maxPmAmount = paymentDist.length > 0 ? Math.max(...paymentDist.map((p) => p.amount), 0) : 0;

  return (
    <div className="mobile-dock-clearance">
      <header className="ld-header" data-scrolled={scrolled ? 'true' : undefined}>
        <h1 className="sr-only">统计</h1>
        <Button
          variant="ghost"
          className="ld-month"
          aria-label={`统计周期：${periodButtonLabel}`}
          onClick={() => {
            setCustomStart(statsQuery.start ?? activeRange.start);
            setCustomEnd(statsQuery.end ?? activeRange.end);
            setPeriodSheetOpen(true);
          }}
        >
          {periodButtonLabel}
          <ChevronDown aria-hidden="true" />
        </Button>
        <div className="ld-end" />
        <Button
          variant={hasDimFilter ? 'subtle' : 'ghost'}
          iconOnly
          aria-label={`维度筛选：${dimSummary}`}
          onClick={openDimFilter}
        >
          <SlidersHorizontal aria-hidden="true" />
        </Button>
        <SettingsTriggerButton />
      </header>

      <div className="ld-page">
        <SegmentedControl
          ariaLabel="收支范围"
          options={MODE_OPTIONS}
          value={mode}
          onValueChange={(next) => {
            lifecycle.impactLight();
            setMode(next);
            setExpandedCategoryId(null);
          }}
          shape="pill"
          className="ld-toggle"
        />

        {hasDimFilter && (
          <div className="flex items-center gap-2 pt-3">
            <span className="soft-tag" data-tone="info">
              维度：{dimSummary}
            </span>
            <button
              type="button"
              onClick={clearDimFilter}
              className="text-[12px] font-medium text-[var(--muted)] underline underline-offset-2"
            >
              清除
            </button>
          </div>
        )}

        {!rangeLoaded && rangeLoading ? (
          <div className="flex flex-col gap-4 pt-5">
            <Skeleton className="h-16 w-48" />
            <Skeleton className="h-20 w-full rounded-[14px]" />
            <Skeleton className="h-40 w-full" />
          </div>
        ) : rangeError && !rangeStats ? (
          <ErrorState message={rangeError} onRetry={() => void refreshRangeStats()} />
        ) : rangeStats ? (
          <>
            {/* Editorial Hero Readout + Budget Ring (matches Demo Stats) */}
            <section aria-label="区间汇总" className="ld-report">
              <div className="ld-line">
                <h2>{mode === 'expense' ? '累计支出' : '累计收入'}</h2>
                <small className="tabular-nums">
                  {activeRange.start} 至 {activeRange.end}
                </small>
              </div>
              <Figure cents={Math.round(primaryAmount * 100)} />

              <div className="ld-summary">
                <span>
                  日均 <b>{formatMoney(avgDaily, { sign: 'none' })}</b>
                </span>
                <span>
                  结余 <b>{formatMoney(rangeStats.balance)}</b>
                </span>
                <span>
                  {mode === 'expense' ? '同期收入' : '同期支出'}{' '}
                  <b>
                    {formatMoney(mode === 'expense' ? rangeStats.income : rangeStats.expense, {
                      sign: 'none',
                    })}
                  </b>
                </span>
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

              {/* Monthly Budget Ring Card (expense mode) */}
              {mode === 'expense' && (
                <>
                  {totalBudget ? (
                    <Button
                      variant="ghost"
                      className="ld-row ld-budget"
                      onClick={() => {
                        setBudgetCatId('total');
                        setBudgetAmountStr(String(totalBudget.amount));
                        setBudgetSheetOpen(true);
                      }}
                    >
                      <BudgetDial
                        percent={totalBudget.amount_cents > 0 ? totalBudget.usage_rate : 0}
                        tone={totalBudget.status}
                      />
                      <span className="ld-label">
                        每月预算 {money(totalBudget.amount_cents)}
                        <small>
                          {totalBudget.remaining_cents < 0 ? '已超出 ' : '剩余 '}
                          {money(Math.abs(totalBudget.remaining_cents))}
                        </small>
                      </span>
                      <ChevronRight aria-hidden="true" />
                    </Button>
                  ) : (
                    <Button
                      variant="ghost"
                      className="ld-row ld-budget"
                      onClick={() => {
                        setBudgetCatId('total');
                        setBudgetAmountStr('');
                        setBudgetSheetOpen(true);
                      }}
                    >
                      <BudgetDial percent={0} tone="normal" />
                      <span className="ld-label">
                        设置预算
                        <small>设定本月支出上限</small>
                      </span>
                      <ChevronRight aria-hidden="true" />
                    </Button>
                  )}

                  {categoryBudgets.length > 0 && (
                    <div className="mt-4 flex flex-col gap-3">
                      {categoryBudgets.map((b) => (
                        <button
                          key={b.id}
                          type="button"
                          onClick={() => {
                            setBudgetCatId(String(b.category_id));
                            setBudgetAmountStr(String(b.amount));
                            setBudgetSheetOpen(true);
                          }}
                          className="w-full text-left"
                        >
                          <div className="ld-line text-[13px]">
                            <span className="font-medium text-[var(--ink)]">{b.category_name}</span>
                            <span className="text-[var(--muted)] tabular-nums">
                              {money(b.spent_cents)} / {money(b.amount_cents)}
                            </span>
                          </div>
                          <span
                            className="ld-track"
                            data-tone={
                              b.status === 'exceeded'
                                ? 'danger'
                                : b.status === 'warning'
                                  ? 'warning'
                                  : 'pine'
                            }
                          >
                            <i style={{ width: `${Math.min(100, Math.max(0, b.usage_rate))}%` }} />
                          </span>
                        </button>
                      ))}
                    </div>
                  )}
                </>
              )}
            </section>

            {/* Category Breakdown List (matches Demo .ld-rank) */}
            <h2 className="ld-heading">
              {mode === 'income' ? '收入分类' : '支出分类'}
              <small>{txCount} 笔</small>
            </h2>

            {categoryDist.length === 0 || primaryAmount <= 0 ? (
              <p className="ld-empty">当期暂无{mode === 'income' ? '收入' : '支出'}</p>
            ) : (
              <div>
                {categoryDist.map((cat) => {
                  const expanded = expandedCategoryId === cat.id;
                  const pct = primaryAmount > 0 ? (cat.amount / primaryAmount) * 100 : 0;
                  const barPct = maxCatAmount > 0 ? (cat.amount / maxCatAmount) * 100 : 0;
                  return (
                    <div key={cat.id}>
                      <Button
                        variant="ghost"
                        className="ld-row ld-rank"
                        aria-expanded={expanded}
                        onClick={() => {
                          lifecycle.impactLight();
                          setExpandedCategoryId((prev) => (prev === cat.id ? null : cat.id));
                        }}
                      >
                        <CategoryGlyph name={cat.name} type={mode} size={24} />
                        <span className="ld-label">
                          <span className="ld-line">
                            <span>{cat.name}</span>
                            <small>{pct.toFixed(1)}%</small>
                            <span className="ld-end">{formatMoney(cat.amount, { sign: 'none' })}</span>
                          </span>
                          <span className="ld-track">
                            <i style={{ width: `${barPct}%` }} />
                          </span>
                        </span>
                      </Button>

                      {expanded && (
                        <div className="mb-2 rounded-[12px] bg-[var(--ui-surface-subtle)] px-3.5 py-2.5 flex flex-col gap-1.5">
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
                              className="flex items-center justify-between gap-2 py-1 text-[13px] text-left"
                            >
                              <span className="truncate text-[var(--ui-text-secondary)]">
                                {tag.name}
                              </span>
                              <span className="shrink-0 tabular-nums text-[var(--ink)]">
                                {formatMoney(tag.amount, { sign: 'none' })}{' '}
                                <small>{formatPercent(tag.percentage)}</small>
                              </span>
                            </button>
                          ))}
                          <button
                            type="button"
                            onClick={() => jumpToStream({ type: mode, categoryId: cat.id })}
                            className="mt-1 inline-flex items-center gap-1 self-end text-[12px] font-medium text-[var(--ui-text-secondary)]"
                          >
                            <span>在流水中查看「{cat.name}」</span>
                            <ArrowUpRight size={13} strokeWidth={1.7} aria-hidden="true" />
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}

            {/* 6-Month Trend Section */}
            {trends.length > 0 && (
              <section aria-label="近 6 个月趋势" className="mt-6">
                <h2 className="ld-heading">近 6 个月走势</h2>
                <div className="ld-history">
                  <MonthlyTrendChart data={trends} mode={mode} />
                </div>
              </section>
            )}

            {/* Payment Channel Distribution */}
            {paymentDist.length > 0 && (
              <section aria-label="账户渠道分布" className="mt-6">
                <h2 className="ld-heading">
                  {mode === 'income' ? '收款渠道' : '支付渠道'}
                  <small>{paymentDist.length} 个</small>
                </h2>
                {paymentDist.map((pm) => {
                  const pct = primaryAmount > 0 ? (pm.amount / primaryAmount) * 100 : 0;
                  const barPct = maxPmAmount > 0 ? (pm.amount / maxPmAmount) * 100 : 0;
                  return (
                    <Button
                      key={pm.id}
                      variant="ghost"
                      className="ld-row ld-rank"
                      onClick={() => jumpToStream({ type: mode, paymentMethodId: pm.id })}
                    >
                      <span className="ld-label">
                        <span className="ld-line">
                          <span>{pm.name}</span>
                          <small>{pct.toFixed(1)}%</small>
                          <span className="ld-end">{formatMoney(pm.amount, { sign: 'none' })}</span>
                        </span>
                        <span className="ld-track" data-tone="pine">
                          <i style={{ width: `${barPct}%` }} />
                        </span>
                      </span>
                      <ChevronRight aria-hidden="true" />
                    </Button>
                  );
                })}
              </section>
            )}
          </>
        ) : null}
      </div>

      {/* Period & Month Picker Sheet */}
      <FittedSheet
        open={periodSheetOpen}
        onClose={() => setPeriodSheetOpen(false)}
        title="选择统计周期"
      >
        <div className="flex flex-col gap-4 pb-2">
          <div className="flex flex-wrap gap-1.5">
            {PRESET_LIST.map((item) => (
              <button
                key={item.id}
                type="button"
                data-active={preset === item.id && !pickedMonth ? 'true' : 'false'}
                onClick={() => handlePresetSelect(item.id)}
                className="chip-pill"
              >
                {item.label}
              </button>
            ))}
          </div>

          {preset === 'custom' && !pickedMonth && (
            <div className="flex flex-col gap-2.5 rounded-[14px] bg-[var(--ui-surface-subtle)] p-3">
              <div className="grid grid-cols-2 gap-2">
                <div className="flex flex-col gap-1">
                  <label className="text-[12px] text-[var(--muted)]">开始日期</label>
                  <input
                    type="date"
                    value={customStart}
                    onChange={(e) => setCustomStart(e.target.value)}
                    className="mobile-input !min-h-[38px] tabular-nums"
                  />
                </div>
                <div className="flex flex-col gap-1">
                  <label className="text-[12px] text-[var(--muted)]">结束日期</label>
                  <input
                    type="date"
                    value={customEnd}
                    onChange={(e) => setCustomEnd(e.target.value)}
                    className="mobile-input !min-h-[38px] tabular-nums"
                  />
                </div>
              </div>
              <Button variant="solid" size="sm" onClick={applyCustomRange} className="self-end">
                应用区间
              </Button>
            </div>
          )}

          <div>
            <div className="pb-1 text-[12px] font-medium text-[var(--muted)]">按自然月查看</div>
            {recentMonths.map((mk) => (
              <Button
                key={mk}
                variant="ghost"
                className="ld-row"
                onClick={() => handleMonthSelect(mk)}
              >
                <span className="ld-label">{monthName(mk)}</span>
                {pickedMonth === mk && <Check className="ld-gain" aria-hidden="true" />}
              </Button>
            ))}
          </div>
        </div>
      </FittedSheet>

      {/* Dimension Filter Sheet */}
      <FittedSheet
        open={dimOpen}
        onClose={() => setDimOpen(false)}
        title="按分类与标签筛选"
      >
        <div className="flex flex-col gap-4 pb-2">
          <div className="flex flex-col gap-1.5">
            <span className="text-[12px] font-medium text-[var(--muted)]">分类</span>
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
              <span className="text-[12px] font-medium text-[var(--muted)]">标签</span>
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

          <div className="flex justify-end gap-2 pt-3 hairline-t">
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
          <div className="flex flex-col gap-2.5">
            <div className="flex flex-col gap-1">
              <label className="text-[12px] font-medium text-[var(--muted)]">预算范围</label>
              <select
                aria-label="预算范围"
                value={budgetCatId}
                onChange={(e) => {
                  const next = e.target.value;
                  setBudgetCatId(next);
                  const existing = budgets.find((b) =>
                    next === 'total' ? b.category_id === null : String(b.category_id) === next
                  );
                  setBudgetAmountStr(existing ? String(existing.amount) : '');
                }}
                className="mobile-select"
              >
                <option value="total">月度总预算</option>
                {expenseCategories.map((cat) => (
                  <option key={cat.id} value={String(cat.id)}>
                    {cat.name}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex flex-col gap-1">
              <label className="text-[12px] font-medium text-[var(--muted)]">预算金额（元）</label>
              <input
                aria-label="预算金额"
                type="text"
                inputMode="decimal"
                placeholder="例如 5000"
                value={budgetAmountStr}
                onChange={(e) => setBudgetAmountStr(e.target.value.replace(/[^\d.]/g, ''))}
                className="mobile-input tabular-nums"
              />
            </div>

            <Button
              variant="solid"
              className="ld-save"
              loading={budgetSaving}
              onClick={() => void handleSaveBudget()}
            >
              保存预算
            </Button>
          </div>

          {budgets.length > 0 && (
            <div className="pt-2 hairline-t">
              <div className="pb-1 text-[12px] font-medium text-[var(--muted)]">已设预算</div>
              {budgets.map((b) => (
                <div key={b.id} className="ld-setting">
                  <span>
                    <strong className="font-medium text-[var(--ink)]">{b.category_name}</strong>{' '}
                    <small className="tabular-nums">
                      {money(b.spent_cents)} / {money(b.amount_cents)}
                    </small>
                  </span>
                  <Button
                    variant="ghost"
                    size="xs"
                    iconOnly
                    aria-label={`删除预算 ${b.category_name}`}
                    disabled={budgetSaving}
                    onClick={() => void handleDeleteBudget(b.id)}
                  >
                    <Trash2 size={15} aria-hidden="true" />
                  </Button>
                </div>
              ))}
            </div>
          )}
        </div>
      </FittedSheet>
    </div>
  );
};
