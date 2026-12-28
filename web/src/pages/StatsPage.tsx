import { useMemo, useState } from 'react';
import type { FC } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../lib/api';
import type { BudgetProgress } from '../lib/api';
import { formatMoney, formatPercent } from '../lib/format';
import { useAppShell } from '../components/AppShell';
import { DonutChart, TrendChart } from '../components/Charts';
import { FilterIcon, PlusIcon, TrashIcon } from '../components/Icons';
import {
  Badge,
  Button,
  CapsuleTabs,
  ErrorState,
  FilterChip,
  GroupedCard,
  HeroBand,
  IconButton,
  PageHeader,
  ProgressRail,
  SelectField,
  SheetDialog,
  Skeleton,
} from '../components/primitives';
import { useLedger } from '../state/LedgerContext';
import { useSession } from '../state/SessionContext';
import { parsePositiveAmount } from './recordRules';
import {
  buildStatsDimensionSummary,
  dailyAverage,
  monthOverMonth,
  resolveStatsRange,
  statsRangeLabel,
} from './statsUtils';
import type { StatsRangePreset } from './statsUtils';

const PRESET_OPTIONS: Array<{ value: StatsRangePreset; label: string }> = [
  { value: 'week', label: '本周' },
  { value: 'month', label: '本月' },
  { value: 'lastMonth', label: '上月' },
  { value: 'last30', label: '近 30 天' },
  { value: 'custom', label: '自定义' },
];

