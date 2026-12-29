import { useEffect, useMemo, useRef, useState } from 'react';
import type { FC } from 'react';
import {
  Check,
  CheckSquare,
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
import { Button, SegmentedControl } from '../ui';
import type { SegmentedOption } from '../ui';
import { api } from '../lib/api';
import type { Transaction, TransactionQuery } from '../lib/api';
import { formatAmount, formatMoney } from '../lib/format';
import { lifecycle } from '../native/lifecycle';
import {
  buildMetaParts,
  buildQuerySummary,
  formatEarlierDate,
  formatTime,
  getNetEffectiveAmount,
  getRefundAmount,
  groupTransactionsByDay,
  isFullyRefunded,
  isPartiallyRefunded,
  isRefunded,
  isUnfilteredQuery,
  toLocalDateKey,
} from './streamUtils';
import { useLedger } from '../state/LedgerContext';
import { useMobileClient } from '../state/MobileClientContext';
import { useAppShell } from '../components/AppShell';
import {
  CategoryAvatar,
  ConfirmDialog,
  EmptyState,
  ErrorState,
  FittedSheet,
  MobileHeader,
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

/** 7-day compact spark bars computed directly from recent transactions */
function buildRecent7DayBars(
  transactions: Transaction[],
  excludedCategoryIds: ReadonlySet<number>,
  kind: 'expense' | 'income'
): number[] {
  const now = new Date();
  const keys: string[] = [];
  for (let i = 6; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i);
    const pad = (n: number) => String(n).padStart(2, '0');
    keys.push(`${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`);
  }
  const totals = new Map<string, number>(keys.map((k) => [k, 0]));
  for (const tx of transactions) {
    if (tx.type !== kind) continue;
    if (excludedCategoryIds.has(tx.category_id)) continue;
    const key = toLocalDateKey(tx.transacted_at);
    if (!totals.has(key)) continue;
    const net = getNetEffectiveAmount(tx);
    if (net > 0) totals.set(key, (totals.get(key) ?? 0) + net);
  }
  return keys.map((k) => totals.get(k) ?? 0);
}

const MiniSparkBars: FC<{ values: number[]; color: string }> = ({ values, color }) => {
  const max = Math.max(...values, 1);
  return (
    <div className="mt-2 flex h-[22px] items-end gap-[4px]" aria-hidden="true">
      {values.map((v, i) => {
        const pct = v <= 0 ? 12 : Math.max(18, Math.round((v / max) * 100));
        return (
          <span
            key={i}
            className="flex-1 rounded-[3px]"
            style={{
              height: `${pct}%`,
              background: v <= 0 ? 'var(--ui-surface-panel)' : color,
              opacity: v <= 0 ? 1 : i === values.length - 1 ? 1 : 0.72,
            }}
          />
        );
      })}
    </div>
  );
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
    txHasMore,
    txLatestOlderAt,
    transactionsExpanding,
    loadMoreTransactions,
    statsSummary,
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
  } = useAppShell();

  const mobileClient = useMobileClient();

  // Search with 300ms debounce
  const [searchInput, setSearchInput] = useState(transactionQuery.q ?? '');
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    setSearchInput(transactionQuery.q ?? '');
  }, [transactionQuery.q]);

  const handleSearchChange = (value: string) => {
    setSearchInput(value);
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => {
      setTransactionQuery({ ...transactionQuery, q: value.trim() || undefined });
    }, 300);
  };

  const clearSearch = () => {
    if (debounceRef.current) clearTimeout(debounceRef.current);
    setSearchInput('');
    setTransactionQuery({ ...transactionQuery, q: undefined });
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
    setFilterOpen(false);
  };

  const resetFilter = () => {
    const next: TransactionQuery = { type: 'all', q: searchInput.trim() || undefined };
    setDraftQuery(next);
    setTransactionQuery(next);
    setFilterOpen(false);
  };

  const clearAllFilters = () => {
    if (debounceRef.current) clearTimeout(debounceRef.current);
    setSearchInput('');
    setTransactionQuery({ type: 'all' });
  };

  // Detail sheet state
  const [selectedTx, setSelectedTx] = useState<Transaction | null>(null);
  const [refundMode, setRefundMode] = useState(false);
  const [refundAmountStr, setRefundAmountStr] = useState('');
  const [actionBusy, setActionBusy] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<Transaction | null>(null);

  // Sync selectedTx with fresh list data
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

  const excludedCategoryIds = useMemo(
    () => new Set(categories.filter((c) => c.exclude_from_stats).map((c) => c.id)),
    [categories]
  );

  const dayGroups = useMemo(
    () => groupTransactionsByDay(transactions, excludedCategoryIds),
    [transactions, excludedCategoryIds]
  );

  const unfiltered = isUnfilteredQuery(transactionQuery);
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

  const expenseBars = useMemo(
    () => buildRecent7DayBars(transactions, excludedCategoryIds, 'expense'),
    [transactions, excludedCategoryIds]
  );
  const incomeBars = useMemo(
    () => buildRecent7DayBars(transactions, excludedCategoryIds, 'income'),
    [transactions, excludedCategoryIds]
  );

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
          if (st.connected && !mobileClient.syncing) {
            void mobileClient.syncNow(false).catch(() => {});
          } else {
            setActiveTab('settings');
          }
        }}
        aria-label={`同步状态：${label}`}
        className="soft-tag cursor-pointer !py-1 !px-2"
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
    <div className="mobile-dock-clearance--fab">
      <MobileHeader
        title="账目流水"
        scrolled={scrolled}
        actions={
          <>
            {renderSyncPill()}
            <Button
              variant={batchMode ? 'solid' : 'ghost'}
              size="sm"
              iconOnly
              aria-label={batchMode ? '退出批量选择' : '批量选择'}
              onClick={() => (batchMode ? exitBatchMode() : setBatchMode(true))}
            >
              <CheckSquare size={17} strokeWidth={1.65} aria-hidden="true" />
            </Button>
          </>
        }
      />

      {/* Monthly Dual-Metric Summary (clean canvas strip, baseline-aligned across 320–430px) */}
      {unfiltered && statsSummary && (
        <section
          aria-label="本月收支概览"
          className="px-4 pt-1 pb-3.5 hairline-b"
        >
          <div className="grid grid-cols-2">
            <button
              type="button"
              onClick={() => setActiveTab('stats')}
              className="flex min-w-0 flex-col pr-3.5 text-left hairline-r active:opacity-80"
            >
              <span className="whitespace-nowrap text-[12px] font-medium text-[var(--ui-text-muted)]">
                本月支出
              </span>
              <span className="mt-1 truncate font-[var(--ui-font-display)] text-[20px] min-[360px]:text-[22px] font-medium leading-7 tracking-tight text-[var(--ui-text-primary)] tabular-nums">
                {formatMoney(statsSummary.month_expense, { sign: 'none' })}
              </span>
              <MiniSparkBars values={expenseBars} color="var(--ui-text-primary)" />
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('stats')}
              className="flex min-w-0 flex-col pl-3.5 text-left active:opacity-80"
            >
              <span className="whitespace-nowrap text-[12px] font-medium text-[var(--ui-text-muted)]">
                本月收入
              </span>
              <span className="mt-1 truncate font-[var(--ui-font-display)] text-[20px] min-[360px]:text-[22px] font-medium leading-7 tracking-tight text-[var(--fin-income)] tabular-nums">
                {formatMoney(statsSummary.month_income, { sign: 'none' })}
              </span>
              <MiniSparkBars values={incomeBars} color="var(--fin-income)" />
            </button>
          </div>
          <div className="mt-2.5 flex items-center justify-between text-[11px] text-[var(--ui-text-muted)] tabular-nums">
            <span>本月结余 {formatMoney(statsSummary.month_balance)}</span>
            {statsSummary.month_income > 0 && (
              <span>储蓄率 {statsSummary.savings_rate.toFixed(1)}%</span>
            )}
          </div>
        </section>
      )}

      {/* Compact Search & Filter Row */}
      <div className="px-4 pt-3 pb-2 flex items-center gap-2">
        <div className="relative flex-1 min-w-0">
          <Search
            size={15}
            strokeWidth={1.7}
            className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[var(--ui-text-muted)]"
            aria-hidden="true"
          />
          <input
            type="search"
            aria-label="搜索账单"
            value={searchInput}
            onChange={(e) => handleSearchChange(e.target.value)}
            placeholder="搜索用途、分类、账户"
            className="mobile-input !min-h-[38px] !rounded-full !pl-9 !pr-8 !py-1.5 !bg-[var(--ui-surface-subtle)] !border-transparent"
          />
          {searchInput && (
            <button
              type="button"
              aria-label="清空搜索"
              onClick={clearSearch}
              className="touch-target absolute right-2 top-1/2 -translate-y-1/2 inline-flex h-6 w-6 items-center justify-center rounded-full text-[var(--ui-text-muted)]"
            >
              <X size={14} strokeWidth={1.75} aria-hidden="true" />
            </button>
          )}
        </div>

        <button
          type="button"
          aria-label="筛选账单"
          onClick={openFilterSheet}
          data-active={activeFilterCount > 0 ? 'true' : 'false'}
          className="chip-pill !min-h-[38px] shrink-0 !px-3"
        >
          <SlidersHorizontal size={14} strokeWidth={1.7} aria-hidden="true" />
          <span>筛选</span>
          {activeFilterCount > 0 && (
            <span className="tabular-nums text-[11px] opacity-85">{activeFilterCount}</span>
          )}
        </button>
      </div>

      {/* Active filter summary pills */}
      {!unfiltered && (
        <div className="px-4 pb-2 flex flex-wrap items-center gap-1.5">
          {activeSummaryChips.map((chip) => (
            <span key={chip} className="soft-tag">
              {chip}
            </span>
          ))}
          <button
            type="button"
            onClick={clearAllFilters}
            className="text-[12px] font-medium text-[var(--ui-text-muted)] underline underline-offset-2 px-1"
          >
            清除筛选
          </button>
        </div>
      )}

      {/* Main Transaction List */}
      {!transactionsLoaded && transactionsLoading ? (
        <div className="flex flex-col gap-3 px-4 pt-3">
          <Skeleton className="h-4 w-28" />
          <Skeleton className="h-14 w-full" />
          <Skeleton className="h-14 w-full" />
          <Skeleton className="h-14 w-full" />
        </div>
      ) : transactionsError && transactions.length === 0 ? (
        <ErrorState message={transactionsError} onRetry={() => void refreshTransactions()} />
      ) : dayGroups.length === 0 ? (
        <EmptyState
          title={unfiltered ? '还没有账单记录' : '没有匹配的账单'}
          action={
            unfiltered ? (
              <Button variant="solid" size="sm" onClick={() => openCreateRecord()}>
                记第一笔
              </Button>
            ) : (
              <Button variant="subtle" size="sm" onClick={clearAllFilters}>
                清除筛选
              </Button>
            )
          }
        />
      ) : (
        <div className="flex flex-col">
          {dayGroups.map((group) => (
            <section key={group.dateKey} aria-label={group.dayInfo.primary} className="pt-3">
              {/* Day Header */}
              <div className="flex items-baseline justify-between gap-2 px-4 pb-1.5">
                <div className="flex items-baseline gap-1.5 min-w-0">
                  <span className="text-[13px] font-medium text-[var(--ui-text-primary)]">
                    {group.dayInfo.primary}
                  </span>
                  {group.dayInfo.sub && (
                    <span className="text-[12px] text-[var(--ui-text-muted)]">
                      {group.dayInfo.sub}
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-2.5 shrink-0 text-[12px] text-[var(--ui-text-muted)] tabular-nums">
                  {group.incomeTotal > 0 && (
                    <span className="text-[var(--fin-income)]">
                      +{formatMoney(group.incomeTotal, { sign: 'none' })}
                    </span>
                  )}
                  {group.expenseTotal > 0 && (
                    <span>−{formatMoney(group.expenseTotal, { sign: 'none' })}</span>
                  )}
                </div>
              </div>

              {/* Day Rows with 0.5px inset dividers */}
              <div>
                {group.items.map((tx) => {
                  const formatted = formatAmount(tx.amount, tx.type, tx.amount_cents);
                  const refunded = isRefunded(tx);
                  const fullRef = isFullyRefunded(tx);
                  const partRef = isPartiallyRefunded(tx);
                  const netAmt = getNetEffectiveAmount(tx);
                  const refundAmt = getRefundAmount(tx);
                  const meta = buildMetaParts(tx).join(' · ');
                  const isSelected = selectedIds.includes(tx.id);
                  const amountColor =
                    fullRef
                      ? 'var(--ui-text-quaternary)'
                      : tx.type === 'income'
                        ? 'var(--fin-income)'
                        : tx.type === 'repayment'
                          ? 'var(--fin-repay)'
                          : tx.type === 'transfer'
                            ? 'var(--fin-transfer)'
                            : 'var(--fin-expense)';

                  return (
                    <button
                      key={tx.id}
                      type="button"
                      onClick={() => {
                        if (batchMode) {
                          toggleSelectTx(tx.id);
                        } else {
                          setRefundMode(false);
                          setRefundAmountStr('');
                          setSelectedTx(tx);
                        }
                      }}
                      className={`list-row list-row-divider ${isSelected ? 'list-row--selected' : ''}`}
                    >
                      {batchMode ? (
                        <span
                          aria-hidden="true"
                          className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full border transition-colors"
                          style={{
                            borderColor: isSelected
                              ? 'var(--ui-accent-solid)'
                              : 'var(--ui-border-strong)',
                            background: isSelected ? 'var(--ui-accent-solid)' : 'transparent',
                            color: 'var(--ui-accent-contrast)',
                          }}
                        >
                          {isSelected && <Check size={12} strokeWidth={2.5} />}
                        </span>
                      ) : (
                        <CategoryAvatar name={tx.category_name} type={tx.type} size={36} />
                      )}

                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <span className="truncate text-[15px] font-medium leading-5 text-[var(--ui-text-primary)]">
                            {tx.description || tx.tag_name || tx.category_name}
                          </span>
                          {fullRef && (
                            <span className="soft-tag shrink-0">已退款</span>
                          )}
                          {partRef && (
                            <span className="soft-tag shrink-0" data-tone="warning">
                              退 ¥{refundAmt.toFixed(2)}
                            </span>
                          )}
                        </div>
                        <div className="mt-0.5 truncate text-[12px] leading-4 text-[var(--ui-text-muted)]">
                          {meta}
                        </div>
                      </div>

                      <div className="shrink-0 text-right tabular-nums">
                        {partRef ? (
                          <div className="flex flex-col items-end">
                            <span
                              className="text-[15px] font-medium leading-5"
                              style={{ color: amountColor }}
                            >
                              {formatted.sign}¥
                              {netAmt.toLocaleString('zh-CN', {
                                minimumFractionDigits: 2,
                                maximumFractionDigits: 2,
                              })}
                            </span>
                            <span className="text-[11px] leading-4 text-[var(--ui-text-quaternary)] line-through">
                              {formatted.formattedText}
                            </span>
                          </div>
                        ) : (
                          <span
                            className={`text-[15px] font-medium leading-5 ${refunded ? 'line-through' : ''}`}
                            style={{ color: amountColor }}
                          >
                            {formatted.formattedText}
                          </span>
                        )}
                      </div>
                    </button>
                  );
                })}
              </div>
            </section>
          ))}

          {/* Load More Older Window */}
          {unfiltered && txHasMore && (
            <div className="flex justify-center pt-5 pb-2">
              <Button
                variant="subtle"
                size="sm"
                loading={transactionsExpanding}
                onClick={() => void loadMoreTransactions()}
              >
                {txLatestOlderAt
                  ? `加载更早账单（${formatEarlierDate(txLatestOlderAt)}）`
                  : '加载更早账单'}
              </Button>
            </div>
          )}
        </div>
      )}

      {/* Conditional Floating Batch Action Bar */}
      {batchMode && selectedIds.length > 0 && (
        <div className="mobile-floating-bar" role="region" aria-label="批量操作栏">
          <span className="pl-1 text-[13px] font-medium tabular-nums text-[var(--ui-text-primary)]">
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
            {/* Hero Amount Header */}
            <div className="flex items-center justify-between gap-3 rounded-[14px] bg-[var(--ui-surface-subtle)] px-4 py-3.5">
              <div className="flex items-center gap-3 min-w-0">
                <CategoryAvatar name={selectedTx.category_name} type={selectedTx.type} size={40} />
                <div className="min-w-0">
                  <div className="text-[13px] font-medium text-[var(--ui-text-secondary)]">
                    {TYPE_NAME[selectedTx.type]}
                  </div>
                  <div className="text-[12px] text-[var(--ui-text-muted)]">
                    {toLocalDateKey(selectedTx.transacted_at)} {formatTime(selectedTx.transacted_at)}
                  </div>
                </div>
              </div>
              <div className="text-right tabular-nums shrink-0">
                <div className="font-[var(--ui-font-display)] text-[22px] font-medium text-[var(--ui-text-primary)]">
                  {formatAmount(selectedTx.amount, selectedTx.type, selectedTx.amount_cents).formattedText}
                </div>
                {isRefunded(selectedTx) && (
                  <div className="text-[12px] text-[var(--ui-status-warning-fg)]">
                    已退 ¥{getRefundAmount(selectedTx).toFixed(2)}
                  </div>
                )}
              </div>
            </div>

            {/* Key-Value Details */}
            <div className="surface-group divide-y divide-[var(--ui-border-hairline)] text-[14px]">
              {(selectedTx.type === 'expense' || selectedTx.type === 'income') && (
                <div className="flex items-center justify-between px-4 py-2.5">
                  <span className="text-[var(--ui-text-muted)]">分类与标签</span>
                  <span className="font-medium text-[var(--ui-text-primary)]">
                    {selectedTx.category_name} · {selectedTx.tag_name}
                  </span>
                </div>
              )}
              <div className="flex items-center justify-between px-4 py-2.5">
                <span className="text-[var(--ui-text-muted)]">账户</span>
                <span className="font-medium text-[var(--ui-text-primary)]">
                  {selectedTx.source_payment_method_name
                    ? `${selectedTx.source_payment_method_name} → ${selectedTx.payment_method_name}`
                    : selectedTx.payment_method_name}
                </span>
              </div>
              {selectedTx.fee && selectedTx.fee > 0 ? (
                <div className="flex items-center justify-between px-4 py-2.5">
                  <span className="text-[var(--ui-text-muted)]">手续费</span>
                  <span className="font-medium tabular-nums text-[var(--ui-text-primary)]">
                    ¥{selectedTx.fee.toFixed(2)}
                  </span>
                </div>
              ) : null}
            </div>

            {/* Inline Partial / Full Refund Form */}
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

            {/* Quick Action Buttons */}
            <div className="grid grid-cols-2 gap-2">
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
            <span className="text-[12px] font-medium text-[var(--ui-text-muted)]">类型</span>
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
            <span className="text-[12px] font-medium text-[var(--ui-text-muted)]">分类</span>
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
              <span className="text-[12px] font-medium text-[var(--ui-text-muted)]">标签</span>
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
            <span className="text-[12px] font-medium text-[var(--ui-text-muted)]">账户</span>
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

          <div className="flex items-center justify-end gap-2 pt-2 hairline-t">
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
            <label className="text-[12px] font-medium text-[var(--ui-text-muted)]">修改分类（选填）</label>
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
              <label className="text-[12px] font-medium text-[var(--ui-text-muted)]">修改标签</label>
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
            <label className="text-[12px] font-medium text-[var(--ui-text-muted)]">修改账户（选填）</label>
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

          <div className="flex items-center justify-end gap-2 pt-2 hairline-t">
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
