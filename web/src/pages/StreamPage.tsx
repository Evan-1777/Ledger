import { useEffect, useMemo, useRef, useState } from 'react';
import type { FC } from 'react';
import {
  ArrowDownLeft,
  ArrowLeft,
  ArrowUpRight,
  Check,
  CheckSquare,
  ChevronDown,
  ChevronRight,
  Cloud,
  CloudOff,
  Copy,
  Pencil,
  RefreshCw,
  RotateCcw,
  Search,
  SlidersHorizontal,
  Trash2,
  X,
} from 'lucide-react';
import { Button, Input, SegmentedControl } from '../ui';
import type { SegmentedOption } from '../ui';
import { api } from '../lib/api';
import type { Transaction, TransactionQuery } from '../lib/api';
import { formatAmount } from '../lib/format';
import { lifecycle } from '../native/lifecycle';
import {
  buildMetaParts,
  buildQuerySummary,
  daysToCoverMonth,
  formatEarlierDate,
  formatTime,
  getMonthDaysCount,
  getNetEffectiveAmount,
  getRefundAmount,
  groupTransactionsByDay,
  isFullyRefunded,
  isPartiallyRefunded,
  isRefunded,
  isUnfilteredQuery,
  listRecentMonths,
  summarizeMonthTransactions,
  toLocalDateKey,
  toLocalMonthKey,
} from './streamUtils';
import { useLedger } from '../state/LedgerContext';
import { useMobileClient } from '../state/MobileClientContext';
import { SettingsTriggerButton, useAppShell } from '../components/AppShell';
import { DailySpendPlot, Figure, money, monthName } from '../components/ledger/Transactions';
import {
  CategoryGlyph,
  ConfirmDialog,
  EmptyState,
  ErrorState,
  FittedSheet,
  MoneyText,
  Skeleton,
} from '../components/primitives';

const FILTER_TYPE_OPTIONS: readonly SegmentedOption<NonNullable<TransactionQuery['type']>>[] = [
  { id: 'all', label: '全部' },
  { id: 'expense', label: '支出' },
  { id: 'income', label: '收入' },
  { id: 'transfer', label: '转账' },
  { id: 'repayment', label: '还款' },
];

const TYPE_NAME: Record<Transaction['type'], string> = {
  expense: '支出',
  income: '收入',
  transfer: '转账',
  repayment: '还款',
};