export const StatsPage: FC = () => {
  const {
    categories,
    rangeStats,
    statsQuery,
    rangeLoading,
    rangeLoaded,
    rangeError,
    setStatsQuery,
    refreshRangeStats,
    showToast,
  } = useLedger();

  const { navigateToStreamWithFilter, isMobile } = useAppShell();
  const { serverKey } = useSession();
  const queryClient = useQueryClient();

  const [mode, setMode] = useState<'expense' | 'income'>('expense');
  const [preset, setPreset] = useState<StatsRangePreset>('month');
  const [filterOpen, setFilterOpen] = useState(false);

  // Monthly budget state
  const [budgetOpen, setBudgetOpen] = useState(false);
  const [budgetTargetKey, setBudgetTargetKey] = useState<string>('total');
  const [budgetAmountInput, setBudgetAmountInput] = useState('');
  const [budgetBusy, setBudgetBusy] = useState(false);

  const budgetsQuery = useQuery<BudgetProgress[]>({
    queryKey: ['ledger', serverKey, 'budgets'],
    queryFn: () => api.getBudgets(),
  });
  const budgets = budgetsQuery.data ?? [];

  const expenseCategories = useMemo(
    () => categories.filter((c) => c.type === 'expense' && !c.exclude_from_stats),
    [categories]
  );

  const openBudgetDialog = (presetItem?: BudgetProgress) => {
    if (presetItem) {
      setBudgetTargetKey(presetItem.category_id === null ? 'total' : String(presetItem.category_id));
      setBudgetAmountInput(presetItem.amount.toFixed(2));
    } else {
      setBudgetTargetKey('total');
      const existingTotal = budgets.find((b) => b.category_id === null);
      setBudgetAmountInput(existingTotal ? existingTotal.amount.toFixed(2) : '');
    }
    setBudgetOpen(true);
  };

  const handleSaveBudget = async () => {
    const parsed = parsePositiveAmount(budgetAmountInput);
    if (!parsed) {
      showToast('error', '请输入大于 0 的预算金额');
      return;
    }
    setBudgetBusy(true);
    try {
      const catId = budgetTargetKey === 'total' ? null : Number(budgetTargetKey);
      const next = await api.upsertBudget({ category_id: catId, amount: parsed });
      queryClient.setQueryData(['ledger', serverKey, 'budgets'], next);
      showToast('success', '预算已保存');
      setBudgetAmountInput('');
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : '保存预算失败');
    } finally {
      setBudgetBusy(false);
    }
  };

  const handleDeleteBudget = async (id: number) => {
    setBudgetBusy(true);
    try {
      await api.deleteBudget(id);
      await queryClient.invalidateQueries({ queryKey: ['ledger', serverKey, 'budgets'] });
      showToast('success', '已移除预算');
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : '移除预算失败');
    } finally {
      setBudgetBusy(false);
    }
  };

  // Draft state for filter drawer
  const [draftPreset, setDraftPreset] = useState<StatsRangePreset>('month');
  const [draftStart, setDraftStart] = useState(statsQuery.start ?? resolveStatsRange('month').start);
  const [draftEnd, setDraftEnd] = useState(statsQuery.end ?? resolveStatsRange('month').end);
  const [draftCatId, setDraftCatId] = useState<number | undefined>(statsQuery.categoryId);
  const [draftTagId, setDraftTagId] = useState<number | undefined>(statsQuery.tagId);

  const openFilter = () => {
    setDraftPreset(preset);
    setDraftStart(statsQuery.start ?? resolveStatsRange('month').start);
    setDraftEnd(statsQuery.end ?? resolveStatsRange('month').end);
    setDraftCatId(statsQuery.categoryId);
    setDraftTagId(statsQuery.tagId);
    setFilterOpen(true);
  };

  const applyFilter = () => {
    const resolved = resolveStatsRange(draftPreset, { start: draftStart, end: draftEnd });
    setPreset(draftPreset);
    setStatsQuery({
      start: resolved.start,
      end: resolved.end,
      categoryId: draftCatId,
      tagId: draftTagId,
    });
    setFilterOpen(false);
  };

  const activeRange = useMemo(
    () => resolveStatsRange(preset, { start: statsQuery.start, end: statsQuery.end }),
    [preset, statsQuery.start, statsQuery.end]
  );

  const dimensionLabel = useMemo(
    () => buildStatsDimensionSummary(statsQuery, categories),
    [statsQuery, categories]
  );

  const hasDimensionFilter = Boolean(statsQuery.categoryId || statsQuery.tagId);
  const selectableCategories = useMemo(
    () => categories.filter((c) => c.type !== 'system'),
    [categories]
  );
  const draftCategory = useMemo(
    () => selectableCategories.find((c) => c.id === draftCatId) ?? null,
    [selectableCategories, draftCatId]
  );

  const currentTotal = mode === 'income' ? rangeStats?.income ?? 0 : rangeStats?.expense ?? 0;
  const previousTotal =
    mode === 'income' ? rangeStats?.previous_income ?? 0 : rangeStats?.previous_expense ?? 0;
  const currentCount =
    mode === 'income' ? rangeStats?.income_count ?? 0 : rangeStats?.expense_count ?? 0;
  const mom = monthOverMonth(currentTotal, previousTotal);
  const avgDaily = dailyAverage(currentTotal, rangeStats?.days ?? activeRange.days);

  const categoryDist =
    mode === 'income'
      ? rangeStats?.income_category_distribution ?? []
      : rangeStats?.category_distribution ?? [];
  const paymentDist =
    mode === 'income'
      ? rangeStats?.income_payment_distribution ?? []
      : rangeStats?.payment_distribution ?? [];

  const handleDrillToStream = (categoryId: number, tagId?: number) => {
    navigateToStreamWithFilter({
      type: mode,
      categoryId,
      tagId,
    });
  };

  const periodSwitcher = (
    <CapsuleTabs<StatsRangePreset>
      value={preset === 'custom' ? 'month' : preset}
      onChange={(next) => {
        const r = resolveStatsRange(next);
        setPreset(next);
        setStatsQuery({
          ...statsQuery,
          start: r.start,
          end: r.end,
        });
      }}
      ariaLabel="统计周期"
      options={PRESET_OPTIONS.filter((p) => p.value !== 'custom')}
      fullWidth={isMobile}
    />
  );

  const perspectiveSwitcher = (
    <CapsuleTabs
      value={mode}
      onChange={setMode}
      ariaLabel="统计视角"
      options={[
        { value: 'expense', label: '支出' },
        { value: 'income', label: '收入' },
      ]}
      fullWidth={isMobile}
      pageLevel={isMobile}
    />
  );

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="收支统计"
        subtitle={hasDimensionFilter || preset === 'custom' ? `${statsRangeLabel(preset, activeRange)} · ${dimensionLabel}` : undefined}
        center={!isMobile ? periodSwitcher : undefined}
        actions={
          !isMobile ? (
            <>
              <Button variant="ghost" size="sm" onClick={openFilter}>
                <FilterIcon size={13} />
                <span>筛选</span>
                {hasDimensionFilter ? <Badge tone="accent">已筛</Badge> : null}
              </Button>
              {perspectiveSwitcher}
            </>
          ) : undefined
        }
        mobileAction={
          <IconButton
            label="口径与筛选"
            active={hasDimensionFilter || preset === 'custom'}
            size={36}
            onClick={openFilter}
          >
            <FilterIcon size={17} />
          </IconButton>
        }
      />

      {isMobile ? (
        <div className="flex flex-col gap-2.5">
          {perspectiveSwitcher}
          <div className="flex items-center gap-2">
            <div className="min-w-0 flex-1">{periodSwitcher}</div>
            {preset === 'custom' ? (
              <FilterChip
                label="自定义"
                active
                onRemove={() => {
                  const r = resolveStatsRange('month');
                  setPreset('month');
                  setStatsQuery({ ...statsQuery, start: r.start, end: r.end });
                }}
              />
            ) : null}
          </div>
        </div>
      ) : preset === 'custom' ? (
        <div className="flex items-center gap-1.5">
          <FilterChip
            label={`自定义：${statsRangeLabel(preset, activeRange)}`}
            active
            onRemove={() => {
              const r = resolveStatsRange('month');
              setPreset('month');
              setStatsQuery({ ...statsQuery, start: r.start, end: r.end });
            }}
          />
        </div>
      ) : null}

      {rangeError && !rangeLoaded ? (
        <ErrorState message={rangeError} onRetry={() => void refreshRangeStats()} />
      ) : !rangeLoaded && rangeLoading ? (
        <div className="flex flex-col gap-4">
          <Skeleton className="h-36 w-full rounded-[var(--ui-radius-card)]" />
          <div className="grid grid-cols-1 gap-4 min-[840px]:grid-cols-2">
            <Skeleton className="h-64 w-full rounded-[var(--ui-radius-card)]" />
            <Skeleton className="h-64 w-full rounded-[var(--ui-radius-card)]" />
          </div>
        </div>
      ) : rangeStats ? (
        <>
          <HeroBand
            eyebrow={`${statsRangeLabel(preset, activeRange)}结余`}
            primary={
              <>
                {rangeStats.balance > 0 ? (
                  <span className="hero-amount-sign">+</span>
                ) : rangeStats.balance < 0 ? (
                  <span className="hero-amount-sign">−</span>
                ) : null}
                <span className="hero-amount-currency">¥</span>
                <span>
                  {formatMoney(Math.abs(rangeStats.balance), { sign: 'none', withCurrency: false })}
                </span>
              </>
            }
            primaryNote={
              hasDimensionFilter ? (
                <Badge tone="neutral">
                  {mode === 'income' ? '收入' : '支出'} {currentCount} 笔
                </Badge>
              ) : rangeStats.income > 0 ? (
                <span>
                  储蓄率{' '}
                  <span className="num font-medium text-[var(--ui-text-primary)]">
                    {formatPercent((rangeStats.balance / rangeStats.income) * 100)}
                  </span>
                </span>
              ) : null
            }
            metrics={[
              {
                label: mode === 'income' ? '本期收入' : '本期支出',
                value: `¥${formatMoney(currentTotal, { sign: 'none', withCurrency: false })}`,
                sub: `${currentCount} 笔`,
                tone: mode === 'income' ? 'income' : 'expense',
              },
              {
                label: mode === 'income' ? '日均收入' : '日均花费',
                value: `¥${formatMoney(avgDaily, { sign: 'none', withCurrency: false })}`,
                sub: `共 ${rangeStats.days} 天`,
              },
              {
                label: '较上期',
                value: mom === null ? '—' : `${mom >= 0 ? '+' : ''}${formatPercent(mom)}`,
                sub:
                  previousTotal > 0
                    ? `上期 ¥${formatMoney(previousTotal, { sign: 'none', withCurrency: false })}`
                    : '上期无记录',
                tone: 'muted',
              },
            ]}
          />

          <div className="grid grid-cols-1 gap-4 min-[840px]:grid-cols-2">
            <GroupedCard title={mode === 'income' ? '收入构成' : '支出构成'} padded>
              <DonutChart
                data={categoryDist}
                total={currentTotal}
                mode={mode}
                onSelectCategory={handleDrillToStream}
              />
            </GroupedCard>

            <GroupedCard title="近 6 个月趋势" padded>
              <TrendChart data={rangeStats.monthly_trends} />
            </GroupedCard>
          </div>

          {mode === 'expense' ? (
            <GroupedCard
              title="本月预算执行"
              trailing={
                <Button variant="ghost" size="xs" onClick={() => openBudgetDialog()}>
                  <PlusIcon size={13} />
                  {budgets.length > 0 ? '管理预算' : '设置预算'}
                </Button>
              }
              padded
            >
              {budgetsQuery.isError ? (
                <div className="flex items-center justify-between gap-3 py-1 text-[13px] text-[var(--ui-status-danger-fg)]">
                  <span>预算加载失败</span>
                  <Button variant="secondary" size="xs" onClick={() => void budgetsQuery.refetch()}>
                    重试
                  </Button>
                </div>
              ) : budgets.length === 0 ? (
                <p className="py-1 text-[13px] text-[var(--ui-text-muted)]">暂未设置月度预算</p>
              ) : (
                <div className="grid grid-cols-1 gap-x-6 gap-y-3.5 min-[600px]:grid-cols-2">
                  {budgets.map((item) => {
                    const barColor =
                      item.status === 'exceeded'
                        ? 'var(--ui-status-danger-fg)'
                        : item.status === 'warning'
                          ? 'var(--ui-status-warning-fg)'
                          : 'var(--ui-accent-solid)';
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => openBudgetDialog(item)}
                        className="flex flex-col gap-1.5 rounded-[var(--ui-radius-ctrl)] p-2 -m-2 text-left transition-colors hover:bg-[var(--ui-surface-interactive-hover)] cursor-pointer"
                      >
                        <div className="flex items-center justify-between gap-2 text-[13px]">
                          <div className="flex min-w-0 items-center gap-2">
                            <span
                              aria-hidden="true"
                              className="h-1.5 w-1.5 shrink-0 rounded-full"
                              style={{ backgroundColor: barColor }}
                            />
                            <span className="truncate font-medium text-[var(--ui-text-primary)]">
                              {item.category_name}
                            </span>
                            {item.status === 'exceeded' ? (
                              <Badge tone="danger">已超支</Badge>
                            ) : item.status === 'warning' ? (
                              <Badge tone="warning">临近上限</Badge>
                            ) : null}
                          </div>
                          <span className="num shrink-0 font-medium text-[var(--ui-text-primary)]">
                            {formatPercent(item.usage_rate)}
                          </span>
                        </div>
                        <ProgressRail
                          ratio={Math.min(100, item.usage_rate)}
                          color={barColor}
                          height={4}
                          ariaLabel={`${item.category_name}预算进度`}
                        />
                        <div className="flex items-center justify-between text-[11.5px] text-[var(--ui-text-muted)]">
                          <span className="num">
                            ¥{formatMoney(item.spent, { sign: 'none', withCurrency: false })} / ¥
                            {formatMoney(item.amount, { sign: 'none', withCurrency: false })}
                          </span>
                          <span
                            className="num"
                            style={
                              item.remaining < 0
                                ? { color: 'var(--ui-status-danger-fg)', fontWeight: 500 }
                                : undefined
                            }
                          >
                            {item.remaining < 0
                              ? `超支 ¥${formatMoney(Math.abs(item.remaining), { sign: 'none', withCurrency: false })}`
                              : `余 ¥${formatMoney(item.remaining, { sign: 'none', withCurrency: false })}`}
                          </span>
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </GroupedCard>
          ) : null}

          <GroupedCard title={mode === 'income' ? '收入账户分布' : '支付渠道分布'} padded>
            {paymentDist.length === 0 ? (
              <p className="py-5 text-center text-[13px] text-[var(--ui-text-muted)]">
                当前区间暂无渠道记录
              </p>
            ) : (
              <div className="grid grid-cols-1 gap-3.5 min-[600px]:grid-cols-2">
                {paymentDist.map((pm) => (
                  <div key={pm.id} className="flex flex-col gap-1.5">
                    <div className="flex items-baseline justify-between gap-2 text-[13px]">
                      <span className="truncate font-medium text-[var(--ui-text-primary)]">
                        {pm.name}
                      </span>
                      <div className="flex shrink-0 items-baseline gap-2">
                        <span className="num font-medium text-[var(--ui-text-primary)]">
                          ¥{formatMoney(pm.amount, { sign: 'none', withCurrency: false })}
                        </span>
                        <span className="num w-[40px] text-right text-[11.5px] text-[var(--ui-text-muted)]">
                          {formatPercent(pm.percentage)}
                        </span>
                      </div>
                    </div>
                    <ProgressRail
                      ratio={pm.percentage}
                      color={mode === 'income' ? 'var(--fin-income)' : 'var(--ui-accent-solid)'}
                      height={4}
                    />
                  </div>
                ))}
              </div>
            )}
          </GroupedCard>
        </>
      ) : null}

      {/* Range & Dimension Filter Drawer */}
      <SheetDialog
        open={filterOpen}
        onClose={() => setFilterOpen(false)}
        title="统计口径与筛选"
        variant="drawer"
        footer={
          <div className="flex w-full items-center justify-between gap-2">
            <Button
              variant="ghost"
              size="sm"
              disabled={draftPreset === 'month' && !draftCatId && !draftTagId}
              onClick={() => {
                const m = resolveStatsRange('month');
                setDraftPreset('month');
                setDraftStart(m.start);
                setDraftEnd(m.end);
                setDraftCatId(undefined);
                setDraftTagId(undefined);
              }}
            >
              重置
            </Button>
            <div className="flex items-center gap-2">
              <Button variant="ghost" size="sm" onClick={() => setFilterOpen(false)}>
                取消
              </Button>
              <Button variant="primary" size="sm" onClick={applyFilter}>
                应用
              </Button>
            </div>
          </div>
        }
      >
        <div className="flex flex-col gap-5">
          <div>
            <div className="mb-2 text-[12px] font-medium text-[var(--ui-text-muted)]">时间范围</div>
            <div className="flex flex-wrap gap-1.5">
              {PRESET_OPTIONS.map((opt) => (
                <FilterChip
                  key={opt.value}
                  label={opt.label}
                  active={draftPreset === opt.value}
                  onClick={() => {
                    setDraftPreset(opt.value);
                    if (opt.value !== 'custom') {
                      const r = resolveStatsRange(opt.value);
                      setDraftStart(r.start);
                      setDraftEnd(r.end);
                    }
                  }}
                />
              ))}
            </div>
            {draftPreset === 'custom' ? (
              <div className="mt-3 grid grid-cols-2 gap-2.5">
                <div className="flex flex-col gap-1">
                  <label htmlFor="stats-start" className="text-[12px] text-[var(--ui-text-muted)]">
                    开始日期
                  </label>
                  <input
                    id="stats-start"
                    type="date"
                    value={draftStart}
                    onChange={(e) => setDraftStart(e.target.value)}
                    className="mono-input num"
                  />
                </div>
                <div className="flex flex-col gap-1">
                  <label htmlFor="stats-end" className="text-[12px] text-[var(--ui-text-muted)]">
                    结束日期
                  </label>
                  <input
                    id="stats-end"
                    type="date"
                    value={draftEnd}
                    onChange={(e) => setDraftEnd(e.target.value)}
                    className="mono-input num"
                  />
                </div>
              </div>
            ) : null}
          </div>

          <div>
            <div className="mb-2 text-[12px] font-medium text-[var(--ui-text-muted)]">按分类限定</div>
            <div className="flex flex-wrap gap-1.5">
              <FilterChip
                label="全部维度"
                active={!draftCatId}
                onClick={() => {
                  setDraftCatId(undefined);
                  setDraftTagId(undefined);
                }}
              />
              {selectableCategories.map((cat) => (
                <FilterChip
                  key={cat.id}
                  label={cat.name}
                  active={draftCatId === cat.id}
                  onClick={() => {
                    setDraftCatId(cat.id);
                    setDraftTagId(undefined);
                  }}
                />
              ))}
            </div>
          </div>

          {draftCategory && draftCategory.tags.length > 0 ? (
            <div>
              <div className="mb-2 text-[12px] font-medium text-[var(--ui-text-muted)]">
                {draftCategory.name} · 标签
              </div>
              <div className="flex flex-wrap gap-1.5">
                <FilterChip
                  label="全部标签"
                  active={!draftTagId}
                  onClick={() => setDraftTagId(undefined)}
                />
                {draftCategory.tags.map((tag) => (
                  <FilterChip
                    key={tag.id}
                    label={tag.name}
                    active={draftTagId === tag.id}
                    onClick={() => setDraftTagId(tag.id)}
                  />
                ))}
              </div>
            </div>
          ) : null}
        </div>
      </SheetDialog>

      {/* Budget Management Sheet */}
      <SheetDialog
        open={budgetOpen}
        onClose={() => setBudgetOpen(false)}
        title="月度预算设置"
        maxWidthClass="min-[840px]:max-w-[420px]"
        busy={budgetBusy}
        footer={
          <Button variant="ghost" size="sm" onClick={() => setBudgetOpen(false)} disabled={budgetBusy}>
            关闭
          </Button>
        }
      >
        <div className="flex flex-col gap-4">
          <div className="flex flex-col gap-2.5">
            <div className="flex flex-col gap-1">
              <label htmlFor="budget-target" className="text-[12px] font-medium text-[var(--ui-text-muted)]">
                预算范围
              </label>
              <SelectField
                id="budget-target"
                value={budgetTargetKey}
                onChange={(key) => {
                  setBudgetTargetKey(key);
                  const found = budgets.find((b) =>
                    key === 'total' ? b.category_id === null : String(b.category_id) === key
                  );
                  setBudgetAmountInput(found ? found.amount.toFixed(2) : '');
                }}
                options={[
                  { value: 'total', label: '月度总预算' },
                  ...expenseCategories.map((c) => ({
                    value: String(c.id),
                    label: c.name,
                  })),
                ]}
              />
            </div>

            <div className="flex items-end gap-2">
              <div className="flex flex-1 flex-col gap-1">
                <label htmlFor="budget-amount" className="text-[12px] font-medium text-[var(--ui-text-muted)]">
                  每月限额（元）
                </label>
                <input
                  id="budget-amount"
                  type="text"
                  inputMode="decimal"
                  placeholder="3000"
                  value={budgetAmountInput}
                  onChange={(e) => {
                    if (/^\d*\.?\d{0,2}$/.test(e.target.value)) setBudgetAmountInput(e.target.value);
                  }}
                  className="mono-input num"
                />
              </div>
              <Button variant="primary" size="sm" loading={budgetBusy} onClick={() => void handleSaveBudget()}>
                保存
              </Button>
            </div>
          </div>

          {budgets.length > 0 ? (
            <div className="border-t border-[var(--ui-border-hairline)] pt-3">
              <div className="mb-2 text-[12px] font-medium text-[var(--ui-text-muted)]">已设预算</div>
              <ul className="mono-list rounded-[var(--ui-radius-ctrl)] bg-[var(--ui-surface-subtle)]">
                {budgets.map((item) => (
                  <li key={item.id} className="flex items-center justify-between gap-2 px-3 py-2">
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-[13px] font-medium text-[var(--ui-text-primary)]">
                        {item.category_name}
                      </div>
                      <div className="num text-[11.5px] text-[var(--ui-text-muted)]">
                        ¥{formatMoney(item.amount, { sign: 'none', withCurrency: false })}
                      </div>
                    </div>
                    <IconButton
                      label={`删除预算：${item.category_name}`}
                      size={28}
                      tone="danger"
                      disabled={budgetBusy}
                      onClick={() => void handleDeleteBudget(item.id)}
                    >
                      <TrashIcon size={14} />
                    </IconButton>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>
      </SheetDialog>
    </div>
  );
};
