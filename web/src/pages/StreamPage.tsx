import { useEffect, useMemo, useState } from 'react';
import type { FC } from 'react';
import { api } from '../lib/api';
import type { Transaction, TransactionQuery } from '../lib/api';
import { formatMoney } from '../lib/format';
import { useAppShell } from '../components/AppShell';
import {
  CheckSquareIcon,
  CloseIcon,
  EditIcon,
  FilterIcon,
  PlusIcon,
  ReceiptIcon,
  RefundIcon,
  SearchIcon,
  TrashIcon,
} from '../components/Icons';
import {
  AmountText,
  Badge,
  Button,
  CapsuleTabs,
  ConfirmDialog,
  EmptyState,
  ErrorState,
  FilterChip,
  IconButton,
  OverflowMenu,
  PageHeader,
  ProgressRail,
  SelectField,
  SheetDialog,
  Skeleton,
} from '../components/primitives';
import { useLedger } from '../state/LedgerContext';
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
} from './streamUtils';
import { parsePositiveAmount } from './recordRules';

const TYPE_OPTIONS: Array<{ value: NonNullable<TransactionQuery['type']>; label: string }> = [
  { value: 'all', label: '全部' },
  { value: 'expense', label: '支出' },
  { value: 'income', label: '收入' },
  { value: 'transfer', label: '转账' },
  { value: 'repayment', label: '还款' },
];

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

  const { openNewRecord, openEditRecord, streamSearchInputRef, isMobile, setMobileDockHidden } = useAppShell();

  // Debounced search input
  const [searchInput, setSearchInput] = useState(transactionQuery.q ?? '');
  useEffect(() => {
    setSearchInput(transactionQuery.q ?? '');
  }, [transactionQuery.q]);

  useEffect(() => {
    const trimmed = searchInput.trim();
    const current = (transactionQuery.q ?? '').trim();
    if (trimmed === current) return;
    const timer = setTimeout(() => {
      setTransactionQuery({ ...transactionQuery, q: trimmed || undefined });
    }, 300);
    return () => clearTimeout(timer);
  }, [searchInput, transactionQuery, setTransactionQuery]);

  // 5D Draft Filter Drawer
  const [filterOpen, setFilterOpen] = useState(false);
  const [draftFilter, setDraftFilter] = useState<TransactionQuery>(transactionQuery);

  const openFilterDrawer = () => {
    setDraftFilter({ ...transactionQuery });
    setFilterOpen(true);
  };

  // Single Delete Confirmation
  const [pendingDelete, setPendingDelete] = useState<Transaction | null>(null);
  const [deleting, setDeleting] = useState(false);

  // Partial / Full Refund Dialog
  const [refundTarget, setRefundTarget] = useState<Transaction | null>(null);
  const [refundInput, setRefundInput] = useState('');
  const [refundSubmitting, setRefundSubmitting] = useState(false);
  const [refundError, setRefundError] = useState('');

  // Batch Selection Mode (P1)
  const [batchMode, setBatchMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set());

  useEffect(() => {
    setMobileDockHidden(batchMode);
    return () => setMobileDockHidden(false);
  }, [batchMode, setMobileDockHidden]);
  const [batchDeleteOpen, setBatchDeleteOpen] = useState(false);
  const [batchEditOpen, setBatchEditOpen] = useState(false);
  const [batchCatId, setBatchCatId] = useState<number | ''>('');
  const [batchTagId, setBatchTagId] = useState<number | ''>('');
  const [batchPmId, setBatchPmId] = useState<number | ''>('');
  const [batchBusy, setBatchBusy] = useState(false);

  const excludedCategoryIds = useMemo(
    () => new Set(categories.filter((c) => c.exclude_from_stats).map((c) => c.id)),
    [categories]
  );

  const dayGroups = useMemo(
    () => groupTransactionsByDay(transactions, excludedCategoryIds),
    [transactions, excludedCategoryIds]
  );

  const querySummary = useMemo(
    () => buildQuerySummary(transactionQuery, categories, paymentMethods),
    [transactionQuery, categories, paymentMethods]
  );

  const unfiltered = isUnfilteredQuery(transactionQuery);
  const activeFilterCount =
    (transactionQuery.type && transactionQuery.type !== 'all' ? 1 : 0) +
    (transactionQuery.categoryId ? 1 : 0) +
    (transactionQuery.tagId ? 1 : 0) +
    (transactionQuery.paymentMethodId ? 1 : 0);

  const draftCategories = useMemo(() => {
    if (draftFilter.type === 'expense' || draftFilter.type === 'income') {
      return categories.filter((c) => c.type === draftFilter.type);
    }
    return categories.filter((c) => c.type !== 'system');
  }, [categories, draftFilter.type]);

  const draftSelectedCategory = useMemo(
    () => draftCategories.find((c) => c.id === draftFilter.categoryId) ?? null,
    [draftCategories, draftFilter.categoryId]
  );

  // Batch selection derived helpers
  const selectedTransactions = useMemo(
    () => transactions.filter((t) => selectedIds.has(t.id)),
    [transactions, selectedIds]
  );

  const batchCommonType = useMemo(() => {
    if (selectedTransactions.length === 0) return null;
    const first = selectedTransactions[0].type;
    return selectedTransactions.every((t) => t.type === first) ? first : 'mixed';
  }, [selectedTransactions]);

  const batchEditableCategories = useMemo(() => {
    if (batchCommonType === 'expense' || batchCommonType === 'income') {
      return categories.filter((c) => c.type === batchCommonType && c.tags.length > 0);
    }
    return [];
  }, [categories, batchCommonType]);

  const toggleSelect = (id: number) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const exitBatchMode = () => {
    setBatchMode(false);
    setSelectedIds(new Set());
  };

  const handleDelete = async () => {
    if (!pendingDelete) return;
    setDeleting(true);
    try {
      await api.deleteTransaction(pendingDelete.id);
      setPendingDelete(null);
      showToast('success', '已删除账单');
      await onTransactionMutated();
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : '删除失败');
    } finally {
      setDeleting(false);
    }
  };

  const openRefundDialog = (tx: Transaction) => {
    setRefundTarget(tx);
    const existingRefund = getRefundAmount(tx);
    setRefundInput(
      existingRefund > 0 ? existingRefund.toFixed(2) : Math.abs(tx.amount).toFixed(2)
    );
    setRefundError('');
  };

  const handleConfirmRefund = async () => {
    if (!refundTarget) return;
    const parsed = parsePositiveAmount(refundInput);
    const maxAmt = Math.abs(refundTarget.amount);
    if (!parsed) {
      setRefundError('请输入大于 0 的退款金额');
      return;
    }
    if (parsed > maxAmt + 0.0001) {
      setRefundError(`退款金额不能超过原金额 ¥${maxAmt.toFixed(2)}`);
      return;
    }
    setRefundSubmitting(true);
    try {
      await api.refundTransaction(refundTarget.id, parsed);
      setRefundTarget(null);
      showToast(
        'success',
        Math.abs(parsed - maxAmt) < 0.005
          ? '已标记全额退款'
          : `已记录部分退款 ¥${parsed.toFixed(2)}`
      );
      await onTransactionMutated();
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : '退款操作失败');
    } finally {
      setRefundSubmitting(false);
    }
  };

  const handleCancelRefund = async (tx: Transaction) => {
    try {
      await api.cancelRefundTransaction(tx.id);
      showToast('success', '已撤销退款');
      await onTransactionMutated();
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : '撤销退款失败');
    }
  };

  const handleBatchDelete = async () => {
    const ids = Array.from(selectedIds);
    if (ids.length === 0) return;
    setBatchBusy(true);
    try {
      const res = await api.batchDeleteTransactions(ids);
      setBatchDeleteOpen(false);
      exitBatchMode();
      showToast('success', `已删除 ${res.deleted} 笔账单`);
      await onTransactionMutated();
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : '批量删除失败');
    } finally {
      setBatchBusy(false);
    }
  };

  const handleBatchUpdate = async () => {
    const ids = Array.from(selectedIds);
    if (ids.length === 0) return;
    const payload: {
      ids: number[];
      category_id?: number;
      tag_id?: number;
      payment_method_id?: number;
    } = { ids };
    if (batchCatId !== '' && batchTagId !== '') {
      payload.category_id = Number(batchCatId);
      payload.tag_id = Number(batchTagId);
    }
    if (batchPmId !== '') {
      payload.payment_method_id = Number(batchPmId);
    }
    if (!payload.category_id && !payload.payment_method_id) {
      showToast('error', '请至少选择一项要修改的属性');
      return;
    }
    setBatchBusy(true);
    try {
      const res = await api.batchUpdateTransactions(payload);
      setBatchEditOpen(false);
      exitBatchMode();
      showToast('success', `已更新 ${res.updated} 笔账单`);
      await onTransactionMutated();
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : '批量更新失败');
    } finally {
      setBatchBusy(false);
    }
  };

  const monthExpense = statsSummary?.month_expense ?? 0;
  const monthIncome = statsSummary?.month_income ?? 0;
  const monthBalance = statsSummary?.month_balance ?? monthIncome - monthExpense;
  const monthTotal = monthExpense + monthIncome;
  const expenseRatio = monthTotal > 0 ? (monthExpense / monthTotal) * 100 : 0;

  return (
    <div className="flex flex-col gap-5">
      <PageHeader title="账目流水" />

      {/* Current Month Summary Strip (2+1 grid on narrow <360px so 6-digit amounts never clip) */}
      <section className="warm-card p-4 min-[840px]:p-5">
        <div className="grid grid-cols-2 gap-3 min-[360px]:grid-cols-3 min-[360px]:gap-2.5 min-[600px]:gap-5">
          <div className="min-w-0">
            <div className="text-[12px] text-[var(--ui-text-muted)]">本月支出</div>
            <div
              className="num mt-1 truncate text-[15px] font-semibold min-[420px]:text-[16px] min-[600px]:text-[19px] min-[840px]:text-[22px]"
              style={{ color: 'var(--fin-expense)' }}
            >
              ¥{formatMoney(monthExpense, { sign: 'none', withCurrency: false })}
            </div>
          </div>
          <div className="min-w-0">
            <div className="text-[12px] text-[var(--ui-text-muted)]">本月收入</div>
            <div
              className="num mt-1 truncate text-[15px] font-semibold min-[420px]:text-[16px] min-[600px]:text-[19px] min-[840px]:text-[22px]"
              style={{ color: 'var(--fin-income)' }}
            >
              ¥{formatMoney(monthIncome, { sign: 'none', withCurrency: false })}
            </div>
          </div>
          <div className="col-span-2 min-w-0 border-t border-[var(--ui-border-subtle)]/70 pt-2.5 min-[360px]:col-span-1 min-[360px]:border-t-0 min-[360px]:pt-0">
            <div className="text-[12px] text-[var(--ui-text-muted)]">本月结余</div>
            <div className="num mt-1 truncate text-[16px] font-semibold text-[var(--ui-text-primary)] min-[360px]:text-[15px] min-[420px]:text-[16px] min-[600px]:text-[19px] min-[840px]:text-[22px]">
              {formatMoney(monthBalance)}
            </div>
          </div>
        </div>
        {monthTotal > 0 ? (
          <div className="mt-3.5">
            <ProgressRail
              ratio={expenseRatio}
              color="var(--fin-expense)"
              secondaryColor="var(--fin-income)"
              height={5}
              ariaLabel="本月支出与收入占比"
            />
          </div>
        ) : null}
      </section>

      {/* Inline Workspace Toolbar: 28px high-density controls, 220–280px search, wraps cleanly on 840–1023px */}
      <div className="flex flex-col gap-2">
        <div className="flex min-h-[40px] flex-wrap items-center gap-2 min-[1024px]:flex-nowrap min-[1024px]:gap-4">
          <div className="relative min-w-0 flex-1 min-[840px]:flex-none min-[840px]:w-[220px] min-[1024px]:w-[240px] min-[1024px]:max-w-[280px]">
            <SearchIcon
              size={14}
              className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--ui-text-muted)]"
            />
            <input
              ref={streamSearchInputRef}
              type="search"
              aria-label="搜索账单"
              placeholder="搜索备注或分类"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              className={`warm-input warm-input-toolbar !bg-[var(--ui-surface-subtle)] !border-transparent focus:!bg-[var(--ui-surface-elevated)] focus:!border-[var(--ui-border-focus)] pl-8 ${
                searchInput ? 'pr-8' : 'pr-3 min-[840px]:pr-8'
              }`}
            />
            {searchInput ? (
              <button
                type="button"
                aria-label="清除搜索"
                onClick={() => {
                  setSearchInput('');
                  setTransactionQuery({ ...transactionQuery, q: undefined });
                }}
                className="touch-target absolute right-1 top-1/2 inline-flex h-5 w-5 -translate-y-1/2 items-center justify-center rounded-full text-[var(--ui-text-muted)] hover:bg-[var(--ui-surface-interactive-hover)] cursor-pointer"
              >
                <CloseIcon size={13} />
              </button>
            ) : (
              <kbd className="pointer-events-none absolute right-2 top-1/2 hidden -translate-y-1/2 rounded border border-[var(--ui-border-default)] bg-[var(--ui-surface-elevated)] px-1 py-0.5 font-mono text-[10px] leading-none text-[var(--ui-text-muted)] min-[840px]:inline-block">
                /
              </kbd>
            )}
          </div>

          <div className="hidden min-[840px]:flex min-[840px]:items-center">
            <CapsuleTabs<NonNullable<TransactionQuery['type']>>
              value={transactionQuery.type ?? 'all'}
              onChange={(next) => setTransactionQuery({ ...transactionQuery, type: next })}
              ariaLabel="账单类型筛选"
              options={TYPE_OPTIONS}
            />
          </div>

          <div className="flex shrink-0 items-center gap-2 min-[840px]:ml-auto">
            <button
              type="button"
              aria-label="筛选"
              onClick={openFilterDrawer}
              className={`relative inline-flex h-11 w-11 shrink-0 items-center justify-center gap-1.5 rounded-[var(--ui-radius-ctrl)] text-[13px] font-medium transition-colors duration-150 cursor-pointer min-[600px]:h-7 min-[600px]:w-auto min-[600px]:px-2.5 ${
                activeFilterCount > 0
                  ? 'bg-[var(--ui-accent-soft)] text-[var(--ui-accent-text)]'
                  : 'bg-[var(--ui-surface-subtle)] text-[var(--ui-text-secondary)] hover:bg-[var(--ui-surface-interactive-hover)] hover:text-[var(--ui-text-primary)]'
              }`}
            >
              <FilterIcon size={14} />
              <span className="hidden min-[600px]:inline">筛选</span>
              {activeFilterCount > 0 ? (
                <span
                  aria-hidden="true"
                  className="num inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-[var(--ui-accent-solid)] px-1 text-[10px] font-semibold leading-none text-[var(--ui-accent-contrast)] max-[599px]:absolute max-[599px]:right-1.5 max-[599px]:top-1.5"
                >
                  {activeFilterCount}
                </span>
              ) : null}
            </button>

            <IconButton
              label={batchMode ? '退出批量选择' : '批量管理'}
              active={batchMode}
              showTooltip
              size={28}
              className={`max-[599px]:!h-11 max-[599px]:!w-11 shrink-0 ${
                batchMode ? '' : '!bg-[var(--ui-surface-subtle)]'
              }`}
              onClick={() => (batchMode ? exitBatchMode() : setBatchMode(true))}
            >
              <CheckSquareIcon size={15} />
            </IconButton>
          </div>
        </div>

        {querySummary.length > 0 ? (
          <div className="flex flex-wrap items-center gap-1.5">
            {querySummary.map((label, idx) => (
              <FilterChip key={idx} label={label} active />
            ))}
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                setSearchInput('');
                setTransactionQuery({ type: 'all' });
              }}
            >
              清除筛选
            </Button>
          </div>
        ) : null}
      </div>

      {/* Batch Action Bar: single DOM instance — inline on desktop, floating frosted dock on mobile */}
      {batchMode ? (
        isMobile ? (
          <div
            style={{ bottom: 'calc(var(--safe-bottom) + 12px)' }}
            className="mobile-batch-dock warm-glass fixed left-3 right-3 z-[130] flex h-[52px] items-center justify-between gap-2 rounded-[var(--ui-radius-pill)] px-3 transition-all duration-150 min-[360px]:left-4 min-[360px]:right-4"
          >
            <div className="flex min-w-0 items-center gap-2 pl-1 text-[13px] font-medium text-[var(--ui-text-primary)]">
              <span className="num whitespace-nowrap">已选 {selectedIds.size}</span>
              <button
                type="button"
                onClick={() => {
                  if (selectedIds.size === transactions.length) {
                    setSelectedIds(new Set());
                  } else {
                    setSelectedIds(new Set(transactions.map((t) => t.id)));
                  }
                }}
                className="whitespace-nowrap text-[12px] text-[var(--ui-accent-text)] cursor-pointer"
              >
                {selectedIds.size === transactions.length && transactions.length > 0 ? '取消' : '全选'}
              </button>
            </div>
            <div className="flex shrink-0 items-center gap-1">
              <IconButton
                label="批量修改"
                disabled={selectedIds.size === 0}
                size={36}
                onClick={() => {
                  setBatchCatId('');
                  setBatchTagId('');
                  setBatchPmId('');
                  setBatchEditOpen(true);
                }}
              >
                <EditIcon size={16} />
              </IconButton>
              <IconButton
                label="批量删除"
                tone="danger"
                disabled={selectedIds.size === 0}
                size={36}
                onClick={() => setBatchDeleteOpen(true)}
              >
                <TrashIcon size={16} />
              </IconButton>
              <Button size="sm" variant="primary" className="!rounded-full !px-3.5" onClick={exitBatchMode}>
                完成
              </Button>
            </div>
          </div>
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-[var(--ui-radius-card)] bg-[var(--ui-accent-soft)] px-4 py-2.5">
            <div className="flex items-center gap-3 text-[13px] font-medium text-[var(--ui-accent-text)]">
              <span className="num">已选 {selectedIds.size} 笔</span>
              <button
                type="button"
                onClick={() => {
                  if (selectedIds.size === transactions.length) {
                    setSelectedIds(new Set());
                  } else {
                    setSelectedIds(new Set(transactions.map((t) => t.id)));
                  }
                }}
                className="hover:underline cursor-pointer"
              >
                {selectedIds.size === transactions.length && transactions.length > 0 ? '取消全选' : '全选'}
              </button>
            </div>
            <div className="flex items-center gap-1.5">
              <Button
                size="sm"
                variant="secondary"
                disabled={selectedIds.size === 0}
                onClick={() => {
                  setBatchCatId('');
                  setBatchTagId('');
                  setBatchPmId('');
                  setBatchEditOpen(true);
                }}
              >
                批量修改
              </Button>
              <Button
                size="sm"
                variant="danger"
                disabled={selectedIds.size === 0}
                onClick={() => setBatchDeleteOpen(true)}
              >
                批量删除
              </Button>
              <Button size="sm" variant="ghost" onClick={exitBatchMode}>
                完成
              </Button>
            </div>
          </div>
        )
      ) : null}

      {/* Main List States */}
      {transactionsError && !transactionsLoaded ? (
        <ErrorState message={transactionsError} onRetry={() => void refreshTransactions()} />
      ) : !transactionsLoaded && transactionsLoading ? (
        <div className="flex flex-col gap-3">
          <Skeleton className="h-28 w-full rounded-[var(--ui-radius-card)]" />
          <Skeleton className="h-28 w-full rounded-[var(--ui-radius-card)]" />
          <Skeleton className="h-28 w-full rounded-[var(--ui-radius-card)]" />
        </div>
      ) : dayGroups.length === 0 ? (
        <EmptyState
          icon={<ReceiptIcon size={22} />}
          title={unfiltered ? '近 30 天暂无账单' : '没有匹配的账单'}
          action={
            unfiltered ? (
              <div className="flex flex-wrap items-center justify-center gap-2">
                <Button variant="primary" onClick={() => openNewRecord()}>
                  <PlusIcon size={15} />
                  记一笔
                </Button>
                {txHasMore ? (
                  <Button
                    variant="secondary"
                    loading={transactionsExpanding}
                    onClick={() => void loadMoreTransactions()}
                  >
                    加载更早账单
                    {txLatestOlderAt ? `（至 ${formatEarlierDate(txLatestOlderAt)}）` : ''}
                  </Button>
                ) : null}
              </div>
            ) : (
              <Button
                variant="secondary"
                onClick={() => {
                  setSearchInput('');
                  setTransactionQuery({ type: 'all' });
                }}
              >
                清除条件
              </Button>
            )
          }
        />
      ) : (
        <div className="flex flex-col gap-6 pt-1">
          {dayGroups.map((group) => (
            <section key={group.dateKey} aria-label={group.dayInfo.primary}>
              {/* Day header directly on canvas (Linear-style editorial feed, no card soup) */}
              <div className="mb-1 flex items-baseline justify-between gap-2 border-b border-[var(--ui-border-subtle)]/80 px-2 pb-1.5">
                <div className="flex items-baseline gap-2">
                  <h2 className="text-[13px] font-semibold tracking-[-0.01em] text-[var(--ui-text-primary)]">
                    {group.dayInfo.primary}
                  </h2>
                  {group.dayInfo.sub ? (
                    <span className="text-[12px] text-[var(--ui-text-muted)]">{group.dayInfo.sub}</span>
                  ) : null}
                </div>
                <div className="num flex items-center gap-3 text-[12px] text-[var(--ui-text-muted)]">
                  {group.expenseTotal > 0 ? (
                    <span>支出 ¥{formatMoney(group.expenseTotal, { sign: 'none', withCurrency: false })}</span>
                  ) : null}
                  {group.incomeTotal > 0 ? (
                    <span>收入 ¥{formatMoney(group.incomeTotal, { sign: 'none', withCurrency: false })}</span>
                  ) : null}
                </div>
              </div>

              {/* Continuous canvas list rows with vanishing hover dividers */}
              <ul className="stream-list">
                  {group.items.map((tx) => {
                    const txTime = tx.transacted_at ? formatTime(tx.transacted_at) : '';
                    const metaWithoutTime = buildMetaParts({ ...tx, transacted_at: null });
                    const refunded = isRefunded(tx);
                    const fullRefund = isFullyRefunded(tx);
                    const partialRefund = isPartiallyRefunded(tx);
                    const refundAmt = getRefundAmount(tx);
                    const netAmt = getNetEffectiveAmount(tx);
                    const canRefund = tx.type === 'expense' || tx.type === 'income';
                    const isSelected = selectedIds.has(tx.id);

                    const menuItems = [
                      {
                        label: '编辑',
                        icon: <EditIcon size={14} />,
                        onSelect: () => openEditRecord(tx),
                      },
                      ...(canRefund
                        ? [
                            {
                              label: refunded ? '调整退款金额' : '退款',
                              icon: <RefundIcon size={14} />,
                              onSelect: () => openRefundDialog(tx),
                            },
                            ...(refunded
                              ? [
                                  {
                                    label: '撤销退款',
                                    icon: <RefundIcon size={14} />,
                                    onSelect: () => void handleCancelRefund(tx),
                                  },
                                ]
                              : []),
                          ]
                        : []),
                      {
                        label: '删除',
                        icon: <TrashIcon size={14} />,
                        danger: true,
                        onSelect: () => setPendingDelete(tx),
                      },
                    ];

                    return (
                      <li
                        key={tx.id}
                        className={`flex items-center gap-3 rounded-[var(--ui-radius-ctrl)] px-2 py-2.5 transition-colors duration-150 ${
                          isSelected
                            ? 'bg-[var(--ui-accent-soft)]/60'
                            : 'hover:bg-[var(--ui-surface-interactive-hover)]/65'
                        }`}
                      >
                        {batchMode ? (
                          <input
                            type="checkbox"
                            aria-label={`选择 ${tx.description}`}
                            checked={isSelected}
                            onChange={() => toggleSelect(tx.id)}
                            className="h-4 w-4 shrink-0 accent-[var(--ui-accent-solid)] cursor-pointer"
                          />
                        ) : null}

                        <button
                          type="button"
                          onClick={() => (batchMode ? toggleSelect(tx.id) : openEditRecord(tx))}
                          className="min-w-0 flex-1 rounded-[6px] text-left cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ui-border-focus)]"
                        >
                          <div className="flex items-center gap-2">
                            <span className="truncate text-[14px] font-medium text-[var(--ui-text-primary)]">
                              {tx.description}
                            </span>
                            {excludedCategoryIds.has(tx.category_id) ? (
                              <Badge tone="neutral">不计统计</Badge>
                            ) : null}
                          </div>
                          <div className="mt-0.5 flex min-w-0 items-center gap-1 text-[12px] text-[var(--ui-text-muted)]">
                            <span className="min-w-0 truncate">{metaWithoutTime.join(' · ')}</span>
                            {txTime ? (
                              <span className="num shrink-0 whitespace-nowrap">
                                {metaWithoutTime.length > 0 ? `· ${txTime}` : txTime}
                              </span>
                            ) : null}
                          </div>
                        </button>

                        <div className="flex shrink-0 flex-col items-end">
                          {partialRefund ? (
                            <>
                              <AmountText
                                amount={tx.type === 'expense' ? -netAmt : netAmt}
                                type={tx.type}
                                className="text-[15px]"
                              />
                              <div className="mt-0.5 flex items-center gap-1.5">
                                <span className="num hidden text-[11px] text-[var(--ui-text-muted)] line-through min-[600px]:inline">
                                  ¥{formatMoney(Math.abs(tx.amount), { sign: 'none', withCurrency: false })}
                                </span>
                                <Badge tone="warning">
                                  已退 ¥{formatMoney(refundAmt, { sign: 'none', withCurrency: false })}
                                </Badge>
                              </div>
                            </>
                          ) : (
                            <>
                              <AmountText
                                amount={tx.amount}
                                type={tx.type}
                                amountCents={tx.amount_cents}
                                strikethrough={fullRefund}
                                className="text-[15px]"
                              />
                              {fullRefund ? (
                                <Badge tone="neutral" className="mt-0.5">
                                  已退款
                                </Badge>
                              ) : null}
                            </>
                          )}
                        </div>

                        {!batchMode ? (
                          <OverflowMenu label={`更多操作：${tx.description}`} items={menuItems} size={32} />
                        ) : null}
                      </li>
                    );
                  })}
                </ul>
            </section>
          ))}

          {/* Expand 30-day window button */}
          {unfiltered && txHasMore ? (
            <div className="flex justify-center pt-1">
              <Button
                variant="secondary"
                loading={transactionsExpanding}
                onClick={() => void loadMoreTransactions()}
              >
                加载更早账单
                {txLatestOlderAt ? `（含 ${formatEarlierDate(txLatestOlderAt)}）` : ''}
              </Button>
            </div>
          ) : null}
        </div>
      )}

      {/* 5D Filter Drawer */}
      <SheetDialog
        open={filterOpen}
        onClose={() => setFilterOpen(false)}
        title="筛选流水"
        variant="drawer"
        footer={
          <div className="flex w-full items-center justify-between gap-2">
            <Button
              variant="ghost"
              disabled={
                (!draftFilter.type || draftFilter.type === 'all') &&
                !draftFilter.categoryId &&
                !draftFilter.tagId &&
                !draftFilter.paymentMethodId
              }
              onClick={() => {
                const cleared: TransactionQuery = { type: 'all', q: transactionQuery.q };
                setDraftFilter(cleared);
                if (activeFilterCount > 0) {
                  setTransactionQuery(cleared);
                  setFilterOpen(false);
                }
              }}
            >
              重置
            </Button>
            <div className="flex items-center gap-2">
              <Button variant="secondary" onClick={() => setFilterOpen(false)}>
                取消
              </Button>
              <Button
                variant="primary"
                onClick={() => {
                  setTransactionQuery({ ...draftFilter, q: transactionQuery.q });
                  setFilterOpen(false);
                }}
              >
                应用筛选
              </Button>
            </div>
          </div>
        }
      >
        <div className="flex flex-col gap-5">
          <div>
            <div className="mb-2 text-[12px] font-semibold text-[var(--ui-text-muted)]">账单类型</div>
            <div className="flex flex-wrap gap-1.5">
              {TYPE_OPTIONS.map((opt) => (
                <FilterChip
                  key={opt.value}
                  label={opt.label}
                  active={(draftFilter.type ?? 'all') === opt.value}
                  onClick={() =>
                    setDraftFilter((prev) => ({
                      ...prev,
                      type: opt.value,
                      categoryId: undefined,
                      tagId: undefined,
                    }))
                  }
                />
              ))}
            </div>
          </div>

          {draftFilter.type !== 'transfer' && draftFilter.type !== 'repayment' ? (
            <div>
              <div className="mb-2 text-[12px] font-semibold text-[var(--ui-text-muted)]">消费/收入分类</div>
              <div className="flex flex-wrap gap-1.5">
                <FilterChip
                  label="全部分类"
                  active={!draftFilter.categoryId}
                  onClick={() =>
                    setDraftFilter((prev) => ({ ...prev, categoryId: undefined, tagId: undefined }))
                  }
                />
                {draftCategories.map((cat) => (
                  <FilterChip
                    key={cat.id}
                    label={cat.name}
                    active={draftFilter.categoryId === cat.id}
                    onClick={() =>
                      setDraftFilter((prev) => ({ ...prev, categoryId: cat.id, tagId: undefined }))
                    }
                  />
                ))}
              </div>
            </div>
          ) : null}

          {draftSelectedCategory && draftSelectedCategory.tags.length > 0 ? (
            <div>
              <div className="mb-2 text-[12px] font-semibold text-[var(--ui-text-muted)]">
                {draftSelectedCategory.name} · 细分标签
              </div>
              <div className="flex flex-wrap gap-1.5">
                <FilterChip
                  label="全部标签"
                  active={!draftFilter.tagId}
                  onClick={() => setDraftFilter((prev) => ({ ...prev, tagId: undefined }))}
                />
                {draftSelectedCategory.tags.map((tag) => (
                  <FilterChip
                    key={tag.id}
                    label={tag.name}
                    active={draftFilter.tagId === tag.id}
                    onClick={() => setDraftFilter((prev) => ({ ...prev, tagId: tag.id }))}
                  />
                ))}
              </div>
            </div>
          ) : null}

          <div>
            <div className="mb-2 text-[12px] font-semibold text-[var(--ui-text-muted)]">支付渠道</div>
            <div className="flex flex-wrap gap-1.5">
              <FilterChip
                label="全部渠道"
                active={!draftFilter.paymentMethodId}
                onClick={() => setDraftFilter((prev) => ({ ...prev, paymentMethodId: undefined }))}
              />
              {paymentMethods.map((pm) => (
                <FilterChip
                  key={pm.id}
                  label={pm.name}
                  active={draftFilter.paymentMethodId === pm.id}
                  onClick={() => setDraftFilter((prev) => ({ ...prev, paymentMethodId: pm.id }))}
                />
              ))}
            </div>
          </div>
        </div>
      </SheetDialog>

      {/* Partial / Full Refund Dialog */}
      <SheetDialog
        open={Boolean(refundTarget)}
        onClose={() => setRefundTarget(null)}
        title="账单退款"
        subtitle={refundTarget ? `${refundTarget.description} · 原金额 ¥${Math.abs(refundTarget.amount).toFixed(2)}` : undefined}
        maxWidthClass="min-[840px]:max-w-[420px]"
        busy={refundSubmitting}
        footer={
          <div className="flex items-center gap-2">
            <Button variant="secondary" onClick={() => setRefundTarget(null)} disabled={refundSubmitting}>
              取消
            </Button>
            <Button variant="primary" loading={refundSubmitting} onClick={() => void handleConfirmRefund()}>
              确认退款
            </Button>
          </div>
        }
      >
        {refundTarget ? (
          <div className="flex flex-col gap-3.5">
            <div className="flex flex-col gap-1.5">
              <div className="flex items-center justify-between">
                <label htmlFor="refund-amount-input" className="text-[13px] font-medium text-[var(--ui-text-secondary)]">
                  退款金额（元）
                </label>
                <button
                  type="button"
                  onClick={() => {
                    setRefundInput(Math.abs(refundTarget.amount).toFixed(2));
                    setRefundError('');
                  }}
                  className="text-[12px] font-medium text-[var(--ui-accent-text)] hover:underline cursor-pointer"
                >
                  填入全额
                </button>
              </div>
              <input
                id="refund-amount-input"
                type="text"
                inputMode="decimal"
                value={refundInput}
                aria-invalid={Boolean(refundError)}
                aria-describedby={refundError ? 'refund-amount-err' : undefined}
                onChange={(e) => {
                  const v = e.target.value;
                  if (/^\d*\.?\d{0,2}$/.test(v)) {
                    setRefundInput(v);
                    setRefundError('');
                  }
                }}
                className="warm-input num"
              />
              {refundError ? (
                <p id="refund-amount-err" className="text-[12px] text-[var(--ui-status-danger-fg)]">
                  {refundError}
                </p>
              ) : null}
            </div>
            {(() => {
              const parsed = parsePositiveAmount(refundInput);
              const orig = Math.abs(refundTarget.amount);
              if (!parsed || parsed > orig) return null;
              const net = Math.max(0, orig - parsed);
              return (
                <div className="rounded-[var(--ui-radius-ctrl)] bg-[var(--ui-surface-subtle)] px-3.5 py-2.5 text-[13px] text-[var(--ui-text-secondary)]">
                  退款后计入净额：
                  <span className="num font-semibold text-[var(--ui-text-primary)]">
                    ¥{net.toFixed(2)}
                  </span>
                </div>
              );
            })()}
          </div>
        ) : null}
      </SheetDialog>

      {/* Batch Update Dialog */}
      <SheetDialog
        open={batchEditOpen}
        onClose={() => setBatchEditOpen(false)}
        title={`批量修改（${selectedIds.size} 笔）`}
        maxWidthClass="min-[840px]:max-w-[440px]"
        busy={batchBusy}
        footer={
          <div className="flex items-center gap-2">
            <Button variant="secondary" onClick={() => setBatchEditOpen(false)} disabled={batchBusy}>
              取消
            </Button>
            <Button variant="primary" loading={batchBusy} onClick={() => void handleBatchUpdate()}>
              应用修改
            </Button>
          </div>
        }
      >
        <div className="flex flex-col gap-4">
          {batchEditableCategories.length > 0 ? (
            <div className="grid grid-cols-2 gap-3">
              <div className="flex flex-col gap-1">
                <label htmlFor="batch-cat" className="text-[12px] font-medium text-[var(--ui-text-muted)]">
                  修改分类（可选）
                </label>
                <SelectField
                  id="batch-cat"
                  value={batchCatId === '' ? '' : String(batchCatId)}
                  onChange={(v) => {
                    const id = v ? Number(v) : '';
                    setBatchCatId(id);
                    const cat = batchEditableCategories.find((c) => c.id === id);
                    setBatchTagId(cat?.tags[0]?.id ?? '');
                  }}
                  options={[
                    { value: '', label: '不修改' },
                    ...batchEditableCategories.map((c) => ({
                      value: String(c.id),
                      label: c.name,
                    })),
                  ]}
                />
              </div>
              <div className="flex flex-col gap-1">
                <label htmlFor="batch-tag" className="text-[12px] font-medium text-[var(--ui-text-muted)]">
                  细分标签
                </label>
                <SelectField
                  id="batch-tag"
                  disabled={batchCatId === ''}
                  value={batchTagId === '' ? '' : String(batchTagId)}
                  onChange={(v) => setBatchTagId(v ? Number(v) : '')}
                  options={[
                    { value: '', label: batchCatId === '' ? '先选分类' : '选择标签' },
                    ...(batchEditableCategories.find((c) => c.id === batchCatId)?.tags ?? []).map((t) => ({
                      value: String(t.id),
                      label: t.name,
                    })),
                  ]}
                />
              </div>
            </div>
          ) : (
            <p className="text-[12px] text-[var(--ui-text-muted)]">
              当前所选包含多种类型或系统账单，仅支持批量修改支付渠道。
            </p>
          )}

          <div className="flex flex-col gap-1">
            <label htmlFor="batch-pm" className="text-[12px] font-medium text-[var(--ui-text-muted)]">
              修改支付渠道（可选）
            </label>
            <SelectField
              id="batch-pm"
              value={batchPmId === '' ? '' : String(batchPmId)}
              onChange={(v) => setBatchPmId(v ? Number(v) : '')}
              options={[
                { value: '', label: '不修改' },
                ...paymentMethods.map((pm) => ({
                  value: String(pm.id),
                  label: pm.name,
                })),
              ]}
            />
          </div>
        </div>
      </SheetDialog>

      {/* Single Delete Confirm */}
      <ConfirmDialog
        open={Boolean(pendingDelete)}
        title="删除账单"
        message={pendingDelete ? `确定删除「${pendingDelete.description}」？删除后无法恢复。` : ''}
        confirmLabel="删除"
        destructive
        busy={deleting}
        onCancel={() => setPendingDelete(null)}
        onConfirm={handleDelete}
      />

      {/* Batch Delete Confirm */}
      <ConfirmDialog
        open={batchDeleteOpen}
        title="批量删除账单"
        message={`确定永久删除已选中的 ${selectedIds.size} 笔账单？该操作不可撤销。`}
        confirmLabel="全部删除"
        destructive
        busy={batchBusy}
        onCancel={() => setBatchDeleteOpen(false)}
        onConfirm={handleBatchDelete}
      />
    </div>
  );
};
