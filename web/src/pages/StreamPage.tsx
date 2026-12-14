import { useEffect, useMemo, useRef, useState } from 'react';
import type { FC } from 'react';
import { api } from '../lib/api';
import type { Transaction, TransactionQuery } from '../lib/api';
import { formatAmount, formatMoney } from '../lib/format';
import {
  buildQuerySummary,
  formatEarlierDate,
  formatTime,
  groupTransactionsByDay,
  isRefunded,
  isUnfilteredQuery,
} from './streamUtils';
import { useLedger } from '../state/LedgerContext';
import { useAppShell } from '../components/AppShell';
import {
  AmountText,
  Badge,
  Button,
  ConfirmDialog,
  EmptyState,
  ErrorState,
  FilterChip,
  GroupedCard,
  HeroBand,
  HeroMetric,
  PageHeader,
  PAGE_WIDTH,
  PillTabs,
  IconButton,
  OverflowMenu,
  ProgressRail,
  SegmentedControl,
  SheetDialog,
  Skeleton,
  SkeletonList,
} from '../components/primitives';
import {
  CloseIcon,
  FilterIcon,
  RefundIcon,
  SearchIcon,
  StreamIcon,
  UndoIcon,
} from '../components/Icons';

const FILTER_TYPES = [
  { key: 'all', label: '全部' },
  { key: 'expense', label: '支出' },
  { key: 'income', label: '收入' },
  { key: 'transfer', label: '转账' },
  { key: 'repayment', label: '还款' },
];

interface FilterDraft {
  type: NonNullable<TransactionQuery['type']>;
  categoryId?: number;
  tagId?: number;
  paymentMethodId?: number;
}

