import { useEffect, useMemo, useRef, useState } from 'react';
import type { FC, FormEvent, PointerEvent as ReactPointerEvent } from 'react';
import { api } from '../lib/api';
import type { Subscription, SubscriptionCurrency, SubscriptionGroup } from '../lib/api';
import { formatMoney } from '../lib/format';
import {
  buildSubscriptionSections,
  formatRenewalDate,
  mergeSubsetOrder,
  nextRenewalDate,
  summarizeSubscriptions,
  toCnyCents,
} from './subscriptionsUtils';
import type { SubscriptionFilter, SubscriptionSection } from './subscriptionsUtils';
import { lifecycle } from '../native/lifecycle';
import { useLedger } from '../state/LedgerContext';
import {
  Button,
  ConfirmDialog,
  EmptyState,
  ErrorState,
  GroupedCard,
  OverflowMenu,
  SegmentedControl,
  SheetDialog,
  Skeleton,
  SkeletonList,
} from '../components/primitives';
import { chartColor } from '../components/Charts';
import { ChevronRightIcon, PlusIcon, SubscriptionIcon } from '../components/Icons';

const FILTER_ITEMS = [
  { key: 'all', label: '全部' },
  { key: 'active', label: '使用中' },
  { key: 'paused', label: '已暂停' },
];

type SubDialogState =
  | { mode: 'create'; defaultGroupId: number | null }
  | { mode: 'edit'; sub: Subscription }
  | null;

type GroupDialogState =
  | { mode: 'create' }
  | { mode: 'rename'; group: SubscriptionGroup }
  | null;

type PendingDelete =
  | { kind: 'sub'; sub: Subscription }
  | { kind: 'group'; group: SubscriptionGroup; memberCount: number }
  | null;

interface SubscriptionDrag {
  groupKey: string;
  from: number;
  to: number;
  offset: number;
  height: number;
}