export const StreamPage: FC = () => {
  const {
    categories,
    paymentMethods,
    transactions,
    transactionQuery,
    transactionsLoading,
    transactionsLoaded,
    transactionsError,
    txWindowDays,
    txHasMore,
    txLatestOlderAt,
    transactionsExpanding,
    ensureTransactionWindowDays,
    loadMoreTransactions,
    setTransactionQuery,
    refreshTransactions,
    onTransactionMutated,
    showToast,
  } = useLedger();

  const {
    scrolled,
    setActiveTab,
    openCreateRecord,
    openEditRecord,
    openDuplicateRecord,
    setFabHidden,
    scrollContainerRef,
  } = useAppShell();

  const mobileClient = useMobileClient();

  const now = useMemo(() => new Date(), []);
  const currentMonth = useMemo(() => toLocalMonthKey(now), [now]);
  const [selectedMonth, setSelectedMonth] = useState<string>(currentMonth);
  const [selectedDay, setSelectedDay] = useState<number | null>(null);
  const [monthSheetOpen, setMonthSheetOpen] = useState(false);

  // Search mode (global search across all dates, explicitly labeled)
  const [searchOpen, setSearchOpen] = useState(Boolean(transactionQuery.q));
  const [searchInput, setSearchInput] = useState(transactionQuery.q ?? '');
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    setSearchInput(transactionQuery.q ?? '');
    if (transactionQuery.q) {
      setSearchOpen(true);
    }
  }, [transactionQuery.q]);

  const handleSearchChange = (value: string) => {
    setSearchInput(value);
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => {
      setTransactionQuery({ ...transactionQuery, q: value.trim() || undefined });
    }, 300);
  };

  const exitSearch = () => {
    if (debounceRef.current) clearTimeout(debounceRef.current);
    setSearchOpen(false);
    setSearchInput('');
    if (transactionQuery.q) {
      setTransactionQuery({ ...transactionQuery, q: undefined });
    }
  };

  useEffect(() => {
    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
    };
  }, []);

  // Filter sheet draft state
  const [filterOpen, setFilterOpen] = useState(false);
  const [draftQuery, setDraftQuery] = useState<TransactionQuery>(transactionQuery);

  const openFilterSheet = () => {
    setDraftQuery({ ...transactionQuery });
    setFilterOpen(true);
  };

  const applyFilter = () => {
    setTransactionQuery({ ...draftQuery, q: searchInput.trim() || undefined });
    setSelectedDay(null);
    setFilterOpen(false);
  };

  const resetFilter = () => {
    const next: TransactionQuery = { type: 'all', q: searchInput.trim() || undefined };
    setDraftQuery(next);
    setTransactionQuery(next);
    setSelectedDay(null);
    setFilterOpen(false);
  };

  const clearAllFilters = () => {
    if (debounceRef.current) clearTimeout(debounceRef.current);
    setSearchOpen(false);
    setSearchInput('');
    setSelectedDay(null);
    setTransactionQuery({ type: 'all' });
  };

  // Detail sheet state
  const [selectedTx, setSelectedTx] = useState<Transaction | null>(null);
  const [refundMode, setRefundMode] = useState(false);
  const [refundAmountStr, setRefundAmountStr] = useState('');
  const [actionBusy, setActionBusy] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<Transaction | null>(null);

  useEffect(() => {
    if (!selectedTx) return;
    const fresh = transactions.find((t) => t.id === selectedTx.id);
    if (fresh) {
      setSelectedTx(fresh);
    }
  }, [transactions, selectedTx]);

  // Batch select mode
  const [batchMode, setBatchMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [batchEditOpen, setBatchEditOpen] = useState(false);
  const [batchConfirmDelete, setBatchConfirmDelete] = useState(false);
  const [batchCategoryId, setBatchCategoryId] = useState<number>(0);
  const [batchTagId, setBatchTagId] = useState<number>(0);
  const [batchPaymentMethodId, setBatchPaymentMethodId] = useState<number>(0);
  const [batchBusy, setBatchBusy] = useState(false);

  useEffect(() => {
    setFabHidden(batchMode);
    return () => setFabHidden(false);
  }, [batchMode, setFabHidden]);

  const exitBatchMode = () => {
    setBatchMode(false);
    setSelectedIds([]);
  };

  const toggleSelectTx = (id: number) => {
    lifecycle.impactLight();
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const unfiltered = isUnfilteredQuery(transactionQuery);
  const isGlobalSearch = searchOpen || Boolean(transactionQuery.q?.trim());

  // Ensure unfiltered window covers from target month's 1st day through today
  const neededDays = useMemo(
    () => daysToCoverMonth(selectedMonth, now),
    [selectedMonth, now]
  );

  useEffect(() => {
    if (!unfiltered || isGlobalSearch) return;
    ensureTransactionWindowDays?.(neededDays);
  }, [unfiltered, isGlobalSearch, neededDays, ensureTransactionWindowDays]);

  const effectiveCoveredDays =
    txWindowDays ?? (txHasMore === false ? Number.POSITIVE_INFINITY : 30);
  const monthCovered =
    !unfiltered ||
    txHasMore === false ||
    effectiveCoveredDays >= neededDays;

  const excludedCategoryIds = useMemo(
    () => new Set(categories.filter((c) => c.exclude_from_stats).map((c) => c.id)),
    [categories]
  );

  const monthSummary = useMemo(
    () => summarizeMonthTransactions(transactions, selectedMonth, excludedCategoryIds, now),
    [transactions, selectedMonth, excludedCategoryIds, now]
  );

  const visibleTransactions = useMemo(() => {
    if (isGlobalSearch) return transactions;
    if (selectedDay === null) return monthSummary.monthRows;
    return monthSummary.monthRows.filter(
      (tx) => Number(toLocalDateKey(tx.transacted_at).slice(8, 10)) === selectedDay
    );
  }, [isGlobalSearch, transactions, selectedDay, monthSummary.monthRows]);

  const shownTotals = useMemo(() => {
    if (selectedDay === null) {
      return {
        expenseCents: monthSummary.expenseCents,
        incomeCents: monthSummary.incomeCents,
        balanceCents: monthSummary.balanceCents,
      };
    }
    let expenseCents = 0;
    let incomeCents = 0;
    for (const tx of visibleTransactions) {
      if (excludedCategoryIds.has(tx.category_id)) continue;
      const netCents = Math.round(getNetEffectiveAmount(tx) * 100);
      if (netCents <= 0) continue;
      if (tx.type === 'expense') expenseCents += netCents;
      else if (tx.type === 'income') incomeCents += netCents;
    }
    return {
      expenseCents,
      incomeCents,
      balanceCents: incomeCents - expenseCents,
    };
  }, [selectedDay, monthSummary, visibleTransactions, excludedCategoryIds]);

  const dayGroups = useMemo(
    () => groupTransactionsByDay(visibleTransactions, excludedCategoryIds, now),
    [visibleTransactions, excludedCategoryIds, now]
  );

  const activeSummaryChips = useMemo(
    () => buildQuerySummary(transactionQuery, categories, paymentMethods),
    [transactionQuery, categories, paymentMethods]
  );

  const activeFilterCount = useMemo(() => {
    let n = 0;
    if (transactionQuery.type && transactionQuery.type !== 'all') n += 1;
    if (transactionQuery.categoryId) n += 1;
    if (transactionQuery.paymentMethodId) n += 1;
    return n;
  }, [transactionQuery]);

  const selectableMonths = useMemo(() => {
    const set = new Set(listRecentMonths(now, 12));
    set.add(selectedMonth);
    for (const tx of transactions) {
      const mk = toLocalDateKey(tx.transacted_at).slice(0, 7);
      if (/^\d{4}-\d{2}$/.test(mk)) set.add(mk);
    }
    return Array.from(set).sort((a, b) => b.localeCompare(a));
  }, [now, selectedMonth, transactions]);

  const monthDaysCount = getMonthDaysCount(selectedMonth);
  const lastDay = selectedMonth === currentMonth ? now.getDate() : monthDaysCount;

  // Refund handlers
  const handleRefundSubmit = async () => {
    if (!selectedTx || actionBusy) return;
    const raw = refundAmountStr.trim();
    const maxAmt = Math.abs(selectedTx.amount);
    let amount: number | undefined;
    if (raw) {
      const n = Number(raw);
      if (!Number.isFinite(n) || n <= 0 || n > maxAmt + 0.001) {
        showToast('error', `退款金额需在 0.01 至 ${maxAmt.toFixed(2)} 元之间`);
        return;
      }
      amount = Math.round(n * 100) / 100;
    }

    setActionBusy(true);
    try {
      const updated = await api.refundTransaction(selectedTx.id, amount);
      setSelectedTx(updated);
      setRefundMode(false);
      setRefundAmountStr('');
      showToast('success', '已记录退款');
      await onTransactionMutated();
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : '退款失败');
    } finally {
      setActionBusy(false);
    }
  };

  const handleCancelRefund = async (tx: Transaction) => {
    if (actionBusy) return;
    setActionBusy(true);
    try {
      const updated = await api.cancelRefundTransaction(tx.id);
      setSelectedTx(updated);
      showToast('success', '已撤销退款');
      await onTransactionMutated();
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : '撤销退款失败');
    } finally {
      setActionBusy(false);
    }
  };

  const handleDeleteConfirm = async () => {
    if (!deleteTarget || actionBusy) return;
    setActionBusy(true);
    try {
      await api.deleteTransaction(deleteTarget.id);
      showToast('success', '账单已删除');
      setDeleteTarget(null);
      setSelectedTx(null);
      await onTransactionMutated();
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : '删除失败');
    } finally {
      setActionBusy(false);
    }
  };

  const handleBatchDelete = async () => {
    if (selectedIds.length === 0 || batchBusy) return;
    setBatchBusy(true);
    try {
      const res = await api.batchDeleteTransactions(selectedIds);
      showToast('success', `已删除 ${res.deleted} 笔账单`);
      setBatchConfirmDelete(false);
      exitBatchMode();
      await onTransactionMutated();
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : '批量删除失败');
    } finally {
      setBatchBusy(false);
    }
  };

  const handleBatchUpdate = async () => {
    if (selectedIds.length === 0 || batchBusy) return;
    if (!batchCategoryId && !batchPaymentMethodId) {
      showToast('error', '请至少选择一项要修改的属性');
      return;
    }
    setBatchBusy(true);
    try {
      const payload: {
        ids: number[];
        category_id?: number;
        tag_id?: number;
        payment_method_id?: number;
      } = { ids: selectedIds };
      if (batchCategoryId) {
        payload.category_id = batchCategoryId;
        if (batchTagId) payload.tag_id = batchTagId;
      }
      if (batchPaymentMethodId) {
        payload.payment_method_id = batchPaymentMethodId;
      }
      const res = await api.batchUpdateTransactions(payload);
      showToast('success', `已更新 ${res.updated} 笔账单`);
      setBatchEditOpen(false);
      setBatchCategoryId(0);
      setBatchTagId(0);
      setBatchPaymentMethodId(0);
      exitBatchMode();
      await onTransactionMutated();
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : '批量修改失败');
    } finally {
      setBatchBusy(false);
    }
  };

  // MyGo topbar sync pill
  const renderSyncPill = () => {
    if (!mobileClient.enabled || !mobileClient.settings.show_sync_badge || !mobileClient.status) {
      return null;
    }
    const st = mobileClient.status;
    let label: string;
    let tone: 'default' | 'success' | 'warning' | 'danger' = 'default';
    let Icon: typeof Cloud;

    if (mobileClient.syncing) {
      label = '同步中';
      Icon = RefreshCw;
    } else if (st.connected && st.session_expired) {
      label = '会话过期';
      tone = 'danger';
      Icon = CloudOff;
    } else if (st.failed_ops > 0) {
      label = `失败 ${st.failed_ops}`;
      tone = 'danger';
      Icon = CloudOff;
    } else if (!st.connected) {
      label = '仅本地';
      Icon = CloudOff;
    } else if (st.pending_ops > 0) {
      label = `待同步 ${st.pending_ops}`;
      tone = 'warning';
      Icon = Cloud;
    } else if (!st.online) {
      label = '无网络';
      tone = 'warning';
      Icon = CloudOff;
    } else {
      label = '已同步';
      tone = 'success';
      Icon = Cloud;
    }

    return (
      <button
        type="button"
        onClick={() => {
          if (st.connected && !st.session_expired && !mobileClient.syncing) {
            void mobileClient.syncNow(false).catch(() => {});
          } else {
            setActiveTab('settings');
          }
        }}
        aria-label={`同步状态：${label}`}
        className="soft-tag cursor-pointer !py-1 !px-2 mr-1"
        data-tone={tone === 'default' ? undefined : tone}
      >
        <Icon
          size={12}
          strokeWidth={1.8}
          className={mobileClient.syncing ? 'animate-spin' : undefined}
          aria-hidden="true"
        />
        <span>{label}</span>
      </button>
    );
  };

  const draftCategories = useMemo(() => {
    if (draftQuery.type === 'expense') return categories.filter((c) => c.type === 'expense');
    if (draftQuery.type === 'income') return categories.filter((c) => c.type === 'income');
    return categories.filter((c) => c.type !== 'system');
  }, [categories, draftQuery.type]);

  const draftSelectedCategory = useMemo(
    () => draftCategories.find((c) => c.id === draftQuery.categoryId) ?? null,
    [draftCategories, draftQuery.categoryId]
  );

  const batchEditableCategories = useMemo(
    () => categories.filter((c) => c.type !== 'system'),
    [categories]
  );
  const batchSelectedCategory = useMemo(
    () => batchEditableCategories.find((c) => c.id === batchCategoryId) ?? null,
    [batchEditableCategories, batchCategoryId]
  );

  return (
    <div className="mobile-dock-clearance">
      <header className="ld-header" data-scrolled={scrolled ? 'true' : undefined}>
        {searchOpen ? (
          <>
            <Button iconOnly variant="ghost" aria-label="退出搜索" onClick={exitSearch}>
              <ArrowLeft aria-hidden="true" />
            </Button>
            <Input
              autoFocus
              aria-label="搜索账单"
              placeholder="搜索全部流水：备注、分类或账户"
              clearable
              value={searchInput}
              onClear={() => handleSearchChange('')}
              onChange={(e) => handleSearchChange(e.target.value)}
            />
          </>
        ) : (
          <>
            <h1 className="sr-only">流水</h1>
            <Button
              variant="ghost"
              className="ld-month"
              aria-label={`选择月份，当前 ${monthName(selectedMonth)}`}
              onClick={() => setMonthSheetOpen(true)}
            >
              {monthName(selectedMonth)}
              <ChevronDown aria-hidden="true" />
            </Button>
            <div className="ld-end" />
            {renderSyncPill()}
            <Button
              iconOnly
              variant="ghost"
              aria-label="搜索"
              onClick={() => setSearchOpen(true)}
            >
              <Search aria-hidden="true" />
            </Button>
            <Button
              iconOnly
              variant={activeFilterCount > 0 ? 'subtle' : 'ghost'}
              aria-label={activeFilterCount > 0 ? `筛选账单（已选 ${activeFilterCount} 项）` : '筛选账单'}
              onClick={openFilterSheet}
            >
              <SlidersHorizontal aria-hidden="true" />
            </Button>
            <Button
              iconOnly
              variant={batchMode ? 'subtle' : 'ghost'}
              aria-label={batchMode ? '退出批量选择' : '批量选择'}
              onClick={() => (batchMode ? exitBatchMode() : setBatchMode(true))}
            >
              <CheckSquare aria-hidden="true" />
            </Button>
            <SettingsTriggerButton />
          </>
        )}
      </header>

      <div className="ld-page">
        {/* Global Search Scope Banner */}
        {isGlobalSearch && (
          <div className="flex items-center justify-between gap-2 pb-3 text-[13px] text-[var(--muted)]">
            <span>
              {transactionQuery.q?.trim()
                ? `全部时间搜索「${transactionQuery.q.trim()}」 · ${visibleTransactions.length} 笔`
                : '输入关键词搜索全部时间流水'}
            </span>
            {activeSummaryChips.length > 0 && (
              <button
                type="button"
                onClick={clearAllFilters}
                className="text-[12px] font-medium text-[var(--ui-text-secondary)] underline underline-offset-2"
              >
                清除条件
              </button>
            )}
          </div>
        )}

        {/* Active Filter Summary Chips (when filtered without global search) */}
        {!unfiltered && !isGlobalSearch && (
          <div className="flex flex-wrap items-center gap-1.5 pb-2">
            {activeSummaryChips.map((chip) => (
              <span key={chip} className="soft-tag">
                {chip}
              </span>
            ))}
            <button
              type="button"
              onClick={clearAllFilters}
              className="px-1 text-[12px] font-medium text-[var(--muted)] underline underline-offset-2"
            >
              清除筛选
            </button>
          </div>
        )}

        {/* Monthly Overview & Interactive Daily Spend Plot */}
        {!isGlobalSearch && (
          !monthCovered || (!transactionsLoaded && transactionsLoading) ? (
            <section aria-label="月度概览加载中" className="ld-overview">
              <Skeleton className="h-4 w-16" />
              <Skeleton className="mt-2 h-11 w-48" />
              <Skeleton className="mt-4 h-4 w-44" />
              <Skeleton className="mt-6 h-24 w-full" />
            </section>
          ) : (
            <section aria-label="月度收支概览" className="ld-overview">
              <div className="ld-line">
                <div>
                  <h2>{selectedDay ? `${selectedDay} 日支出` : '月支出'}</h2>
                  <Figure cents={shownTotals.expenseCents} />
                </div>
                {selectedDay !== null ? (
                  <Button
                    variant="subtle"
                    className="ld-link"
                    onClick={() => setSelectedDay(null)}
                  >
                    整月
                    <X aria-hidden="true" />
                  </Button>
                ) : (
                  <Button
                    variant="ghost"
                    className="ld-link"
                    onClick={() => setActiveTab('stats')}
                  >
                    收支分析
                    <ChevronRight aria-hidden="true" />
                  </Button>
                )}
              </div>

              <div className="ld-summary">
                <span>
                  <ArrowDownLeft className="ld-gain" aria-hidden="true" />
                  收入 <b>{money(shownTotals.incomeCents)}</b>
                </span>
                <span>
                  <ArrowUpRight aria-hidden="true" />
                  结余{' '}
                  <b>
                    {shownTotals.balanceCents < 0 ? '−' : ''}
                    {money(shownTotals.balanceCents)}
                  </b>
                </span>
              </div>

              <DailySpendPlot
                daily={monthSummary.dailyExpenseCents}
                day={selectedDay}
                last={lastDay}
                onSelectDay={(nextDay) => {
                  lifecycle.impactLight();
                  setSelectedDay(nextDay);
                }}
              />
            </section>
          )
        )}

        {/* Transaction Day Groups */}
        {(!transactionsLoaded && transactionsLoading) || (!isGlobalSearch && !monthCovered) ? (
          <div className="flex flex-col gap-3 pt-2">
            <Skeleton className="h-14 w-full" />
            <Skeleton className="h-14 w-full" />
            <Skeleton className="h-14 w-full" />
          </div>
        ) : transactionsError && transactions.length === 0 ? (
          <ErrorState message={transactionsError} onRetry={() => void refreshTransactions()} />
        ) : dayGroups.length === 0 ? (
          <EmptyState
            title={
              selectedDay !== null
                ? `${selectedDay} 日暂无流水`
                : unfiltered
                  ? `${monthName(selectedMonth)}暂无流水`
                  : '没有符合条件的流水'
            }
            action={
              selectedDay !== null ? (
                <Button variant="subtle" size="sm" onClick={() => setSelectedDay(null)}>
                  查看整月
                </Button>
              ) : unfiltered ? (
                <Button variant="solid" size="sm" onClick={() => openCreateRecord()}>
                  记一笔
                </Button>
              ) : (
                <Button variant="subtle" size="sm" onClick={clearAllFilters}>
                  清除筛选
                </Button>
              )
            }
          />
        ) : (
          <div>
            {dayGroups.map((group) => {
              const netDayCents = Math.round((group.incomeTotal - group.expenseTotal) * 100);
              const dayNetText =
                group.incomeTotal === 0 && group.expenseTotal === 0
                  ? ''
                  : `${netDayCents < 0 ? '−' : '+'}${money(netDayCents)}`;
              const isTodayOrYesterday =
                group.dayInfo.primary === '今天' || group.dayInfo.primary === '昨天';
              const subDateText = isTodayOrYesterday
                ? group.dayInfo.sub.split(' ')[0] ?? group.dayInfo.sub
                : group.dayInfo.sub;

              return (
                <section
                  key={group.dateKey}
                  aria-label={group.dayInfo.primary}
                  className="ld-day"
                >
                  <h2>
                    <strong>{group.dayInfo.primary}</strong>
                    {subDateText && <span>{subDateText}</span>}
                    {dayNetText && <span className="ld-end">{dayNetText}</span>}
                  </h2>

                  {group.items.map((tx) => {
                    const formatted = formatAmount(tx.amount, tx.type, tx.amount_cents);
                    const refunded = isRefunded(tx);
                    const fullRef = isFullyRefunded(tx);
                    const partRef = isPartiallyRefunded(tx);
                    const netAmt = getNetEffectiveAmount(tx);
                    const refundAmt = getRefundAmount(tx);
                    const meta = buildMetaParts(tx).join(' · ');
                    const isSelected = selectedIds.includes(tx.id);
                    const amountClass = fullRef
                      ? 'ld-muted-ink line-through'
                      : tx.type === 'income'
                        ? 'ld-gain'
                        : tx.type === 'repayment'
                          ? 'ld-repay'
                          : '';

                    return (
                      <Button
                        key={tx.id}
                        variant="ghost"
                        className={`ld-row ${isSelected ? 'ld-row--selected' : ''}`}
                        onClick={() => {
                          if (batchMode) {
                            toggleSelectTx(tx.id);
                          } else {
                            setRefundMode(false);
                            setRefundAmountStr('');
                            setSelectedTx(tx);
                          }
                        }}
                      >
                        {batchMode ? (
                          <span
                            aria-hidden="true"
                            className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full border transition-colors mx-1"
                            style={{
                              borderColor: isSelected
                                ? 'var(--pine)'
                                : 'var(--ui-border-strong)',
                              background: isSelected ? 'var(--pine)' : 'transparent',
                              color: 'var(--ui-accent-contrast)',
                            }}
                          >
                            {isSelected && <Check size={12} strokeWidth={2.5} />}
                          </span>
                        ) : (
                          <CategoryGlyph name={tx.category_name} type={tx.type} size={24} />
                        )}

                        <span className="ld-label">
                          <span className="inline-flex flex-wrap items-center gap-1.5">
                            <span>{tx.description || tx.tag_name || tx.category_name}</span>
                            {fullRef && <span className="soft-tag">已退款</span>}
                            {partRef && (
                              <span className="soft-tag" data-tone="warning">
                                退 ¥{refundAmt.toFixed(2)}
                              </span>
                            )}
                          </span>
                          <small>{meta}</small>
                        </span>

                        <span className={`shrink-0 text-right tabular-nums ${amountClass}`}>
                          {partRef ? (
                            <span className="flex flex-col items-end">
                              <span>
                                {formatted.sign}¥
                                {netAmt.toLocaleString('zh-CN', {
                                  minimumFractionDigits: 2,
                                  maximumFractionDigits: 2,
                                })}
                              </span>
                              <small className="line-through text-[11px] text-[var(--muted)]">
                                {formatted.formattedText}
                              </small>
                            </span>
                          ) : (
                            <span className={refunded ? 'line-through' : undefined}>
                              {formatted.formattedText}
                            </span>
                          )}
                        </span>
                      </Button>
                    );
                  })}
                </section>
              );
            })}

            {/* Load earlier records hint when unfiltered and older records exist */}
            {unfiltered && !isGlobalSearch && txHasMore && txLatestOlderAt && (
              <div className="flex justify-center pt-4 pb-1">
                <Button
                  variant="subtle"
                  size="sm"
                  loading={transactionsExpanding}
                  onClick={() => void loadMoreTransactions()}
                >
                  加载更早账单（{formatEarlierDate(txLatestOlderAt)}）
                </Button>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Conditional Floating Batch Action Bar */}
      {batchMode && selectedIds.length > 0 && (
        <div className="mobile-floating-bar" role="region" aria-label="批量操作栏">
          <span className="pl-1 text-[13px] font-medium tabular-nums text-[var(--ink)]">
            已选 {selectedIds.length} 笔
          </span>
          <div className="flex items-center gap-1.5">
            <Button
              variant="subtle"
              size="sm"
              onClick={() => {
                setBatchCategoryId(0);
                setBatchTagId(0);
                setBatchPaymentMethodId(0);
                setBatchEditOpen(true);
              }}
            >
              修改
            </Button>
            <Button
              variant="danger"
              size="sm"
              onClick={() => setBatchConfirmDelete(true)}
            >
              删除
            </Button>
            <Button variant="ghost" size="sm" onClick={exitBatchMode}>
              取消
            </Button>
          </div>
        </div>
      )}

      {/* Month Picker Sheet */}
      <FittedSheet
        open={monthSheetOpen}
        onClose={() => setMonthSheetOpen(false)}
        title="选择月份"
        testId="month-picker-sheet"
      >
        <div className="pb-2">
          {selectableMonths.map((value) => (
            <Button
              key={value}
              variant="ghost"
              className="ld-row"
              onClick={() => {
                lifecycle.impactLight();
                setSelectedMonth(value);
                setSelectedDay(null);
                setMonthSheetOpen(false);
                scrollContainerRef.current?.scrollTo(0, 0);
              }}
            >
              <span className="ld-label">{monthName(value)}</span>
              {selectedMonth === value && <Check className="ld-gain" aria-hidden="true" />}
            </Button>
          ))}
        </div>
      </FittedSheet>

      {/* Transaction Detail & Quick Action Sheet */}
      <FittedSheet
        open={selectedTx !== null}
        onClose={() => {
          setSelectedTx(null);
          setRefundMode(false);
        }}
        title={selectedTx ? selectedTx.description || selectedTx.category_name : '账单详情'}
        testId="tx-detail-sheet"
      >
        {selectedTx && (
          <div className="flex flex-col gap-4 pb-2">
            <div className="flex items-center justify-between gap-3 py-2 border-b border-[var(--line)]">
              <div className="flex items-center gap-3 min-w-0">
                <CategoryGlyph name={selectedTx.category_name} type={selectedTx.type} size={28} />
                <div className="min-w-0">
                  <div className="text-[14px] font-medium text-[var(--ink)]">
                    {TYPE_NAME[selectedTx.type]}
                  </div>
                  <div className="text-[12px] text-[var(--muted)]">
                    {toLocalDateKey(selectedTx.transacted_at)} {formatTime(selectedTx.transacted_at)}
                  </div>
                </div>
              </div>
              <div className="text-right tabular-nums shrink-0">
                <MoneyText
                  value={formatAmount(selectedTx.amount, selectedTx.type, selectedTx.amount_cents).formattedText}
                  size="lg"
                  className={selectedTx.type === 'income' ? 'ld-gain' : ''}
                />
                {isRefunded(selectedTx) && (
                  <div className="text-[12px] text-[var(--ui-status-warning-fg)]">
                    已退 ¥{getRefundAmount(selectedTx).toFixed(2)}
                  </div>
                )}
              </div>
            </div>

            <div>
              {(selectedTx.type === 'expense' || selectedTx.type === 'income') && (
                <div className="ld-setting">
                  <span>分类与标签</span>
                  <span className="font-medium">
                    {selectedTx.category_name} · {selectedTx.tag_name}
                  </span>
                </div>
              )}
              <div className="ld-setting">
                <span>账户</span>
                <span className="font-medium">
                  {selectedTx.source_payment_method_name
                    ? `${selectedTx.source_payment_method_name} → ${selectedTx.payment_method_name}`
                    : selectedTx.payment_method_name}
                </span>
              </div>
              {selectedTx.fee && selectedTx.fee > 0 ? (
                <div className="ld-setting">
                  <span>手续费</span>
                  <span className="font-medium tabular-nums">
                    ¥{selectedTx.fee.toFixed(2)}
                  </span>
                </div>
              ) : null}
            </div>

            {refundMode && (
              <div className="flex flex-col gap-2 rounded-[14px] bg-[var(--ui-surface-subtle)] p-3">
                <span className="text-[12px] font-medium text-[var(--ui-text-secondary)]">
                  输入退款金额（留空则全额退款 ¥{Math.abs(selectedTx.amount).toFixed(2)}）
                </span>
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    inputMode="decimal"
                    placeholder={Math.abs(selectedTx.amount).toFixed(2)}
                    value={refundAmountStr}
                    onChange={(e) => setRefundAmountStr(e.target.value.replace(/[^\d.]/g, ''))}
                    className="mobile-input !min-h-[38px] flex-1 tabular-nums"
                  />
                  <Button
                    variant="solid"
                    size="sm"
                    loading={actionBusy}
                    onClick={() => void handleRefundSubmit()}
                  >
                    确认退款
                  </Button>
                </div>
              </div>
            )}

            <div className="grid grid-cols-2 gap-2 pt-1">
              <Button
                variant="subtle"
                size="md"
                onClick={() => {
                  const tx = selectedTx;
                  setSelectedTx(null);
                  openEditRecord(tx);
                }}
              >
                <Pencil size={15} strokeWidth={1.6} aria-hidden="true" />
                编辑
              </Button>
              <Button
                variant="subtle"
                size="md"
                onClick={() => {
                  const tx = selectedTx;
                  setSelectedTx(null);
                  openDuplicateRecord(tx);
                }}
              >
                <Copy size={15} strokeWidth={1.6} aria-hidden="true" />
                再记一笔
              </Button>

              {(selectedTx.type === 'expense' || selectedTx.type === 'income') &&
                (isRefunded(selectedTx) ? (
                  <Button
                    variant="subtle"
                    size="md"
                    loading={actionBusy}
                    onClick={() => void handleCancelRefund(selectedTx)}
                  >
                    <RotateCcw size={15} strokeWidth={1.6} aria-hidden="true" />
                    撤销退款
                  </Button>
                ) : (
                  <Button
                    variant="subtle"
                    size="md"
                    onClick={() => setRefundMode((v) => !v)}
                  >
                    <RotateCcw size={15} strokeWidth={1.6} aria-hidden="true" />
                    退款
                  </Button>
                ))}

              <Button
                variant="danger"
                size="md"
                onClick={() => setDeleteTarget(selectedTx)}
              >
                <Trash2 size={15} strokeWidth={1.6} aria-hidden="true" />
                删除
              </Button>
            </div>
          </div>
        )}
      </FittedSheet>

      {/* Multi-Dimension Filter Sheet */}
      <FittedSheet
        open={filterOpen}
        onClose={() => setFilterOpen(false)}
        title="筛选账单"
        testId="stream-filter-sheet"
      >
        <div className="flex flex-col gap-4 pb-2">
          <div className="flex flex-col gap-1.5">
            <span className="text-[12px] font-medium text-[var(--muted)]">类型</span>
            <SegmentedControl
              ariaLabel="账单类型筛选"
              options={FILTER_TYPE_OPTIONS}
              value={draftQuery.type ?? 'all'}
              onValueChange={(next) =>
                setDraftQuery((prev) => ({
                  ...prev,
                  type: next,
                  categoryId: undefined,
                  tagId: undefined,
                }))
              }
              pageLevel
              size="sm"
            />
          </div>

          <div className="flex flex-col gap-1.5">
            <span className="text-[12px] font-medium text-[var(--muted)]">分类</span>
            <div className="flex flex-wrap gap-1.5">
              <button
                type="button"
                data-active={!draftQuery.categoryId ? 'true' : 'false'}
                onClick={() =>
                  setDraftQuery((prev) => ({ ...prev, categoryId: undefined, tagId: undefined }))
                }
                className="chip-pill"
              >
                全部分类
              </button>
              {draftCategories.map((cat) => (
                <button
                  key={cat.id}
                  type="button"
                  data-active={draftQuery.categoryId === cat.id ? 'true' : 'false'}
                  onClick={() =>
                    setDraftQuery((prev) => ({
                      ...prev,
                      categoryId: prev.categoryId === cat.id ? undefined : cat.id,
                      tagId: undefined,
                    }))
                  }
                  className="chip-pill"
                >
                  {cat.name}
                </button>
              ))}
            </div>
          </div>

          {draftSelectedCategory && draftSelectedCategory.tags.length > 0 && (
            <div className="flex flex-col gap-1.5">
              <span className="text-[12px] font-medium text-[var(--muted)]">标签</span>
              <div className="flex flex-wrap gap-1.5">
                <button
                  type="button"
                  data-active={!draftQuery.tagId ? 'true' : 'false'}
                  onClick={() => setDraftQuery((prev) => ({ ...prev, tagId: undefined }))}
                  className="chip-pill !min-h-[30px] !text-[12px]"
                >
                  全部标签
                </button>
                {draftSelectedCategory.tags.map((tag) => (
                  <button
                    key={tag.id}
                    type="button"
                    data-active={draftQuery.tagId === tag.id ? 'true' : 'false'}
                    onClick={() =>
                      setDraftQuery((prev) => ({
                        ...prev,
                        tagId: prev.tagId === tag.id ? undefined : tag.id,
                      }))
                    }
                    className="chip-pill !min-h-[30px] !text-[12px]"
                  >
                    {tag.name}
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="flex flex-col gap-1.5">
            <span className="text-[12px] font-medium text-[var(--muted)]">账户</span>
            <div className="flex flex-wrap gap-1.5">
              <button
                type="button"
                data-active={!draftQuery.paymentMethodId ? 'true' : 'false'}
                onClick={() => setDraftQuery((prev) => ({ ...prev, paymentMethodId: undefined }))}
                className="chip-pill"
              >
                全部账户
              </button>
              {paymentMethods.map((pm) => (
                <button
                  key={pm.id}
                  type="button"
                  data-active={draftQuery.paymentMethodId === pm.id ? 'true' : 'false'}
                  onClick={() =>
                    setDraftQuery((prev) => ({
                      ...prev,
                      paymentMethodId: prev.paymentMethodId === pm.id ? undefined : pm.id,
                    }))
                  }
                  className="chip-pill"
                >
                  {pm.name}
                </button>
              ))}
            </div>
          </div>

          <div className="flex items-center justify-end gap-2 pt-3 hairline-t">
            <Button variant="subtle" size="md" onClick={resetFilter}>
              重置
            </Button>
            <Button variant="solid" size="md" onClick={applyFilter}>
              应用筛选
            </Button>
          </div>
        </div>
      </FittedSheet>

      {/* Batch Update Sheet */}
      <FittedSheet
        open={batchEditOpen}
        onClose={() => setBatchEditOpen(false)}
        title={`批量修改 ${selectedIds.length} 笔账单`}
        locked={batchBusy}
      >
        <div className="flex flex-col gap-4 pb-2">
          <div className="flex flex-col gap-1">
            <label className="text-[12px] font-medium text-[var(--muted)]">修改分类（选填）</label>
            <select
              value={batchCategoryId}
              onChange={(e) => {
                const nextId = Number(e.target.value);
                setBatchCategoryId(nextId);
                const cat = batchEditableCategories.find((c) => c.id === nextId);
                setBatchTagId(cat?.tags?.[0]?.id ?? 0);
              }}
              className="mobile-select"
            >
              <option value={0}>不修改分类</option>
              {batchEditableCategories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>

          {batchSelectedCategory && batchSelectedCategory.tags.length > 0 && (
            <div className="flex flex-col gap-1">
              <label className="text-[12px] font-medium text-[var(--muted)]">修改标签</label>
              <select
                value={batchTagId}
                onChange={(e) => setBatchTagId(Number(e.target.value))}
                className="mobile-select"
              >
                {batchSelectedCategory.tags.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
            </div>
          )}

          <div className="flex flex-col gap-1">
            <label className="text-[12px] font-medium text-[var(--muted)]">修改账户（选填）</label>
            <select
              value={batchPaymentMethodId}
              onChange={(e) => setBatchPaymentMethodId(Number(e.target.value))}
              className="mobile-select"
            >
              <option value={0}>不修改账户</option>
              {paymentMethods.map((pm) => (
                <option key={pm.id} value={pm.id}>
                  {pm.name}
                </option>
              ))}
            </select>
          </div>

          <div className="flex items-center justify-end gap-2 pt-3 hairline-t">
            <Button variant="subtle" size="md" disabled={batchBusy} onClick={() => setBatchEditOpen(false)}>
              取消
            </Button>
            <Button variant="solid" size="md" loading={batchBusy} onClick={() => void handleBatchUpdate()}>
              确认修改
            </Button>
          </div>
        </div>
      </FittedSheet>

      {/* Single Delete Confirmation */}
      <ConfirmDialog
        open={deleteTarget !== null}
        title="删除账单"
        description={
          deleteTarget
            ? `永久删除「${deleteTarget.description || deleteTarget.category_name}」（${formatAmount(deleteTarget.amount, deleteTarget.type, deleteTarget.amount_cents).formattedText}）？此操作不可撤销。`
            : ''
        }
        confirmLabel="删除"
        danger
        busy={actionBusy}
        onConfirm={() => void handleDeleteConfirm()}
        onClose={() => setDeleteTarget(null)}
      />

      {/* Batch Delete Confirmation */}
      <ConfirmDialog
        open={batchConfirmDelete}
        title={`删除选中的 ${selectedIds.length} 笔账单`}
        description="这些账单将被永久删除并重新计算统计与余额，操作不可撤销。"
        confirmLabel="删除"
        danger
        busy={batchBusy}
        onConfirm={() => void handleBatchDelete()}
        onClose={() => setBatchConfirmDelete(false)}
      />
    </div>
  );
};