export const StreamPage: FC = () => {
  const ledger = useLedger();
  const shell = useAppShell();
  const {
    categories,
    paymentMethods,
    transactions,
    transactionQuery,
    transactionsLoading,
    transactionsError,
    transactionsExpanding,
    txHasMore,
    txLatestOlderAt,
    loadMoreTransactions,
    statsSummary,
    statsLoading,
    statsLoaded,
    setTransactionQuery,
    refreshTransactions,
    onTransactionMutated,
    showToast,
  } = ledger;

  const [searchInput, setSearchInput] = useState(transactionQuery.q ?? '');
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const queryRef = useRef(transactionQuery);
  queryRef.current = transactionQuery;

  const [filterOpen, setFilterOpen] = useState(false);
  const [draft, setDraft] = useState<FilterDraft>({ type: 'all' });
  const [openMenuId, setOpenMenuId] = useState<number | null>(null);
  const [pendingRefundIds, setPendingRefundIds] = useState<ReadonlySet<number>>(() => new Set());
  const [pendingDelete, setPendingDelete] = useState<Transaction | null>(null);
  const [deleting, setDeleting] = useState(false);

  // Sync local search input when query.q changes externally (e.g. clear filters or cross-page navigation)
  useEffect(() => {
    const externalQ = transactionQuery.q ?? '';
    setSearchInput((prev) => (prev === externalQ ? prev : externalQ));
  }, [transactionQuery.q]);

  useEffect(() => {
    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
    };
  }, []);

  const handleSearchChange = (value: string) => {
    setSearchInput(value);
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => {
      debounceRef.current = null;
      const trimmed = value.trim();
      const current = queryRef.current;
      if ((current.q ?? '') === trimmed) return;
      setTransactionQuery({
        ...current,
        q: trimmed || undefined,
      });
    }, 300);
  };

  const handleClearSearch = () => {
    if (debounceRef.current) {
      clearTimeout(debounceRef.current);
      debounceRef.current = null;
    }
    setSearchInput('');
    if (queryRef.current.q) {
      const { q: _removed, ...rest } = queryRef.current;
      setTransactionQuery(rest);
    }
    shell.streamSearchInputRef.current?.focus();
  };

  const openFilterSheet = () => {
    setDraft({
      type: transactionQuery.type ?? 'all',
      categoryId: transactionQuery.categoryId,
      tagId: transactionQuery.tagId,
      paymentMethodId: transactionQuery.paymentMethodId,
    });
    setFilterOpen(true);
  };

  const applyFilterDraft = () => {
    const next: TransactionQuery = {
      type: draft.type === 'all' ? undefined : draft.type,
      categoryId: draft.categoryId,
      tagId: draft.categoryId ? draft.tagId : undefined,
      paymentMethodId: draft.paymentMethodId,
      q: transactionQuery.q,
    };
    setTransactionQuery(next);
    setFilterOpen(false);
  };

  const unfiltered = isUnfilteredQuery(transactionQuery);
  const hasActiveFilterDimensions = Boolean(
    (transactionQuery.type && transactionQuery.type !== 'all') ||
      transactionQuery.categoryId ||
      transactionQuery.tagId ||
      transactionQuery.paymentMethodId
  );
  const hasDraftChanges =
    draft.type !== 'all' || Boolean(draft.categoryId || draft.tagId || draft.paymentMethodId);
  const canResetFilter = hasDraftChanges || hasActiveFilterDimensions;

  const resetFilterDraft = () => {
    setDraft({ type: 'all' });
    if (hasActiveFilterDimensions) {
      setTransactionQuery(transactionQuery.q ? { q: transactionQuery.q } : {});
      setFilterOpen(false);
    }
  };

  const clearAllFilters = () => {
    if (debounceRef.current) {
      clearTimeout(debounceRef.current);
      debounceRef.current = null;
    }
    setSearchInput('');
    setTransactionQuery({});
  };

  const excludedCategoryIds = useMemo(
    () => new Set(categories.filter((c) => c.exclude_from_stats).map((c) => c.id)),
    [categories]
  );

  const dayGroups = useMemo(
    () => groupTransactionsByDay(transactions, excludedCategoryIds),
    [transactions, excludedCategoryIds]
  );

  const summaryParts = useMemo(
    () => buildQuerySummary(transactionQuery, categories, paymentMethods),
    [transactionQuery, categories, paymentMethods]
  );

  // Categories available in the filter sheet according to draft.type
  const draftCategories = useMemo(() => {
    if (draft.type === 'transfer' || draft.type === 'repayment') return [];
    if (draft.type === 'expense') return categories.filter((c) => c.type === 'expense');
    if (draft.type === 'income') return categories.filter((c) => c.type === 'income');
    return categories.filter((c) => c.type !== 'system');
  }, [categories, draft.type]);

  const draftSelectedCategory = useMemo(
    () => draftCategories.find((c) => c.id === draft.categoryId) ?? null,
    [draftCategories, draft.categoryId]
  );

  const handleToggleRefund = async (tx: Transaction) => {
    if (pendingRefundIds.has(tx.id)) return;
    setPendingRefundIds((prev) => {
      const next = new Set(prev);
      next.add(tx.id);
      return next;
    });
    try {
      if (isRefunded(tx)) {
        await api.cancelRefundTransaction(tx.id);
        showToast('success', '已撤销退款');
      } else {
        await api.refundTransaction(tx.id);
        showToast('success', '已标记退款');
      }
      await onTransactionMutated();
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : '操作失败');
    } finally {
      setPendingRefundIds((prev) => {
        const next = new Set(prev);
        next.delete(tx.id);
        return next;
      });
    }
  };

  const confirmDelete = async () => {
    if (!pendingDelete) return;
    setDeleting(true);
    try {
      await api.deleteTransaction(pendingDelete.id);
      showToast('success', '账单已删除');
      setPendingDelete(null);
      await onTransactionMutated();
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : '删除失败');
    } finally {
      setDeleting(false);
    }
  };

  const earlierDate = txLatestOlderAt ? formatEarlierDate(txLatestOlderAt) : '';
  const monthExpense = statsSummary?.month_expense ?? 0;
  const monthIncome = statsSummary?.month_income ?? 0;
  const monthBalance = statsSummary?.month_balance ?? monthIncome - monthExpense;
  const monthFlowTotal = monthExpense + monthIncome;
  const expenseRatio = monthFlowTotal > 0 ? (monthExpense / monthFlowTotal) * 100 : 0;

  const filterCount = Number(Boolean(transactionQuery.type && transactionQuery.type !== 'all'))
    + [transactionQuery.categoryId, transactionQuery.tagId, transactionQuery.paymentMethodId].filter(Boolean).length;

  return (
    <>
      <PageHeader title="流水" actions={
        <div className="flex w-full min-w-0 items-center gap-2 sm:w-[min(70%,420px)]">
          <div className="relative min-w-0 flex-1">
            <SearchIcon size={16} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-[var(--fg-tertiary)]" />
            <input
              ref={shell.streamSearchInputRef}
              type="search"
              value={searchInput}
              onChange={(e) => handleSearchChange(e.target.value)}
              placeholder="搜索用途、分类或备注"
              aria-label="搜索流水"
              className="h-[44px] w-full rounded-[var(--r-pill)] bg-[var(--bg-surface)] shadow-[var(--shadow-card)] pl-10 pr-9 text-[14px] text-[var(--fg-primary)] placeholder:text-[var(--fg-tertiary)] lg:h-[40px] [&::-webkit-search-cancel-button]:appearance-none"
            />
            {searchInput ? (
              <button type="button" aria-label="清除搜索" onClick={handleClearSearch} className="absolute right-1.5 top-1/2 grid size-8 -translate-y-1/2 place-items-center rounded-full text-[var(--label-secondary)] hover:bg-[var(--bg-fill)]">
                <CloseIcon size={14} />
              </button>
            ) : <kbd aria-hidden="true" className="absolute right-3 top-1/2 hidden -translate-y-1/2 rounded bg-[var(--bg-grouped)] px-1.5 text-[12px] text-[var(--label-secondary)] sm:inline">/</kbd>}
          </div>
          <button type="button" aria-label="筛选流水" aria-pressed={hasActiveFilterDimensions} onClick={openFilterSheet} className={`relative grid size-[44px] shrink-0 place-items-center rounded-[var(--r-pill)] transition-colors cursor-pointer lg:size-[40px] ${hasActiveFilterDimensions ? 'bg-[var(--accent-soft)] text-[var(--accent-text)]' : 'bg-[var(--bg-surface)] shadow-[var(--shadow-card)] text-[var(--fg-secondary)] hover:text-[var(--fg-primary)]'}`}>
            <FilterIcon size={17} />
            {filterCount > 0 && <span aria-hidden="true" className="absolute -right-1 -top-1 min-w-4 rounded-full bg-[var(--action-primary)] px-1 text-[10px] leading-4 text-[var(--action-primary-fg)]">{filterCount}</span>}
          </button>
        </div>
      } />
      <div className={`${PAGE_WIDTH} space-y-5`}>


      {/* Active filter summary strip */}
      {!unfiltered && (
        <div
          role="region"
          aria-label="当前筛选条件"
          className="flex items-center justify-between gap-2 px-3.5 py-2.5 rounded-2xl bg-[var(--accent-soft)]"
        >
          <div className="min-w-0 text-[13px] font-medium text-[var(--accent-text)] truncate">
            {summaryParts.join(' · ')}
          </div>
          <button
            type="button"
            onClick={clearAllFilters}
            className="text-[13px] font-semibold text-[var(--accent-text)] hover:opacity-80 flex-shrink-0 cursor-pointer"
          >
            清除
          </button>
        </div>
      )}

      {statsLoading && !statsLoaded && !statsSummary ? (
        <HeroBand primary={<div className="space-y-3"><Skeleton className="h-3.5 w-20" /><Skeleton className="h-8 w-36" /></div>} footer={<Skeleton className="h-1.5 w-full rounded-full" />} />
      ) : (
        <HeroBand
          primary={<>
            <div className="text-[13px] font-medium text-[var(--label-secondary)]">本月结余</div>
            <div className={`mt-1 break-words text-[36px] font-bold leading-tight tracking-tight tabular-nums sm:text-[40px] ${monthBalance < 0 ? 'text-[var(--tone-expense)]' : ''}`}>
              {formatMoney(monthBalance, { sign: monthBalance < 0 ? 'auto' : 'none' })}
            </div>
            {monthIncome > 0 && monthBalance >= 0 && <Badge tone="income" className="mt-2">储蓄率 {Math.round(monthBalance / monthIncome * 100)}%</Badge>}
          </>}
          metrics={<>
            <HeroMetric label="本月支出"><span className="text-[var(--tone-expense)]">{formatMoney(monthExpense, { sign: 'none' })}</span></HeroMetric>
            <HeroMetric label="本月收入"><span className="text-[var(--tone-income)]">{formatMoney(monthIncome, { sign: 'none' })}</span></HeroMetric>
          </>}
          footer={<ProgressRail value={expenseRatio} color="var(--tone-expense)" secondaryColor={monthFlowTotal > 0 ? 'var(--tone-income)' : undefined} />}
        />
      )}

      <PillTabs items={FILTER_TYPES} value={transactionQuery.type ?? 'all'} ariaLabel="流水类型" onChange={(key) => {
        const type = key as FilterDraft['type'];
        if (type === (transactionQuery.type ?? 'all')) return;
        const keepCategory = type === 'all' || categories.some((c) => c.id === transactionQuery.categoryId && c.type === type);
        setTransactionQuery({ ...transactionQuery, type: type === 'all' ? undefined : type, categoryId: keepCategory ? transactionQuery.categoryId : undefined, tagId: keepCategory ? transactionQuery.tagId : undefined });
      }} />


      {transactionsError && dayGroups.length === 0 ? (
        <ErrorState
          title="流水加载失败"
          message={transactionsError}
          onRetry={() => void refreshTransactions()}
        />
      ) : dayGroups.length === 0 && (unfiltered ? txHasMore === null : transactionsLoading) ? (
        <SkeletonList groups={2} />
      ) : dayGroups.length === 0 ? (
        unfiltered && txHasMore ? (
          <GroupedCard className="flex flex-wrap items-center justify-between gap-3 p-4 sm:p-5">
            <div className="min-w-0">
              <p className="m-0 text-[15px] font-semibold text-[var(--label-primary)]">近 30 天暂无账单</p>
              {earlierDate && <p className="m-0 mt-1 text-[13px] text-[var(--label-secondary)]">最近一笔：{earlierDate}</p>}
            </div>
            <Button variant="tinted" className="min-h-11" disabled={transactionsLoading} loading={transactionsExpanding} onClick={() => void loadMoreTransactions()}>
              查看更早
            </Button>
          </GroupedCard>
        ) : unfiltered ? (
          <EmptyState
            icon={<StreamIcon size={24} />}
            title="暂无账目记录"
            action={{ label: '记一笔', onClick: () => shell.openNewRecord() }}
          />
        ) : (
          <EmptyState
            icon={<SearchIcon size={24} />}
            title="没有匹配的账目"
            action={{ label: '清除筛选', onClick: clearAllFilters }}
          />
        )
      ) : (
        <div className="space-y-7">
          {dayGroups.map((group) => (
            <section key={group.dateKey} aria-label={group.dayInfo.primary}>
              <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-1 px-1.5 sm:px-2.5 mb-1.5">
                <div className="flex items-baseline gap-1.5 min-w-0">
                  <h2 className="m-0 text-[13.5px] font-semibold text-[var(--label-primary)]">
                    {group.dayInfo.primary}
                  </h2>
                  {group.dayInfo.sub && (
                    <span className="text-[12px] text-[var(--label-tertiary)]">
                      {group.dayInfo.sub}
                    </span>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-x-3 text-[12px] font-medium tabular-nums">
                  {group.expenseTotal > 0 && (
                    <span className="text-[var(--label-secondary)]">
                      支 {formatMoney(group.expenseTotal, { sign: 'none' })}
                    </span>
                  )}
                  {group.incomeTotal > 0 && (
                    <span className="text-[var(--tone-income)]">
                      收 {formatMoney(group.incomeTotal, { sign: 'none' })}
                    </span>
                  )}
                </div>
              </div>

              <GroupedCard>
                {group.items.map((tx, txIdx) => {
                  const refunded = isRefunded(tx);
                  const canRefund = tx.type === 'expense' || tx.type === 'income';
                  const refundBusy = pendingRefundIds.has(tx.id);
                  const title = tx.description?.trim() || tx.category_name || '未命名账单';
                  const timeStr = formatTime(tx.transacted_at);
                  const isTransferOrRepay = tx.type === 'transfer' || tx.type === 'repayment';

                  const metaPieces: string[] = [];
                  if (isTransferOrRepay) {
                    if (tx.source_payment_method_name && tx.payment_method_name) {
                      metaPieces.push(`${tx.source_payment_method_name} → ${tx.payment_method_name}`);
                    } else if (tx.payment_method_name) {
                      metaPieces.push(
                        `${tx.type === 'transfer' ? '转入' : '还入'} ${tx.payment_method_name}`
                      );
                    }
                  } else {
                    if (tx.category_name) metaPieces.push(tx.category_name);
                    if (tx.tag_name) metaPieces.push(tx.tag_name);
                  }


                  const auxText =
                    tx.type === 'transfer' && tx.fee && tx.fee > 0
                      ? `手续费 ¥${tx.fee.toFixed(2)}`
                      : !isTransferOrRepay
                        ? tx.payment_method_name
                        : '';

                  return (
                    <div
                      key={tx.id}
                      onClick={() => shell.openEditRecord(tx)}
                      className="group relative flex min-h-[60px] items-center gap-2 px-4 py-2 sm:gap-3 lg:grid lg:grid-cols-[minmax(0,1fr)_minmax(0,100px)_48px_minmax(100px,auto)_76px] transition-colors hover:bg-[var(--bg-panel)] active:bg-[var(--bg-fill-hover)] cursor-pointer"
                    >
                      <button type="button" onClick={(e) => { e.stopPropagation(); shell.openEditRecord(tx); }} className="min-w-0 flex-1 text-left">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span className={`text-[15px] font-medium truncate ${refunded ? 'text-[var(--fg-secondary)]' : 'text-[var(--fg-primary)]'}`}>
                            {title}
                          </span>
                        </div>
                        <div className="mt-0.5 text-[12.5px] text-[var(--label-secondary)] truncate">
                          {metaPieces.join(' · ')}{timeStr && <span className="lg:hidden">{metaPieces.length ? ' · ' : ''}{timeStr}</span>}
                        </div>
                      </button>
                      <div className="hidden truncate text-[12px] text-[var(--label-secondary)] lg:block" title={auxText}>{auxText}</div>
                      <time className="hidden text-[12px] tabular-nums text-[var(--label-secondary)] lg:block">{timeStr}</time>

                      <div className="min-w-0 shrink-0 text-right">
                          <AmountText
                            value={formatAmount(tx.amount, tx.type, tx.amount_cents).formattedText}
                            type={tx.type}
                            size="sm"
                            strikethrough={refunded}
                          />
                          {(auxText || refunded) && (
                            <div className="mt-0.5 flex items-center justify-end gap-1.5">
                              {auxText && (
                                <div className="text-[11.5px] text-[var(--label-tertiary)] truncate max-w-[96px] lg:hidden">
                                  {auxText}
                                </div>
                              )}
                              {refunded && <Badge tone="neutral">已退款</Badge>}
                            </div>
                          )}
                        </div>

                      <div className="flex shrink-0 items-center justify-end gap-1">
                        {canRefund && (
                          <IconButton
                            label={refunded ? '撤销退款' : '退款'}
                            size={36}
                            className="hidden lg:inline-flex lg:opacity-0 group-hover:opacity-100 group-focus-within:opacity-100"
                            disabled={refundBusy}
                            onClick={(e) => {
                              e.stopPropagation();
                              void handleToggleRefund(tx);
                            }}
                          >
                            {refunded ? <UndoIcon size={16} /> : <RefundIcon size={16} />}
                          </IconButton>
                        )}

                        <OverflowMenu
                          label={`更多操作：${title}`}
                          size={36}
                          open={openMenuId === tx.id}
                          onOpenChange={(next) => setOpenMenuId(next ? tx.id : null)}
                          items={[
                            {
                              label: '编辑',
                              onSelect: () => shell.openEditRecord(tx),
                            },
                            ...(canRefund
                              ? [
                                  {
                                    label: refunded ? '撤销退款' : '标记退款',
                                    disabled: refundBusy,
                                    onSelect: () => void handleToggleRefund(tx),
                                  },
                                ]
                              : []),
                            'divider',
                            {
                              label: '删除',
                              tone: 'danger',
                              onSelect: () => setPendingDelete(tx),
                            },
                          ]}
                        />
                      </div>
                      {txIdx < group.items.length - 1 && (
                        <span
                          aria-hidden="true"
                          className="pointer-events-none absolute bottom-0 left-4 right-4 h-px bg-[var(--separator)]"
                        />
                      )}
                    </div>
                  );
                })}
              </GroupedCard>
            </section>
          ))}
          {unfiltered && txHasMore === true && (
            <div className="flex justify-center pt-1">
              <Button variant="secondary" className="min-h-11 rounded-full px-5" disabled={transactionsLoading} loading={transactionsExpanding} onClick={() => void loadMoreTransactions()}>
                展示更多
              </Button>
            </div>
          )}
          {unfiltered && txHasMore === null && !transactionsLoading && (
            <div className="flex justify-center">
              <Button variant="tinted" className="min-h-11" onClick={() => void refreshTransactions()}>重试</Button>
            </div>
          )}
          {unfiltered && txHasMore === false && (
            <p role="status" className="m-0 py-3 text-center text-[12px] text-[var(--label-tertiary)]">已显示全部账单记录</p>
          )}
        </div>
      )}

      </div>
      {/* 5-dim draft filter SheetDialog */}
      <SheetDialog
        open={filterOpen}
        onClose={() => setFilterOpen(false)}
        title="筛选流水"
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
          {/* Type */}
          <div className="space-y-2">
            <div className="text-[13px] font-semibold text-[var(--label-secondary)]">交易类型</div>
            <SegmentedControl
              items={FILTER_TYPES}
              value={draft.type}
              onChange={(next) => {
                const nextType = next as FilterDraft['type'];
                setDraft((prev) => {
                  const keepCat =
                    prev.categoryId &&
                    categories.some(
                      (c) =>
                        c.id === prev.categoryId &&
                        (nextType === 'all' ? c.type !== 'system' : c.type === nextType)
                    );
                  return {
                    ...prev,
                    type: nextType,
                    categoryId: keepCat ? prev.categoryId : undefined,
                    tagId: keepCat ? prev.tagId : undefined,
                  };
                });
              }}
              ariaLabel="筛选交易类型"
              className="w-full"
            />
          </div>

          {/* Category (hidden for transfer/repayment) */}
          {draftCategories.length > 0 && (
            <div className="space-y-2">
              <div className="text-[13px] font-semibold text-[var(--label-secondary)]">分类</div>
              <div className="flex flex-wrap gap-2">
                <FilterChip
                  active={!draft.categoryId}
                  label="全部分类"
                  onClick={() =>
                    setDraft((prev) => ({ ...prev, categoryId: undefined, tagId: undefined }))
                  }
                />
                {draftCategories.map((cat) => (
                  <FilterChip
                    key={cat.id}
                    active={draft.categoryId === cat.id}
                    label={cat.name}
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

          {/* Progressive Tag disclosure */}
          {draftSelectedCategory && draftSelectedCategory.tags.length > 0 && (
            <div className="space-y-2">
              <div className="text-[13px] font-semibold text-[var(--label-secondary)]">
                细分标签 · {draftSelectedCategory.name}
              </div>
              <div className="flex flex-wrap gap-2">
                <FilterChip
                  active={!draft.tagId}
                  label="全部标签"
                  onClick={() => setDraft((prev) => ({ ...prev, tagId: undefined }))}
                />
                {draftSelectedCategory.tags.map((tag) => (
                  <FilterChip
                    key={tag.id}
                    active={draft.tagId === tag.id}
                    label={tag.name}
                    onClick={() => setDraft((prev) => ({ ...prev, tagId: tag.id }))}
                  />
                ))}
              </div>
            </div>
          )}

          {/* Payment channel (bilateral) */}
          <div className="space-y-2">
            <div className="text-[13px] font-semibold text-[var(--label-secondary)]">支付渠道</div>
            <div className="flex flex-wrap gap-2">
              <FilterChip
                active={!draft.paymentMethodId}
                label="全部渠道"
                onClick={() => setDraft((prev) => ({ ...prev, paymentMethodId: undefined }))}
              />
              {paymentMethods.map((pm) => (
                <FilterChip
                  key={pm.id}
                  active={draft.paymentMethodId === pm.id}
                  label={pm.name}
                  onClick={() => setDraft((prev) => ({ ...prev, paymentMethodId: pm.id }))}
                />
              ))}
            </div>
          </div>
        </div>
      </SheetDialog>

      <ConfirmDialog
        open={Boolean(pendingDelete)}
        title="删除账单"
        description="删除后不可恢复，关联账户余额与统计将同步重算。"
        detail={
          pendingDelete
            ? `${pendingDelete.description || pendingDelete.category_name} ¥${Math.abs(
                pendingDelete.amount
              ).toFixed(2)}`
            : undefined
        }
        confirmLabel="删除"
        cancelLabel="取消"
        tone="danger"
        loading={deleting}
        onConfirm={() => void confirmDelete()}
        onCancel={() => setPendingDelete(null)}
      />
    </>
  );
};
