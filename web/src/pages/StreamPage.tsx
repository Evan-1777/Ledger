import { useEffect, useMemo, useState } from 'react';
import type { FC } from 'react';
import { api } from '../lib/api';
import type { Transaction, TransactionQuery } from '../lib/api';
import { formatMoney } from '../lib/format';
import { useAppShell } from '../components/AppShell';
import {
  CheckSquareIcon,
  ChevronDownIcon,
  ChevronUpIcon,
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
  CircularProgressRing,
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

const TYPE_LABELS: Record<string, string> = {
  expense: '支出',
  income: '收入',
  transfer: '转账',
  repayment: '还款',
};

function typeDotColor(type: string): string {
  switch (type) {
    case 'income':
      return 'var(--fin-income)';
    case 'transfer':
      return 'var(--fin-transfer)';
    case 'repayment':
      return 'var(--fin-repay)';
    default:
      return 'var(--fin-expense)';
  }
}

function formatFullDateTime(iso?: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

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

  const { openNewRecord, openEditRecord, streamSearchInputRef, isMobile, setMobileDockHidden } =
    useAppShell();

  // Desktop wide-viewport inspector detection (>= 1200px shows full-height right detail pane)
  const [isWideDesktop, setIsWideDesktop] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 1200 : false
  );
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onResize = () => setIsWideDesktop(window.innerWidth >= 1200);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  const [selectedTxId, setSelectedTxId] = useState<number | null>(null);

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

  // Batch Selection Mode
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

  const flatOrderedIds = useMemo(
    () => dayGroups.flatMap((g) => g.items.map((t) => t.id)),
    [dayGroups]
  );

  const activeTx = useMemo(
    () => (selectedTxId !== null ? transactions.find((t) => t.id === selectedTxId) ?? null : null),
    [transactions, selectedTxId]
  );

  const activeTxIndex = useMemo(
    () => (activeTx ? flatOrderedIds.indexOf(activeTx.id) : -1),
    [activeTx, flatOrderedIds]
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
      const deletedId = pendingDelete.id;
      await api.deleteTransaction(deletedId);
      setPendingDelete(null);
      if (selectedTxId === deletedId) {
        const nextIdx =
          activeTxIndex >= 0 && activeTxIndex + 1 < flatOrderedIds.length
            ? activeTxIndex + 1
            : activeTxIndex > 0
              ? activeTxIndex - 1
              : -1;
        setSelectedTxId(nextIdx >= 0 ? flatOrderedIds[nextIdx] : null);
      }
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

  const showDesktopInspector = isWideDesktop && !isMobile && activeTx !== null && !batchMode;

  const renderTransactionRow = (tx: Transaction) => {
    const txTime = tx.transacted_at ? formatTime(tx.transacted_at) : '';
    const metaWithoutTime = buildMetaParts({ ...tx, transacted_at: null });
    const refunded = isRefunded(tx);
    const fullRefund = isFullyRefunded(tx);
    const partialRefund = isPartiallyRefunded(tx);
    const refundAmt = getRefundAmount(tx);
    const netAmt = getNetEffectiveAmount(tx);
    const canRefund = tx.type === 'expense' || tx.type === 'income';
    const isBatchSelected = selectedIds.has(tx.id);
    const isInspectorSelected = showDesktopInspector && activeTx?.id === tx.id;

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

    const handleRowPrimaryClick = () => {
      if (batchMode) {
        toggleSelect(tx.id);
        return;
      }
      if (isWideDesktop && !isMobile) {
        setSelectedTxId((prev) => (prev === tx.id ? null : tx.id));
        return;
      }
      openEditRecord(tx);
    };

    return (
      <li
        key={tx.id}
        data-selected={isBatchSelected || isInspectorSelected ? 'true' : undefined}
        className={`flex items-center gap-2.5 rounded-[var(--ui-radius-ctrl)] px-2.5 py-2 transition-colors duration-150 ${
          isBatchSelected || isInspectorSelected
            ? 'bg-[var(--ui-accent-soft)]'
            : 'hover:bg-[var(--ui-surface-interactive-hover)]'
        }`}
      >
        {batchMode ? (
          <input
            type="checkbox"
            aria-label={`选择 ${tx.description}`}
            checked={isBatchSelected}
            onChange={() => toggleSelect(tx.id)}
            className="h-4 w-4 shrink-0 accent-[var(--ui-accent-solid)] cursor-pointer"
          />
        ) : (
          <span
            aria-hidden="true"
            className="h-1.5 w-1.5 shrink-0 rounded-full"
            style={{ backgroundColor: typeDotColor(tx.type) }}
          />
        )}

        <button
          type="button"
          onClick={handleRowPrimaryClick}
          className="min-w-0 flex-1 rounded-[6px] text-left cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ui-border-focus)]"
        >
          <div className="flex items-center gap-2">
            <span className="truncate text-[13.5px] font-medium text-[var(--ui-text-primary)]">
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
                className="text-[14px]"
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
                className="text-[14px]"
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
          <div className="row-actions-reveal shrink-0">
            <OverflowMenu label={`更多操作：${tx.description}`} items={menuItems} size={28} />
          </div>
        ) : null}
      </li>
    );
  };

  return (
    <div className={isMobile ? 'flex flex-col gap-3.5' : 'flex min-h-0 flex-1'}>
      {/* Main List Column */}
      <div
        className={
          isMobile
            ? 'flex flex-col gap-3.5'
            : 'flex min-w-0 flex-1 flex-col'
        }
      >
        {/* Desktop 44px Co-linear Collection Toolbar (spans ONLY list column per .ui-design 02 §2) */}
        {!isMobile ? (
          <div className="workspace-toolbar justify-between">
            <div className="flex min-w-0 items-baseline gap-2">
              <h1 className="truncate text-[15px] font-medium leading-[20px] tracking-[-0.01em] text-[var(--ui-text-primary)]">
                账目流水
              </h1>
              {transactionsLoaded ? (
                <span className="num text-[12px] text-[var(--ui-text-muted)]">
                  {transactions.length}
                </span>
              ) : null}
            </div>

            <div className="flex min-w-0 items-center gap-2">
              <div className="relative w-[196px] min-[1100px]:w-[228px] max-w-[260px]">
                <SearchIcon
                  size={13}
                  className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--ui-text-muted)]"
                />
                <input
                  ref={streamSearchInputRef}
                  type="search"
                  aria-label="搜索账单"
                  placeholder="搜索账单"
                  value={searchInput}
                  onChange={(e) => setSearchInput(e.target.value)}
                  className="mono-input mono-input-toolbar !bg-[var(--ui-surface-subtle)] !border-transparent focus:!bg-[var(--ui-surface-elevated)] focus:!border-[var(--ui-border-focus)] pl-7 pr-7"
                />
                {searchInput ? (
                  <button
                    type="button"
                    aria-label="清除搜索"
                    onClick={() => {
                      setSearchInput('');
                      setTransactionQuery({ ...transactionQuery, q: undefined });
                    }}
                    className="touch-target absolute right-1.5 top-1/2 inline-flex h-5 w-5 -translate-y-1/2 items-center justify-center rounded-full text-[var(--ui-text-muted)] hover:bg-[var(--ui-surface-interactive-hover)] cursor-pointer"
                  >
                    <CloseIcon size={12} />
                  </button>
                ) : null}
              </div>

              <CapsuleTabs<NonNullable<TransactionQuery['type']>>
                value={transactionQuery.type ?? 'all'}
                onChange={(next) => setTransactionQuery({ ...transactionQuery, type: next })}
                ariaLabel="账单类型筛选"
                options={TYPE_OPTIONS}
              />

              <button
                type="button"
                aria-label="筛选"
                onClick={openFilterDrawer}
                className={`inline-flex h-7 shrink-0 items-center gap-1.5 rounded-[var(--ui-radius-ctrl)] px-2.5 text-[12.5px] font-medium transition-colors duration-150 cursor-pointer ${
                  activeFilterCount > 0
                    ? 'bg-[var(--ui-accent-soft)] text-[var(--ui-accent-text)]'
                    : 'text-[var(--ui-text-secondary)] hover:bg-[var(--ui-surface-interactive-hover)] hover:text-[var(--ui-text-primary)]'
                }`}
              >
                <FilterIcon size={13} />
                <span>筛选</span>
                {activeFilterCount > 0 ? (
                  <span
                    aria-hidden="true"
                    className="num inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-[var(--ui-accent-solid)] px-1 text-[10px] font-medium leading-none text-[var(--ui-accent-contrast)]"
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
                onClick={() => (batchMode ? exitBatchMode() : setBatchMode(true))}
              >
                <CheckSquareIcon size={14} />
              </IconButton>
            </div>
          </div>
        ) : (
          <PageHeader
            title="账目流水"
            mobileAction={
              <IconButton
                label={batchMode ? '退出批量选择' : '批量管理'}
                active={batchMode}
                size={36}
                onClick={() => (batchMode ? exitBatchMode() : setBatchMode(true))}
              >
                <CheckSquareIcon size={17} />
              </IconButton>
            }
          />
        )}

        <div
          className={
            isMobile
              ? 'flex flex-col gap-3.5'
              : 'mx-auto flex w-full max-w-[920px] flex-1 flex-col gap-4 px-5 pt-2 pb-10'
          }
        >
          {/* Compact Month Metric Strip */}
          <section className={isMobile ? 'mono-mobile-card p-3.5' : 'mono-subtle-card px-4 py-3'}>
            <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2.5">
              <div className="grid flex-1 grid-cols-2 gap-3 min-[360px]:grid-cols-3 min-[360px]:gap-4">
                <div className="min-w-0">
                  <div className="text-[11.5px] text-[var(--ui-text-muted)]">本月支出</div>
                  <div
                    className="num mt-0.5 truncate text-[15px] font-medium min-[600px]:text-[16px]"
                    style={{ color: 'var(--fin-expense)' }}
                  >
                    ¥{formatMoney(monthExpense, { sign: 'none', withCurrency: false })}
                  </div>
                </div>
                <div className="min-w-0">
                  <div className="text-[11.5px] text-[var(--ui-text-muted)]">本月收入</div>
                  <div
                    className="num mt-0.5 truncate text-[15px] font-medium min-[600px]:text-[16px]"
                    style={{ color: 'var(--fin-income)' }}
                  >
                    ¥{formatMoney(monthIncome, { sign: 'none', withCurrency: false })}
                  </div>
                </div>
                <div className="col-span-2 min-w-0 border-t border-[var(--ui-border-hairline)] pt-2 min-[360px]:col-span-1 min-[360px]:border-t-0 min-[360px]:pt-0">
                  <div className="text-[11.5px] text-[var(--ui-text-muted)]">本月结余</div>
                  <div className="num mt-0.5 truncate text-[15px] font-medium text-[var(--ui-text-primary)] min-[600px]:text-[16px]">
                    {formatMoney(monthBalance)}
                  </div>
                </div>
              </div>

              {monthTotal > 0 && !isMobile ? (
                <div
                  className="hidden shrink-0 items-center gap-2 min-[720px]:flex"
                  title={`本月支出占收支总额 ${Math.round(expenseRatio)}%`}
                >
                  <CircularProgressRing
                    ratio={expenseRatio}
                    size={22}
                    strokeWidth={2.4}
                    color="var(--fin-expense)"
                    ariaLabel="本月支出与收入占比"
                  />
                  <div className="flex flex-col leading-tight">
                    <span className="text-[10.5px] text-[var(--ui-text-muted)]">支出比</span>
                    <span className="num text-[12px] font-medium text-[var(--ui-text-secondary)]">
                      {Math.round(expenseRatio)}%
                    </span>
                  </div>
                </div>
              ) : null}
            </div>

            {monthTotal > 0 && isMobile ? (
              <div className="mt-3">
                <ProgressRail
                  ratio={expenseRatio}
                  color="var(--fin-expense)"
                  secondaryColor="var(--fin-income)"
                  height={3.5}
                  ariaLabel="本月支出与收入占比"
                />
              </div>
            ) : null}
          </section>

          {/* Mobile Search & Relaxed Type Segmented Control */}
          {isMobile ? (
            <div className="flex flex-col gap-2.5">
              <div className="flex items-center gap-2">
                <div className="relative min-w-0 flex-1">
                  <SearchIcon
                    size={14}
                    className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[var(--ui-text-muted)]"
                  />
                  <input
                    ref={streamSearchInputRef}
                    type="search"
                    aria-label="搜索账单"
                    placeholder="搜索备注或分类"
                    value={searchInput}
                    onChange={(e) => setSearchInput(e.target.value)}
                    className="mono-input !bg-[var(--ui-surface-subtle)] !border-transparent focus:!bg-[var(--ui-surface-elevated)] focus:!border-[var(--ui-border-focus)] pl-9 pr-8"
                  />
                  {searchInput ? (
                    <button
                      type="button"
                      aria-label="清除搜索"
                      onClick={() => {
                        setSearchInput('');
                        setTransactionQuery({ ...transactionQuery, q: undefined });
                      }}
                      className="touch-target absolute right-2 top-1/2 inline-flex h-6 w-6 -translate-y-1/2 items-center justify-center rounded-full text-[var(--ui-text-muted)] cursor-pointer"
                    >
                      <CloseIcon size={13} />
                    </button>
                  ) : null}
                </div>
                <button
                  type="button"
                  aria-label="筛选"
                  onClick={openFilterDrawer}
                  className={`relative inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-[var(--ui-radius-ctrl)] transition-colors cursor-pointer ${
                    activeFilterCount > 0
                      ? 'bg-[var(--ui-accent-soft)] text-[var(--ui-accent-text)]'
                      : 'bg-[var(--ui-surface-subtle)] text-[var(--ui-text-secondary)]'
                  }`}
                >
                  <FilterIcon size={16} />
                  {activeFilterCount > 0 ? (
                    <span
                      aria-hidden="true"
                      className="num absolute right-1.5 top-1.5 inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-[var(--ui-accent-solid)] px-1 text-[10px] font-medium leading-none text-[var(--ui-accent-contrast)]"
                    >
                      {activeFilterCount}
                    </span>
                  ) : null}
                </button>
              </div>

              <CapsuleTabs<NonNullable<TransactionQuery['type']>>
                value={transactionQuery.type ?? 'all'}
                onChange={(next) => setTransactionQuery({ ...transactionQuery, type: next })}
                ariaLabel="账单类型筛选"
                options={TYPE_OPTIONS}
                fullWidth
                pageLevel
              />
            </div>
          ) : null}

          {/* Active Query Chips */}
          {querySummary.length > 0 ? (
            <div className="flex flex-wrap items-center gap-1.5">
              {querySummary.map((label, idx) => (
                <FilterChip key={idx} label={label} active />
              ))}
              <Button
                variant="ghost"
                size="xs"
                onClick={() => {
                  setSearchInput('');
                  setTransactionQuery({ type: 'all' });
                }}
              >
                清除筛选
              </Button>
            </div>
          ) : null}

          {/* Batch Action Bar */}
          {batchMode ? (
            isMobile ? (
              <div
                style={{ bottom: 'calc(var(--safe-bottom) + 12px)' }}
                className="mobile-batch-dock mono-glass fixed left-3 right-3 z-[130] flex h-[54px] items-center justify-between gap-2 rounded-[var(--ui-radius-pill)] px-3 transition-[opacity,transform] duration-150 ease-out min-[360px]:left-4 min-[360px]:right-4"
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
                    className="whitespace-nowrap text-[12px] text-[var(--ui-text-secondary)] cursor-pointer"
                  >
                    {selectedIds.size === transactions.length && transactions.length > 0
                      ? '取消'
                      : '全选'}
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
                  <Button size="sm" variant="primary" className="!px-3.5" onClick={exitBatchMode}>
                    完成
                  </Button>
                </div>
              </div>
            ) : (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-[var(--ui-radius-ctrl)] bg-[var(--ui-accent-soft)] px-3.5 py-2">
                <div className="flex items-center gap-3 text-[12.5px] font-medium text-[var(--ui-text-primary)]">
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
                    className="text-[var(--ui-text-secondary)] hover:text-[var(--ui-text-primary)] cursor-pointer"
                  >
                    {selectedIds.size === transactions.length && transactions.length > 0
                      ? '取消全选'
                      : '全选'}
                  </button>
                </div>
                <div className="flex items-center gap-1.5">
                  <Button
                    size="xs"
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
                    size="xs"
                    variant="danger"
                    disabled={selectedIds.size === 0}
                    onClick={() => setBatchDeleteOpen(true)}
                  >
                    批量删除
                  </Button>
                  <Button size="xs" variant="ghost" onClick={exitBatchMode}>
                    完成
                  </Button>
                </div>
              </div>
            )
          ) : null}

          {/* Main Transaction List States */}
          {transactionsError && !transactionsLoaded ? (
            <ErrorState message={transactionsError} onRetry={() => void refreshTransactions()} />
          ) : !transactionsLoaded && transactionsLoading ? (
            <div className="flex flex-col gap-3">
              <Skeleton className="h-24 w-full rounded-[var(--ui-radius-card)]" />
              <Skeleton className="h-24 w-full rounded-[var(--ui-radius-card)]" />
              <Skeleton className="h-24 w-full rounded-[var(--ui-radius-card)]" />
            </div>
          ) : dayGroups.length === 0 ? (
            <EmptyState
              icon={<ReceiptIcon size={20} />}
              title={unfiltered ? '近 30 天暂无账单' : '没有匹配的账单'}
              action={
                unfiltered ? (
                  <div className="flex flex-wrap items-center justify-center gap-2">
                    <Button variant="primary" size="sm" onClick={() => openNewRecord()}>
                      <PlusIcon size={14} />
                      记一笔
                    </Button>
                    {txHasMore ? (
                      <Button
                        variant="secondary"
                        size="sm"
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
                    size="sm"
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
            <div className={isMobile ? 'flex flex-col gap-4' : 'flex flex-col gap-5'}>
              {dayGroups.map((group) => (
                <section key={group.dateKey} aria-label={group.dayInfo.primary}>
                  <div className="mb-1.5 flex items-baseline justify-between gap-2 px-1">
                    <div className="flex items-baseline gap-2">
                      <h2 className="text-[12.5px] font-medium text-[var(--ui-text-secondary)]">
                        {group.dayInfo.primary}
                      </h2>
                      {group.dayInfo.sub ? (
                        <span className="text-[11.5px] text-[var(--ui-text-muted)]">
                          {group.dayInfo.sub}
                        </span>
                      ) : null}
                    </div>
                    <div className="num flex items-center gap-3 text-[11.5px] text-[var(--ui-text-muted)]">
                      {group.expenseTotal > 0 ? (
                        <span>
                          支出 ¥
                          {formatMoney(group.expenseTotal, { sign: 'none', withCurrency: false })}
                        </span>
                      ) : null}
                      {group.incomeTotal > 0 ? (
                        <span>
                          收入 ¥
                          {formatMoney(group.incomeTotal, { sign: 'none', withCurrency: false })}
                        </span>
                      ) : null}
                    </div>
                  </div>

                  {isMobile ? (
                    <div className="mono-mobile-card overflow-hidden px-1 py-1">
                      <ul className="stream-list">{group.items.map(renderTransactionRow)}</ul>
                    </div>
                  ) : (
                    <ul className="stream-list">{group.items.map(renderTransactionRow)}</ul>
                  )}
                </section>
              ))}

              {unfiltered && txHasMore ? (
                <div className="flex justify-center pt-1">
                  <Button
                    variant="ghost"
                    size="sm"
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
        </div>
      </div>

      {/* Desktop Full-Height Right Detail Inspector (>= 1200px, 44px co-linear header, 0.5px seam) */}
      {showDesktopInspector && activeTx ? (
        <aside
          aria-label="账单详情"
          className="inspector-pane sticky top-0 flex h-[calc(100dvh-16px)] w-[340px] min-[1440px]:w-[368px] shrink-0 flex-col"
        >
          <div className="flex h-[44px] items-center justify-between gap-2 px-4">
            <span className="num text-[12px] text-[var(--ui-text-muted)]">
              {activeTxIndex >= 0 ? `${activeTxIndex + 1} / ${flatOrderedIds.length}` : '详情'}
            </span>
            <div className="flex items-center gap-0.5">
              <IconButton
                label="上一笔"
                size={26}
                disabled={activeTxIndex <= 0}
                onClick={() => {
                  if (activeTxIndex > 0) setSelectedTxId(flatOrderedIds[activeTxIndex - 1]);
                }}
              >
                <ChevronUpIcon size={14} />
              </IconButton>
              <IconButton
                label="下一笔"
                size={26}
                disabled={activeTxIndex < 0 || activeTxIndex >= flatOrderedIds.length - 1}
                onClick={() => {
                  if (activeTxIndex >= 0 && activeTxIndex < flatOrderedIds.length - 1) {
                    setSelectedTxId(flatOrderedIds[activeTxIndex + 1]);
                  }
                }}
              >
                <ChevronDownIcon size={14} />
              </IconButton>
              <IconButton
                label="关闭详情"
                size={26}
                onClick={() => setSelectedTxId(null)}
              >
                <CloseIcon size={14} />
              </IconButton>
            </div>
          </div>

          <div className="flex flex-1 flex-col gap-5 overflow-y-auto px-5 pt-3 pb-4">
            <div>
              <div className="flex items-center gap-2">
                <span
                  aria-hidden="true"
                  className="h-2 w-2 rounded-full"
                  style={{ backgroundColor: typeDotColor(activeTx.type) }}
                />
                <span className="text-[12px] text-[var(--ui-text-muted)]">
                  {TYPE_LABELS[activeTx.type] ?? activeTx.type}
                </span>
                {isFullyRefunded(activeTx) ? (
                  <Badge tone="neutral">已全额退款</Badge>
                ) : isPartiallyRefunded(activeTx) ? (
                  <Badge tone="warning">
                    已退 ¥{formatMoney(getRefundAmount(activeTx), { sign: 'none', withCurrency: false })}
                  </Badge>
                ) : null}
              </div>
              <div className="mt-2 text-[26px] font-medium leading-tight tracking-[-0.02em]">
                <AmountText
                  amount={
                    isPartiallyRefunded(activeTx)
                      ? activeTx.type === 'expense'
                        ? -getNetEffectiveAmount(activeTx)
                        : getNetEffectiveAmount(activeTx)
                      : activeTx.amount
                  }
                  type={activeTx.type}
                  amountCents={isPartiallyRefunded(activeTx) ? undefined : activeTx.amount_cents}
                  strikethrough={isFullyRefunded(activeTx)}
                />
              </div>
              <h2 className="mt-2 text-[15px] font-medium leading-snug text-[var(--ui-text-primary)]">
                {activeTx.description}
              </h2>
            </div>

            <dl className="flex flex-col gap-2.5 border-t border-[var(--ui-border-hairline)] pt-4 text-[13px]">
              {activeTx.category_name ? (
                <div className="flex items-center justify-between gap-3">
                  <dt className="text-[var(--ui-text-muted)]">分类</dt>
                  <dd className="truncate font-medium text-[var(--ui-text-primary)]">
                    {activeTx.category_name}
                    {activeTx.tag_name ? ` / ${activeTx.tag_name}` : ''}
                  </dd>
                </div>
              ) : null}
              {activeTx.source_payment_method_name ? (
                <div className="flex items-center justify-between gap-3">
                  <dt className="text-[var(--ui-text-muted)]">转出账户</dt>
                  <dd className="truncate text-[var(--ui-text-primary)]">
                    {activeTx.source_payment_method_name}
                  </dd>
                </div>
              ) : null}
              <div className="flex items-center justify-between gap-3">
                <dt className="text-[var(--ui-text-muted)]">
                  {activeTx.type === 'transfer' ? '转入账户' : '账户'}
                </dt>
                <dd className="truncate text-[var(--ui-text-primary)]">
                  {activeTx.payment_method_name || '—'}
                </dd>
              </div>
              <div className="flex items-center justify-between gap-3">
                <dt className="text-[var(--ui-text-muted)]">时间</dt>
                <dd className="num text-[var(--ui-text-secondary)]">
                  {formatFullDateTime(activeTx.transacted_at)}
                </dd>
              </div>
              {excludedCategoryIds.has(activeTx.category_id) ? (
                <div className="flex items-center justify-between gap-3">
                  <dt className="text-[var(--ui-text-muted)]">统计口径</dt>
                  <dd className="text-[var(--ui-text-secondary)]">不计入收支统计</dd>
                </div>
              ) : null}
            </dl>
          </div>

          <div className="flex shrink-0 flex-wrap items-center gap-2 border-t border-[var(--ui-border-hairline)] px-5 py-3">
            <Button size="sm" variant="secondary" onClick={() => openEditRecord(activeTx)}>
              <EditIcon size={13} />
              编辑
            </Button>
            {activeTx.type === 'expense' || activeTx.type === 'income' ? (
              <>
                <Button size="sm" variant="ghost" onClick={() => openRefundDialog(activeTx)}>
                  <RefundIcon size={13} />
                  {isRefunded(activeTx) ? '调整退款' : '退款'}
                </Button>
                {isRefunded(activeTx) ? (
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => void handleCancelRefund(activeTx)}
                  >
                    撤销退款
                  </Button>
                ) : null}
              </>
            ) : null}
            <Button
              size="sm"
              variant="danger"
              className="ml-auto"
              onClick={() => setPendingDelete(activeTx)}
            >
              <TrashIcon size={13} />
              删除
            </Button>
          </div>
        </aside>
      ) : null}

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
              size="sm"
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
              <Button variant="ghost" size="sm" onClick={() => setFilterOpen(false)}>
                取消
              </Button>
              <Button
                variant="primary"
                size="sm"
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
            <div className="mb-2 text-[12px] font-medium text-[var(--ui-text-muted)]">账单类型</div>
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
              <div className="mb-2 text-[12px] font-medium text-[var(--ui-text-muted)]">分类</div>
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
              <div className="mb-2 text-[12px] font-medium text-[var(--ui-text-muted)]">
                {draftSelectedCategory.name} · 标签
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
            <div className="mb-2 text-[12px] font-medium text-[var(--ui-text-muted)]">支付渠道</div>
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
        subtitle={
          refundTarget
            ? `${refundTarget.description} · 原金额 ¥${Math.abs(refundTarget.amount).toFixed(2)}`
            : undefined
        }
        maxWidthClass="min-[840px]:max-w-[400px]"
        busy={refundSubmitting}
        footer={
          <div className="flex items-center gap-2">
            <Button variant="ghost" size="sm" onClick={() => setRefundTarget(null)} disabled={refundSubmitting}>
              取消
            </Button>
            <Button
              variant="primary"
              size="sm"
              loading={refundSubmitting}
              onClick={() => void handleConfirmRefund()}
            >
              确认退款
            </Button>
          </div>
        }
      >
        {refundTarget ? (
          <div className="flex flex-col gap-3.5">
            <div className="flex flex-col gap-1.5">
              <div className="flex items-center justify-between">
                <label
                  htmlFor="refund-amount-input"
                  className="text-[12.5px] font-medium text-[var(--ui-text-secondary)]"
                >
                  退款金额（元）
                </label>
                <button
                  type="button"
                  onClick={() => {
                    setRefundInput(Math.abs(refundTarget.amount).toFixed(2));
                    setRefundError('');
                  }}
                  className="text-[12px] font-medium text-[var(--ui-text-secondary)] hover:text-[var(--ui-text-primary)] cursor-pointer"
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
                className="mono-input num"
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
                <div className="rounded-[var(--ui-radius-ctrl)] bg-[var(--ui-surface-subtle)] px-3.5 py-2.5 text-[12.5px] text-[var(--ui-text-secondary)]">
                  退款后净额：
                  <span className="num font-medium text-[var(--ui-text-primary)]">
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
        maxWidthClass="min-[840px]:max-w-[420px]"
        busy={batchBusy}
        footer={
          <div className="flex items-center gap-2">
            <Button variant="ghost" size="sm" onClick={() => setBatchEditOpen(false)} disabled={batchBusy}>
              取消
            </Button>
            <Button
              variant="primary"
              size="sm"
              loading={batchBusy}
              onClick={() => void handleBatchUpdate()}
            >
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
                    ...(batchEditableCategories.find((c) => c.id === batchCatId)?.tags ?? []).map(
                      (t) => ({
                        value: String(t.id),
                        label: t.name,
                      })
                    ),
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