export const SubscriptionsPage: FC = () => {
  const ledger = useLedger();
  const {
    subscriptionGroups,
    subscriptions,
    subscriptionsLoading,
    subscriptionsLoaded,
    subscriptionsError,
    subscriptionsReordering,
    reorderSubscriptions,
    exchangeRate: { usd_cny: usdCnyRate },
    refreshSubscriptions,
    onSubscriptionsMutated,
    showToast,
  } = ledger;

  const [filter, setFilter] = useState<SubscriptionFilter>('all');
  const [subDialog, setSubDialog] = useState<SubDialogState>(null);
  const [groupDialog, setGroupDialog] = useState<GroupDialogState>(null);
  const [pendingDelete, setPendingDelete] = useState<PendingDelete>(null);
  const [deleting, setDeleting] = useState(false);
  const [openMenuKey, setOpenMenuKey] = useState<string | null>(null);
  const [togglingIds, setTogglingIds] = useState<ReadonlySet<number>>(() => new Set());
  const [reordering, setReordering] = useState(false);
  const [drag, setDrag] = useState<SubscriptionDrag | null>(null);
  const cancelGestureRef = useRef<(() => void) | null>(null);
  const suppressClickRef = useRef<number | null>(null);

  const now = useMemo(() => new Date(), [subscriptions, subscriptionGroups, filter]);

  const orderedGroups = useMemo(
    () =>
      [...subscriptionGroups].sort((a, b) => a.sort_order - b.sort_order || a.id - b.id),
    [subscriptionGroups]
  );

  const summary = useMemo(
    () => summarizeSubscriptions(subscriptions, now, usdCnyRate),
    [subscriptions, now, usdCnyRate]
  );

  const sections = useMemo(
    () => buildSubscriptionSections(orderedGroups, subscriptions, filter, usdCnyRate),
    [orderedGroups, subscriptions, filter, usdCnyRate]
  );

  const moveSubscription = (section: SubscriptionSection, from: number, to: number) => {
    if (from === to || to < 0 || to >= section.items.length) return;
    const visible = section.items.map((item) => item.id);
    const reordered = [...visible];
    reordered.splice(to, 0, reordered.splice(from, 1)[0]);
    void reorderSubscriptions(section.group?.id ?? null, mergeSubsetOrder(section.allIds, visible, reordered));
  };

  useEffect(() => {
    const cancel = () => cancelGestureRef.current?.();
    const stop = lifecycle.onInteractionInterrupted(cancel);
    return () => { stop(); cancel(); };
  }, [sections]);

  const startSubscriptionGesture = (e: ReactPointerEvent<HTMLButtonElement>, section: SubscriptionSection, from: number) => {
    if (e.button !== 0 || cancelGestureRef.current) return;
    const id = section.items[from].id;
    // Record the menu state before its outside-press handler dismisses it.
    suppressClickRef.current = openMenuKey ? id : null;
    if (openMenuKey || subscriptionsReordering || section.items.length < 2) return;
    const touch = e.pointerType === 'touch';
    const { clientX: x, clientY: y, pointerId } = e;
    const body = e.currentTarget;
    const group = body.closest('[data-subscription-list]');
    if (!group) return;

    let timer: ReturnType<typeof setTimeout> | undefined;
    let rects: DOMRect[] | undefined;
    let target = from;
    const begin = () => {
      const rows = group.querySelectorAll<HTMLElement>('[data-subscription-row]');
      if (rows.length !== section.items.length) { cancel(); return; }
      rects = Array.from(rows, (row) => row.getBoundingClientRect());
      suppressClickRef.current = id;
      setDrag({ groupKey: section.key, from, to: from, offset: 0, height: rects[from].height });
    };
    const onTouchMove = (event: TouchEvent) => {
      if (rects && event.cancelable) event.preventDefault();
    };
    const preventContextMenu = (event: Event) => event.preventDefault();
    const onMove = (event: PointerEvent) => {
      if (event.pointerId !== pointerId) return;
      const delta = event.clientY - y;
      if (!rects) {
        const distance = Math.hypot(event.clientX - x, delta);
        if (touch) {
          if (distance > 8) { suppressClickRef.current = id; cancel(); }
          return;
        }
        if (distance < 5) return;
        begin();
      }
      if (!rects) return;
      const source = rects[from];
      const offset = Math.max(rects[0].top - source.top, Math.min(rects.at(-1)!.bottom - source.bottom, delta));
      target = from;
      for (let i = from + 1; offset > 0 && i < rects.length; i++) {
        if (source.bottom + offset >= rects[i].top + rects[i].height / 2) target = i;
      }
      for (let i = from - 1; offset < 0 && i >= 0; i--) {
        if (source.top + offset <= rects[i].top + rects[i].height / 2) target = i;
      }
      setDrag({ groupKey: section.key, from, to: target, offset, height: source.height });
    };
    const onUp = (event: PointerEvent) => {
      if (event.pointerId !== pointerId) return;
      const drop = rects ? target : from;
      cancel();
      moveSubscription(section, from, drop);
    };
    const onCancel = (event: PointerEvent) => {
      if (event.pointerId !== pointerId) return;
      suppressClickRef.current = id;
      cancel();
    };
    const cancel = () => {
      clearTimeout(timer);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onCancel);
      window.removeEventListener('touchmove', onTouchMove, true);
      body.removeEventListener('contextmenu', preventContextMenu);
      cancelGestureRef.current = null;
      setDrag(null);
    };
    cancelGestureRef.current = cancel;
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onCancel);
    if (touch) {
      timer = setTimeout(begin, 300);
      window.addEventListener('touchmove', onTouchMove, { passive: false, capture: true });
      body.addEventListener('contextmenu', preventContextMenu);
    }
  };

  // Stacked distribution across all groups (active monthly cents)
  const distributionSegments = useMemo(() => {
    const allSections = buildSubscriptionSections(orderedGroups, subscriptions, 'all', usdCnyRate);
    const total = allSections.reduce((acc, s) => acc + s.monthlyCents, 0);
    if (total <= 0) return [];
    return allSections
      .filter((s) => s.monthlyCents > 0)
      .map((s, idx) => ({
        key: s.key,
        name: s.name,
        monthlyCents: s.monthlyCents,
        percent: (s.monthlyCents / total) * 100,
        color: chartColor(idx, 'expense'),
      }));
  }, [orderedGroups, subscriptions, usdCnyRate]);

  const handleToggleStatus = async (sub: Subscription) => {
    if (togglingIds.has(sub.id)) return;
    const nextStatus = sub.status === 'active' ? 'paused' : 'active';
    setTogglingIds((prev) => {
      const next = new Set(prev);
      next.add(sub.id);
      return next;
    });
    try {
      await api.updateSubscription(sub.id, {
        name: sub.name,
        group_id: sub.group_id,
        amount: sub.amount,
        billing_day: sub.billing_day,
        status: nextStatus,
      });
      showToast('success', nextStatus === 'paused' ? '已暂停订阅' : '已恢复订阅');
      await onSubscriptionsMutated();
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : '状态切换失败');
    } finally {
      setTogglingIds((prev) => {
        const next = new Set(prev);
        next.delete(sub.id);
        return next;
      });
    }
  };

  const handleMoveGroup = async (group: SubscriptionGroup, direction: -1 | 1) => {
    if (reordering) return;
    const idx = orderedGroups.findIndex((g) => g.id === group.id);
    const swapIdx = idx + direction;
    if (idx < 0 || swapIdx < 0 || swapIdx >= orderedGroups.length) return;

    const target = orderedGroups[swapIdx];
    const orderA = group.sort_order;
    const orderB = target.sort_order === orderA ? orderA + direction : target.sort_order;

    setReordering(true);
    try {
      await api.updateSubscriptionGroup(group.id, group.name, orderB);
      try {
        await api.updateSubscriptionGroup(target.id, target.name, orderA);
      } catch (err) {
        // Rollback first update if second fails
        await api.updateSubscriptionGroup(group.id, group.name, orderA).catch(() => {});
        throw err;
      }
      await onSubscriptionsMutated();
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : '排序更新失败');
    } finally {
      setReordering(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!pendingDelete) return;
    setDeleting(true);
    try {
      if (pendingDelete.kind === 'sub') {
        await api.deleteSubscription(pendingDelete.sub.id);
        showToast('success', '订阅已删除');
      } else {
        await api.deleteSubscriptionGroup(pendingDelete.group.id);
        showToast('success', '分组已删除');
      }
      setPendingDelete(null);
      await onSubscriptionsMutated();
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : '删除失败');
    } finally {
      setDeleting(false);
    }
  };

  const isInitialLoading =
    subscriptionsLoading &&
    !subscriptionsLoaded &&
    subscriptions.length === 0 &&
    subscriptionGroups.length === 0;
  const isInitialError =
    Boolean(subscriptionsError) &&
    !subscriptionsLoaded &&
    subscriptions.length === 0 &&
    subscriptionGroups.length === 0;

  return (
    <div className="space-y-4">
      {/* Monthly fixed expense forecast Hero */}
      <GroupedCard variant="hero" className="p-5 space-y-4">
        {isInitialLoading ? (
          <div className="space-y-3">
            <Skeleton className="h-3.5 w-24" />
            <Skeleton className="h-9 w-40" />
            <Skeleton className="h-2.5 w-full rounded-full" />
          </div>
        ) : (
          <>
            <div>
              <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 text-[12.5px] font-medium text-[var(--label-secondary)]">
                <span>本月固定支出</span>
                {summary.hasActiveUsd && <span className="rounded-full bg-[var(--bg-fill)] px-2 py-0.5 text-[11px] tabular-nums">1 USD ≈ ¥{usdCnyRate.toFixed(4)}</span>}
              </div>
              <div className="mt-1 text-[32px] leading-[1.1] font-bold tracking-[-0.025em] tabular-nums text-[var(--label-primary)]">
                {formatMoney(summary.monthlyCents / 100, { sign: 'none' })}
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3 pt-1">
              <div>
                <div className="text-[12px] text-[var(--label-secondary)]">年度预估</div>
                <div className="mt-0.5 text-[15px] font-semibold tabular-nums text-[var(--label-primary)]">
                  {formatMoney(summary.annualCents / 100, { sign: 'none' })}
                </div>
              </div>
              <div className="text-right">
                <div className="text-[12px] text-[var(--label-secondary)]">未来 7 天</div>
                <div className="mt-0.5 text-[15px] font-semibold tabular-nums text-[var(--tone-expense)]">
                  {formatMoney(summary.upcomingCents / 100, { sign: 'none' })}
                  <span className="ml-1 text-[12px] font-medium text-[var(--label-tertiary)]">
                    ({summary.upcomingCount} 项)
                  </span>
                </div>
              </div>
            </div>

            {distributionSegments.length > 0 && (
              <div className="space-y-2">
                <div
                  aria-label="按分组支出分布"
                  className="h-2.5 w-full rounded-full overflow-hidden flex gap-0.5 bg-[var(--bg-fill)]"
                >
                  {distributionSegments.map((seg) => (
                    <div
                      key={seg.key}
                      title={`${seg.name} ${formatMoney(seg.monthlyCents / 100, { sign: 'none' })}`}
                      style={{ width: `${seg.percent}%`, backgroundColor: seg.color }}
                      className="h-full first:rounded-l-full last:rounded-r-full transition-all duration-300"
                    />
                  ))}
                </div>
                <div className="flex flex-wrap items-center gap-x-3.5 gap-y-1 text-[12px] text-[var(--label-secondary)]">
                  {distributionSegments.map((seg) => (
                    <span key={seg.key} className="inline-flex max-w-full min-w-0 items-center gap-1.5">
                      <span
                        aria-hidden="true"
                        style={{ backgroundColor: seg.color }}
                        className="w-2 h-2 rounded-full flex-shrink-0"
                      />
                      <span className="truncate">{seg.name}</span>
                      <span className="tabular-nums text-[var(--label-tertiary)]">
                        {formatMoney(seg.monthlyCents / 100, { sign: 'none' })}
                      </span>
                    </span>
                  ))}
                </div>
              </div>
            )}
          </>
        )}
      </GroupedCard>

      {/* Filter + Action row */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
        <SegmentedControl
          items={FILTER_ITEMS}
          value={filter}
          onChange={(k) => setFilter(k as SubscriptionFilter)}
          ariaLabel="订阅状态筛选"
          className="sm:w-auto w-full"
        />
        <div className="flex items-center gap-2 justify-end">
          <Button
            variant="secondary"
            size="sm"
            onClick={() => setGroupDialog({ mode: 'create' })}
          >
            新建分组
          </Button>
          <Button
            variant="primary"
            size="sm"
            onClick={() => setSubDialog({ mode: 'create', defaultGroupId: orderedGroups[0]?.id ?? null })}
          >
            <PlusIcon size={15} />
            <span>添加订阅</span>
          </Button>
        </div>
      </div>

      {/* Main list 4 states */}
      {isInitialLoading ? (
        <SkeletonList groups={2} />
      ) : isInitialError ? (
        <ErrorState
          title="订阅列表加载失败"
          message={subscriptionsError!}
          onRetry={() => void refreshSubscriptions()}
        />
      ) : subscriptions.length === 0 && orderedGroups.length === 0 ? (
        <EmptyState
          icon={<SubscriptionIcon size={24} />}
          title="暂无订阅项目"
          action={{
            label: '添加订阅',
            onClick: () => setSubDialog({ mode: 'create', defaultGroupId: null }),
          }}
        />
      ) : sections.length === 0 ? (
        <EmptyState
          icon={<SubscriptionIcon size={24} />}
          title={filter === 'paused' ? '暂无已暂停的订阅' : '暂无使用中的订阅'}
          action={{
            label: '查看全部',
            onClick: () => setFilter('all'),
          }}
        />
      ) : (
        <div className="space-y-4">
          {sections.map((section) => {
            const groupIdx = section.group
              ? orderedGroups.findIndex((g) => g.id === section.group!.id)
              : -1;
            const countLabel =
              filter === 'all'
                ? `共 ${section.totalCount} 项`
                : filter === 'active'
                  ? `${section.activeCount} 项使用中`
                  : `${section.items.length} 项已暂停`;
            const subtotalText =
              filter === 'paused' || section.monthlyCents <= 0
                ? '—'
                : `${formatMoney(section.monthlyCents / 100, { sign: 'none' })}/月`;

            return (
              <section key={section.key} aria-label={section.name}>
                <div className="flex items-center justify-between gap-2 px-1.5 mb-1.5">
                  <div className="flex items-baseline gap-2 min-w-0">
                    <h2 className="m-0 text-[14px] font-semibold text-[var(--label-primary)] truncate">
                      {section.name}
                    </h2>
                    <span className="text-[12px] text-[var(--label-tertiary)] flex-shrink-0">
                      {countLabel}
                    </span>
                  </div>

                  <div className="flex items-center gap-1.5 flex-shrink-0">
                    <span className="text-[12.5px] font-semibold tabular-nums text-[var(--label-secondary)]">
                      {subtotalText}
                    </span>
                    {section.group && (
                      <OverflowMenu
                        label={`分组操作：${section.name}`}
                        open={openMenuKey === section.key}
                        onOpenChange={(next) => setOpenMenuKey(next ? section.key : null)}
                        items={[
                          {
                            label: '重命名',
                            onSelect: () =>
                              setGroupDialog({ mode: 'rename', group: section.group! }),
                          },
                          {
                            label: '上移',
                            disabled: reordering || groupIdx <= 0,
                            onSelect: () => void handleMoveGroup(section.group!, -1),
                          },
                          {
                            label: '下移',
                            disabled: reordering || groupIdx >= orderedGroups.length - 1,
                            onSelect: () => void handleMoveGroup(section.group!, 1),
                          },
                          'divider',
                          {
                            label: '删除分组',
                            tone: 'danger',
                            onSelect: () =>
                              setPendingDelete({
                                kind: 'group',
                                group: section.group!,
                                memberCount: section.totalCount,
                              }),
                          },
                        ]}
                      />
                    )}
                  </div>
                </div>

                <GroupedCard>
                  <div data-subscription-list className="divide-y divide-[var(--separator)]">
                    {section.items.length === 0 ? (
                      <div className="px-4 py-5 flex items-center justify-between gap-2 text-[13.5px] text-[var(--label-tertiary)]">
                        <span>该分组暂无订阅</span>
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() =>
                            setSubDialog({
                              mode: 'create',
                              defaultGroupId: section.group?.id ?? null,
                            })
                          }
                        >
                          添加订阅
                        </Button>
                      </div>
                    ) : (
                      section.items.map((sub, index) => {
                        const paused = sub.status === 'paused';
                        const busy = togglingIds.has(sub.id);
                        const renewal = formatRenewalDate(nextRenewalDate(sub.billing_day, now));
                        const sameGroup = drag?.groupKey === section.key ? drag : null;
                        const lifted = sameGroup?.from === index;
                        const shift = sameGroup && !lifted
                          ? index > sameGroup.from && index <= sameGroup.to ? -sameGroup.height
                            : index < sameGroup.from && index >= sameGroup.to ? sameGroup.height : 0
                          : 0;
                        const offset = lifted ? sameGroup.offset : shift;

                        return (
                          <div
                            key={sub.id}
                            data-subscription-row={sub.id}
                            data-lifted={lifted || undefined}
                            style={offset ? { transform: `translateY(${offset}px)` } : undefined}
                            className={`relative flex items-stretch gap-1 rounded-xl ${lifted
                              ? 'z-20 scale-[1.015] bg-[var(--bg-elevated)] shadow-[var(--shadow-elevated)] ring-1 ring-[var(--accent)]/30'
                              : 'transition-transform duration-180 ease-[var(--ease-spring)] motion-reduce:transition-none'}`}
                          >
                            <button
                              type="button"
                              aria-label={`编辑订阅：${sub.name}`}
                              aria-describedby={`subscription-details-${sub.id} subscription-amount-${sub.id}`}
                              onPointerDown={(e) => startSubscriptionGesture(e, section, index)}
                              onClick={(e) => {
                                if (openMenuKey || (e.detail > 0 && suppressClickRef.current === sub.id)) {
                                  suppressClickRef.current = null;
                                  setOpenMenuKey(null);
                                  return;
                                }
                                setSubDialog({ mode: 'edit', sub });
                              }}
                              className="flex min-h-14 min-w-0 flex-1 cursor-pointer select-none items-center justify-between gap-1.5 rounded-xl py-2.5 pl-3 text-left hover:bg-[var(--bg-fill)] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--accent)] sm:gap-3 sm:pl-4"
                            >
                              <span className="min-w-0">
                                <span className="block truncate text-[15px] font-medium text-[var(--label-primary)]">{sub.name}</span>
                                <span id={`subscription-details-${sub.id}`} className="mt-0.5 block text-[11.5px] tabular-nums text-[var(--label-secondary)] sm:text-[12.5px]">
                                  {paused ? '已暂停' : <span className="whitespace-nowrap">下次 {renewal}</span>}
                                  <span className="whitespace-nowrap"> · 每月{sub.billing_day}日</span>
                                </span>
                              </span>
                              <span id={`subscription-amount-${sub.id}`} className="shrink-0 whitespace-nowrap text-right tabular-nums">
                                <span className="block text-[14px] font-semibold text-[var(--label-primary)] sm:text-[15px]">
                                  {formatMoney(sub.amount_cents / 100, { sign: 'none', currency: sub.currency })}
                                  <span className="ml-0.5 text-[11px] font-normal text-[var(--label-secondary)]">/月</span>
                                </span>
                                {sub.currency === 'USD' && <span className="block text-[11px] text-[var(--label-secondary)]">
                                  ≈ {formatMoney(toCnyCents(sub.amount_cents, sub.currency, usdCnyRate) / 100, { sign: 'none' })}
                                </span>}
                              </span>
                            </button>
                            <div className="flex shrink-0 items-center pr-1 sm:gap-1 sm:pr-2">

                              <Button
                                variant="secondary"
                                size="sm"
                                disabled={busy}
                                onClick={() => void handleToggleStatus(sub)}
                                className="min-h-11 min-w-11 px-1.5 text-[12.5px] lg:min-h-8 lg:min-w-10"
                              >
                                {paused ? '恢复' : '暂停'}
                              </Button>

                              <OverflowMenu
                                label={`订阅操作：${sub.name}`}
                                open={openMenuKey === `sub-${sub.id}`}
                                onOpenChange={(next) =>
                                  setOpenMenuKey(next ? `sub-${sub.id}` : null)
                                }
                                items={[
                                  {
                                    label: '编辑',
                                    onSelect: () => setSubDialog({ mode: 'edit', sub }),
                                  },
                                  {
                                    label: paused ? '恢复使用' : '暂停订阅',
                                    disabled: busy,
                                    onSelect: () => void handleToggleStatus(sub),
                                  },
                                  {
                                    label: '上移',
                                    disabled: subscriptionsReordering || index === 0,
                                    onSelect: () => moveSubscription(section, index, index - 1),
                                  },
                                  {
                                    label: '下移',
                                    disabled: subscriptionsReordering || index === section.items.length - 1,
                                    onSelect: () => moveSubscription(section, index, index + 1),
                                  },
                                  'divider',
                                  {
                                    label: '删除',
                                    tone: 'danger',
                                    onSelect: () => setPendingDelete({ kind: 'sub', sub }),
                                  },
                                ]}
                              />
                            </div>
                          </div>
                        );
                      })
                    )}
                  </div>
                </GroupedCard>
              </section>
            );
          })}
        </div>
      )}

      {/* Subscription create/edit SheetDialog */}
      {subDialog && (
        <SubscriptionFormSheet
          state={subDialog}
          groups={orderedGroups}
          usdCnyRate={usdCnyRate}
          onClose={() => setSubDialog(null)}
          onSaved={async (savedStatus) => {
            if (
              subDialog.mode === 'create' &&
              filter !== 'all' &&
              filter !== savedStatus
            ) {
              setFilter('all');
            }
            setSubDialog(null);
            await onSubscriptionsMutated();
          }}
          showToast={showToast}
        />
      )}

      {/* Group create/rename SheetDialog */}
      {groupDialog && (
        <GroupFormSheet
          state={groupDialog}
          existingGroups={orderedGroups}
          onClose={() => setGroupDialog(null)}
          onSaved={async () => {
            if (groupDialog.mode === 'create' && filter !== 'all') {
              setFilter('all');
            }
            setGroupDialog(null);
            await onSubscriptionsMutated();
          }}
          showToast={showToast}
        />
      )}

      {/* Delete confirmation */}
      <ConfirmDialog
        open={Boolean(pendingDelete)}
        title={pendingDelete?.kind === 'group' ? '删除分组' : '删除订阅'}
        description={
          pendingDelete?.kind === 'group'
            ? pendingDelete.memberCount > 0
              ? `组内 ${pendingDelete.memberCount} 项订阅将移入「未分组」，不会删除订阅本身。`
              : '删除后不可恢复。'
            : '删除后不可恢复，本月固定支出汇总将同步重算。'
        }
        detail={
          pendingDelete?.kind === 'group'
            ? pendingDelete.group.name
            : pendingDelete?.sub.name
        }
        confirmLabel="删除"
        cancelLabel="取消"
        tone="danger"
        loading={deleting}
        onConfirm={() => void handleConfirmDelete()}
        onCancel={() => setPendingDelete(null)}
      />
    </div>
  );
};

