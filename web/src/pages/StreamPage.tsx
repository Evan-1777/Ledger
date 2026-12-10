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
  IconButton,
  OverflowMenu,
  ProgressRail,
  SegmentedControl,
  SheetDialog,
  Skeleton,
  SkeletonList,
  TypeTile,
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

  return (
    <div className="space-y-4">
      {/* Top search + filter bar */}
      <div className="flex items-center gap-2">
        <div className="relative flex-1 min-w-0">
          <span
            aria-hidden="true"
            className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[var(--label-tertiary)]"
          >
            <SearchIcon size={16} />
          </span>
          <input
            ref={shell.streamSearchInputRef}
            type="search"
            value={searchInput}
            onChange={(e) => handleSearchChange(e.target.value)}
            placeholder="搜索用途、分类或备注"
            aria-label="搜索流水"
            className="w-full h-11 lg:h-10 pl-9 pr-9 rounded-2xl bg-[var(--bg-surface)] border border-[var(--separator)] shadow-[var(--shadow-card)] text-[14.5px] text-[var(--label-primary)] placeholder:text-[var(--label-tertiary)] focus:border-[var(--accent)] focus:ring-2 focus:ring-[var(--accent-soft)] outline-none transition-all"
          />
          {searchInput && (
            <button
              type="button"
              aria-label="清除搜索"
              onClick={handleClearSearch}
              className="absolute right-1.5 top-1/2 -translate-y-1/2 w-8 h-8 rounded-full flex items-center justify-center text-[var(--label-secondary)] hover:bg-[var(--bg-fill)] transition-colors cursor-pointer"
            >
              <CloseIcon size={14} />
            </button>
          )}
        </div>

        <button
          type="button"
          aria-label="筛选流水"
          aria-pressed={hasActiveFilterDimensions}
          onClick={openFilterSheet}
          className={`relative h-11 lg:h-10 px-3.5 rounded-2xl border shadow-[var(--shadow-card)] inline-flex items-center gap-1.5 text-[14px] font-medium transition-colors cursor-pointer flex-shrink-0 ${
            hasActiveFilterDimensions
              ? 'bg-[var(--accent-soft)] border-[var(--accent)] text-[var(--accent)]'
              : 'bg-[var(--bg-surface)] border-[var(--separator)] text-[var(--label-primary)] hover:bg-[var(--bg-fill)]'
          }`}
        >
          <FilterIcon size={16} />
          <span className="hidden sm:inline">筛选</span>
          {hasActiveFilterDimensions && (
            <span
              aria-hidden="true"
              className="w-2 h-2 rounded-full bg-[var(--accent)]"
            />
          )}
        </button>
      </div>

      {/* Active filter summary strip */}
      {!unfiltered && (
        <div
          role="region"
          aria-label="当前筛选条件"
          className="flex items-center justify-between gap-2 px-3.5 py-2.5 rounded-2xl bg-[var(--accent-soft)] border border-[var(--separator)]"
        >
          <div className="min-w-0 text-[13px] font-medium text-[var(--accent)] truncate">
            {summaryParts.join(' · ')}
          </div>
          <button
            type="button"
            onClick={clearAllFilters}
            className="text-[13px] font-semibold text-[var(--accent)] hover:opacity-80 flex-shrink-0 cursor-pointer"
          >
            清除
          </button>
        </div>
      )}

      {/* Independent current-month headline card */}
      <GroupedCard variant="hero" className="p-4 sm:p-5">
        {statsLoading && !statsLoaded && !statsSummary ? (
          <div className="space-y-3">
            <Skeleton className="h-3.5 w-20" />
            <Skeleton className="h-8 w-36" />
            <Skeleton className="h-2 w-full rounded-full" />
          </div>
        ) : (
          <div className="space-y-3">
            <div className="flex items-baseline justify-between gap-3 flex-wrap">
              <div>
                <div className="text-[12.5px] font-medium text-[var(--label-secondary)]">
                  本月结余
                </div>
                <div
                  className={`mt-0.5 text-[28px] leading-[1.15] font-bold tracking-[-0.02em] tabular-nums ${
                    monthBalance < 0
                      ? 'text-[var(--tone-expense)]'
                      : 'text-[var(--label-primary)]'
                  }`}
                >
                  {formatMoney(monthBalance, {
                    sign: monthBalance < 0 ? 'auto' : 'none',
                  })}
                </div>
              </div>

              <div className="flex items-center gap-5">
                <div className="text-right">
                  <div className="text-[12px] text-[var(--label-secondary)]">本月支出</div>
                  <div className="mt-0.5 text-[15px] font-semibold tabular-nums text-[var(--tone-expense)]">
                    {formatMoney(monthExpense, { sign: 'none' })}
                  </div>
                </div>
                <div className="text-right">
                  <div className="text-[12px] text-[var(--label-secondary)]">本月收入</div>
                  <div className="mt-0.5 text-[15px] font-semibold tabular-nums text-[var(--tone-income)]">
                    {formatMoney(monthIncome, { sign: 'none' })}
                  </div>
                </div>
              </div>
            </div>

            <ProgressRail
              value={monthFlowTotal > 0 ? expenseRatio : 0}
              color="var(--tone-expense)"
              secondaryColor={monthFlowTotal > 0 ? 'var(--tone-income)' : undefined}
            />
          </div>
        )}
      </GroupedCard>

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
        <div className="space-y-3.5">
          {dayGroups.map((group) => (
            <section key={group.dateKey} aria-label={group.dayInfo.primary}>
              <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-1 px-1.5 mb-1.5">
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

              <GroupedCard className="divide-y divide-[var(--separator)]">
                {group.items.map((tx) => {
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
                  if (timeStr) metaPieces.push(timeStr);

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
                      className={`group flex items-center gap-2.5 sm:gap-3 px-3 sm:px-4 py-3 first:rounded-t-2xl last:rounded-b-2xl transition-colors hover:bg-[var(--bg-fill)] active:bg-[var(--bg-fill-hover)] cursor-pointer ${
                        refunded ? 'opacity-65' : ''
                      }`}
                    >
                      <TypeTile type={tx.type} className="w-[34px] h-[34px] sm:w-9 sm:h-9" />

                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span className="text-[15px] font-medium text-[var(--label-primary)] truncate">
                            {title}
                          </span>
                        </div>
                        <div className="mt-0.5 text-[12.5px] text-[var(--label-secondary)] truncate">
                          {metaPieces.join(' · ')}
                        </div>
                      </div>

                      <div className="flex items-center gap-0.5 sm:gap-1.5 flex-shrink-0">
                        <div className="text-right">
                          <AmountText
                            value={formatAmount(tx.amount, tx.type, tx.amount_cents).formattedText}
                            type={tx.type}
                            size="sm"
                            strikethrough={refunded}
                          />
                          {(auxText || refunded) && (
                            <div className="mt-0.5 flex items-center justify-end gap-1.5">
                              {auxText && (
                                <div className="text-[11.5px] text-[var(--label-tertiary)] truncate max-w-[96px]">
                                  {auxText}
                                </div>
                              )}
                              {refunded && <Badge tone="neutral">已退款</Badge>}
                            </div>
                          )}
                        </div>

                        {canRefund && (
                          <IconButton
                            label={refunded ? '撤销退款' : '退款'}
                            size={36}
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

      {/* 5-dim draft filter SheetDialog */}
      <SheetDialog
        open={filterOpen}
        onClose={() => setFilterOpen(false)}
        title="筛选流水"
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
    </div>
  );
};