interface SubscriptionFormSheetProps {
  state: NonNullable<SubDialogState>;
  groups: SubscriptionGroup[];
  usdCnyRate: number;
  onClose: () => void;
  onSaved: (status: 'active' | 'paused') => Promise<void>;
  showToast: (type: 'success' | 'error' | 'info', msg: string) => void;
}

const SubscriptionFormSheet: FC<SubscriptionFormSheetProps> = ({
  state,
  groups,
  usdCnyRate,
  onClose,
  onSaved,
  showToast,
}) => {
  const isEdit = state.mode === 'edit';
  const [name, setName] = useState(isEdit ? state.sub.name : '');
  const [amountStr, setAmountStr] = useState(
    isEdit ? String(state.sub.amount_cents / 100) : ''
  );
  const [currency, setCurrency] = useState<SubscriptionCurrency>(isEdit ? state.sub.currency : 'CNY');
  const symbol = currency === 'USD' ? '$' : '¥';
  const parsedAmount = Number(amountStr.trim());
  const validAmount = Number.isFinite(parsedAmount) && parsedAmount >= 0.01 && parsedAmount <= 1_000_000;
  const [billingDayStr, setBillingDayStr] = useState(
    isEdit ? String(state.sub.billing_day) : '1'
  );
  const [groupId, setGroupId] = useState<string>(
    isEdit
      ? state.sub.group_id === null
        ? ''
        : String(state.sub.group_id)
      : state.defaultGroupId === null
        ? ''
        : String(state.defaultGroupId)
  );
  const [status, setStatus] = useState<'active' | 'paused'>(
    isEdit ? state.sub.status : 'active'
  );
  const [fieldErrors, setFieldErrors] = useState<{
    name?: string;
    amount?: string;
    billingDay?: string;
  }>({});
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const nameRef = useRef<HTMLInputElement>(null);
  const amountRef = useRef<HTMLInputElement>(null);
  const dayRef = useRef<HTMLInputElement>(null);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (submitting) return;

    const errs: { name?: string; amount?: string; billingDay?: string } = {};
    const trimmedName = name.trim();
    if (!trimmedName) {
      errs.name = '请输入订阅名称';
    }

    if (!validAmount) {
      errs.amount = '金额需在 0.01 至 1,000,000 之间';
    }

    const parsedDay = Number(billingDayStr.trim());
    if (!billingDayStr.trim() || !Number.isInteger(parsedDay) || parsedDay < 1 || parsedDay > 31) {
      errs.billingDay = '扣款日需为 1 至 31 的整数';
    }

    if (errs.name || errs.amount || errs.billingDay) {
      setFieldErrors(errs);
      if (errs.name) nameRef.current?.focus();
      else if (errs.amount) amountRef.current?.focus();
      else if (errs.billingDay) dayRef.current?.focus();
      return;
    }

    setFieldErrors({});
    setSubmitError(null);
    setSubmitting(true);

    const payload = {
      name: trimmedName,
      group_id: groupId ? Number(groupId) : null,
      amount: Math.round(parsedAmount * 100) / 100,
      billing_day: parsedDay,
      status,
      currency,
    };

    try {
      if (isEdit) {
        await api.updateSubscription(state.sub.id, payload);
        showToast('success', '订阅已更新');
      } else {
        await api.createSubscription(payload);
        showToast('success', '订阅已添加');
      }
      await onSaved(status);
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : '保存失败');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <SheetDialog
      open
      onClose={onClose}
      title={isEdit ? '编辑订阅' : '添加订阅'}
      locked={submitting}
      footer={
        <div className="flex items-center gap-3">
          <Button
            type="button"
            variant="secondary"
            size="lg"
            disabled={submitting}
            onClick={onClose}
            className="min-w-[100px]"
          >
            取消
          </Button>
          <Button
            type="submit"
            form="subscription-form"
            variant="primary"
            size="lg"
            loading={submitting}
            className="flex-1 min-w-0"
          >
            {isEdit ? '保存修改' : '添加'}
          </Button>
        </div>
      }
    >
      <form
        id="subscription-form"
        onSubmit={(e) => void handleSubmit(e)}
        className="px-5 py-4 space-y-4"
        noValidate
      >
        <div className="space-y-1.5">
          <label
            htmlFor="sub-name-input"
            className="block text-[13px] font-medium text-[var(--label-secondary)]"
          >
            订阅名称
          </label>
          <input
            ref={nameRef}
            id="sub-name-input"
            type="text"
            value={name}
            disabled={submitting}
            placeholder="例如 iCloud+、Spotify"
            aria-invalid={Boolean(fieldErrors.name)}
            onChange={(e) => {
              setName(e.target.value);
              setFieldErrors((p) => ({ ...p, name: undefined }));
            }}
            className="w-full h-11 px-3.5 rounded-xl bg-[var(--bg-grouped)] border border-[var(--separator)] text-[15px] text-[var(--label-primary)] outline-none focus:border-[var(--accent)] focus:ring-2 focus:ring-[var(--accent-soft)] transition-shadow"
          />
          {fieldErrors.name && (
            <p role="alert" className="m-0 text-[12.5px] text-[var(--tone-expense)]">
              {fieldErrors.name}
            </p>
          )}
        </div>

        <SegmentedControl
          ariaLabel="订阅币种"
          items={[{ key: 'CNY', label: '人民币 ¥' }, { key: 'USD', label: '美元 $' }]}
          value={currency}
          disabled={submitting}
          onChange={(value) => setCurrency(value as SubscriptionCurrency)}
          className="w-full"
        />

        <div className="grid grid-cols-2 gap-3">
          <div className="min-w-0 space-y-1.5">
            <label
              htmlFor="sub-amount-input"
              className="block text-[13px] font-medium text-[var(--label-secondary)]"
            >
              月费用 ({symbol})
            </label>
            <div className="relative">
              <span aria-hidden="true" className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-[var(--label-secondary)]">{symbol}</span>
              <input
                ref={amountRef}
                id="sub-amount-input"
                type="text"
                inputMode="decimal"
                value={amountStr}
                disabled={submitting}
                placeholder="0.00"
                aria-invalid={Boolean(fieldErrors.amount)}
                onChange={(e) => {
                  setAmountStr(e.target.value);
                  setFieldErrors((p) => ({ ...p, amount: undefined }));
                }}
                className="w-full h-11 pl-8 pr-2 rounded-xl bg-[var(--bg-grouped)] border border-[var(--separator)] text-[16px] lg:text-[15px] text-[var(--label-primary)] tabular-nums outline-none focus:border-[var(--accent)] focus:ring-2 focus:ring-[var(--accent-soft)] transition-shadow"
              />
            </div>
            {currency === 'USD' && !fieldErrors.amount && (
              <p className="m-0 text-[12px] text-[var(--label-secondary)] tabular-nums">
                {validAmount
                  ? `≈ ${formatMoney(toCnyCents(Math.round(parsedAmount * 100), currency, usdCnyRate) / 100, { sign: 'none' })}`
                  : `1 USD ≈ ¥${usdCnyRate.toFixed(4)}`}
              </p>
            )}
            {fieldErrors.amount && (
              <p role="alert" className="m-0 text-[12.5px] text-[var(--tone-expense)]">
                {fieldErrors.amount}
              </p>
            )}
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="sub-day-input"
              className="block text-[13px] font-medium text-[var(--label-secondary)]"
            >
              每月扣款日
            </label>
            <input
              ref={dayRef}
              id="sub-day-input"
              type="text"
              inputMode="numeric"
              value={billingDayStr}
              disabled={submitting}
              placeholder="1-31"
              aria-invalid={Boolean(fieldErrors.billingDay)}
              onChange={(e) => {
                setBillingDayStr(e.target.value);
                setFieldErrors((p) => ({ ...p, billingDay: undefined }));
              }}
              className="w-full h-11 px-3.5 rounded-xl bg-[var(--bg-grouped)] border border-[var(--separator)] text-[15px] text-[var(--label-primary)] tabular-nums outline-none focus:border-[var(--accent)] focus:ring-2 focus:ring-[var(--accent-soft)] transition-shadow"
            />
            {fieldErrors.billingDay && (
              <p role="alert" className="m-0 text-[12.5px] text-[var(--tone-expense)]">
                {fieldErrors.billingDay}
              </p>
            )}
          </div>
        </div>

        <div className="space-y-1.5">
          <label
            htmlFor="sub-group-select"
            className="block text-[13px] font-medium text-[var(--label-secondary)]"
          >
            所属分组
          </label>
          <div className="relative">
            <select
              id="sub-group-select"
              value={groupId}
              disabled={submitting}
              onChange={(e) => setGroupId(e.target.value)}
              className="w-full h-11 pl-3.5 pr-9 rounded-xl bg-[var(--bg-grouped)] border border-[var(--separator)] text-[15px] text-[var(--label-primary)] appearance-none outline-none focus:border-[var(--accent)] focus:ring-2 focus:ring-[var(--accent-soft)] transition-shadow"
            >
              <option value="">未分组</option>
              {groups.map((g) => (
                <option key={g.id} value={String(g.id)}>
                  {g.name}
                </option>
              ))}
            </select>
            <ChevronRightIcon
              size={16}
              className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 rotate-90 text-[var(--label-tertiary)]"
            />
          </div>
        </div>

        <div className="space-y-1.5">
          <div className="text-[13px] font-medium text-[var(--label-secondary)]">状态</div>
          <SegmentedControl
            items={[
              { key: 'active', label: '使用中' },
              { key: 'paused', label: '已暂停' },
            ]}
            value={status}
            onChange={(k) => setStatus(k as 'active' | 'paused')}
            disabled={submitting}
            className="w-full"
            ariaLabel="订阅状态"
          />
        </div>

        {submitError && (
          <p
            role="alert"
            className="m-0 rounded-xl px-3.5 py-2.5 bg-[var(--tone-expense-soft)] text-[13px] font-medium text-[var(--tone-expense)]"
          >
            {submitError}
          </p>
        )}
      </form>
    </SheetDialog>
  );
};

interface GroupFormSheetProps {
  state: NonNullable<GroupDialogState>;
  existingGroups: SubscriptionGroup[];
  onClose: () => void;
  onSaved: () => Promise<void>;
  showToast: (type: 'success' | 'error' | 'info', msg: string) => void;
}

const GroupFormSheet: FC<GroupFormSheetProps> = ({
  state,
  existingGroups,
  onClose,
  onSaved,
  showToast,
}) => {
  const isRename = state.mode === 'rename';
  const [name, setName] = useState(isRename ? state.group.name : '');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    const trimmed = name.trim();
    if (!trimmed) {
      setError('请输入分组名称');
      inputRef.current?.focus();
      return;
    }
    const duplicate = existingGroups.some(
      (g) => g.name === trimmed && (!isRename || g.id !== state.group.id)
    );
    if (duplicate) {
      setError('分组名称已存在');
      inputRef.current?.focus();
      return;
    }

    setSubmitting(true);
    setError(null);
    try {
      if (isRename) {
        await api.updateSubscriptionGroup(state.group.id, trimmed, state.group.sort_order);
        showToast('success', '分组已重命名');
      } else {
        const nextOrder =
          existingGroups.reduce((max, g) => Math.max(max, g.sort_order), 0) + 1;
        await api.createSubscriptionGroup(trimmed, nextOrder);
        showToast('success', '分组已创建');
      }
      await onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : '操作失败');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <SheetDialog
      open
      onClose={onClose}
      title={isRename ? '重命名分组' : '新建分组'}
      locked={submitting}
      footer={
        <div className="flex items-center gap-3">
          <Button
            type="button"
            variant="secondary"
            size="lg"
            disabled={submitting}
            onClick={onClose}
            className="min-w-[100px]"
          >
            取消
          </Button>
          <Button
            type="submit"
            form="sub-group-form"
            variant="primary"
            size="lg"
            loading={submitting}
            className="flex-1 min-w-0"
          >
            保存
          </Button>
        </div>
      }
    >
      <form
        id="sub-group-form"
        onSubmit={(e) => void handleSubmit(e)}
        className="px-5 py-4 space-y-3"
        noValidate
      >
        <div className="space-y-1.5">
          <label
            htmlFor="sub-group-name-input"
            className="block text-[13px] font-medium text-[var(--label-secondary)]"
          >
            分组名称
          </label>
          <input
            ref={inputRef}
            id="sub-group-name-input"
            type="text"
            value={name}
            disabled={submitting}
            placeholder="例如 云服务、影音会员"
            aria-invalid={Boolean(error)}
            onChange={(e) => {
              setName(e.target.value);
              setError(null);
            }}
            className="w-full h-11 px-3.5 rounded-xl bg-[var(--bg-grouped)] border border-[var(--separator)] text-[15px] text-[var(--label-primary)] outline-none focus:border-[var(--accent)] focus:ring-2 focus:ring-[var(--accent-soft)] transition-shadow"
          />
          {error && (
            <p role="alert" className="m-0 text-[12.5px] text-[var(--tone-expense)]">
              {error}
            </p>
          )}
        </div>
      </form>
    </SheetDialog>
  );
};
