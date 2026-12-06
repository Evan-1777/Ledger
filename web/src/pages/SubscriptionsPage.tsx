import { useMemo, useRef, useState } from 'react';
import type { FC, FormEvent } from 'react';
import { api } from '../lib/api';
import type { Subscription, SubscriptionGroup } from '../lib/api';
import { formatMoney } from '../lib/format';
import {
  buildSubscriptionSections,
  formatRenewalDate,
  nextRenewalDate,
  summarizeSubscriptions,
} from './subscriptionsUtils';
import type { SubscriptionFilter } from './subscriptionsUtils';
import { useLedger } from '../state/LedgerContext';
import {
  Badge,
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

export const SubscriptionsPage: FC = () => {
  const ledger = useLedger();
  const {
    subscriptionGroups,
    subscriptions,
    subscriptionsLoading,
    subscriptionsLoaded,
    subscriptionsError,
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

  const now = useMemo(() => new Date(), [subscriptions, subscriptionGroups, filter]);

  const orderedGroups = useMemo(
    () =>
      [...subscriptionGroups].sort((a, b) => a.sort_order - b.sort_order || a.id - b.id),
    [subscriptionGroups]
  );

  const summary = useMemo(
    () => summarizeSubscriptions(subscriptions, now),
    [subscriptions, now]
  );

  const sections = useMemo(
    () => buildSubscriptionSections(orderedGroups, subscriptions, filter, now),
    [orderedGroups, subscriptions, filter, now]
  );

  // Stacked distribution across all groups (active monthly cents)
  const distributionSegments = useMemo(() => {
    const allSections = buildSubscriptionSections(orderedGroups, subscriptions, 'all', now);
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
  }, [orderedGroups, subscriptions, now]);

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
              <div className="text-[12.5px] font-medium text-[var(--label-secondary)]">
                本月固定支出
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
                    <span key={seg.key} className="inline-flex items-center gap-1.5">
                      <span
                        aria-hidden="true"
                        style={{ backgroundColor: seg.color }}
                        className="w-2 h-2 rounded-full flex-shrink-0"
                      />
                      <span>{seg.name}</span>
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

                <GroupedCard className="divide-y divide-[var(--separator)]">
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
                    section.items.map((sub) => {
                      const paused = sub.status === 'paused';
                      const busy = togglingIds.has(sub.id);
                      const renewal = formatRenewalDate(nextRenewalDate(sub.billing_day, now));

                      return (
                        <div
                          key={sub.id}
                          className={`flex items-center justify-between gap-2 sm:gap-3 px-3 sm:px-4 py-3 first:rounded-t-2xl last:rounded-b-2xl transition-opacity ${
                            paused ? 'opacity-60' : ''
                          }`}
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-2 min-w-0">
                              <span className="text-[15px] font-medium text-[var(--label-primary)] truncate">
                                {sub.name}
                              </span>
                              {paused && <Badge tone="neutral">已暂停</Badge>}
                            </div>
                            <div className="mt-0.5 text-[12.5px] text-[var(--label-secondary)] tabular-nums truncate">
                              {paused ? (
                                `每月${sub.billing_day}日扣款 · 已暂停`
                              ) : (
                                <>
                                  下次 <span className="whitespace-nowrap">{renewal}</span> ·{' '}
                                  <span className="whitespace-nowrap">每月{sub.billing_day}日</span>
                                </>
                              )}
                            </div>
                          </div>

                          <div className="flex items-center gap-1.5 sm:gap-2 flex-shrink-0">
                            <div className="text-right tabular-nums">
                              <div className="text-[15px] font-semibold text-[var(--label-primary)]">
                                {formatMoney(sub.amount_cents / 100, { sign: 'none' })}
                              </div>
                              <div className="text-[11px] text-[var(--label-tertiary)]">/月</div>
                            </div>

                            <Button
                              variant="secondary"
                              size="sm"
                              disabled={busy}
                              onClick={() => void handleToggleStatus(sub)}
                              className="px-2.5 min-h-[36px] text-[12.5px]"
                            >
                              {paused ? '恢复' : '暂停'}
                            </Button>

                            <OverflowMenu
                              label={`订阅操作：${sub.name}`}
                              size={36}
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
  onClose: () => void;
  onSaved: (status: 'active' | 'paused') => Promise<void>;
  showToast: (type: 'success' | 'error' | 'info', msg: string) => void;
}

const SubscriptionFormSheet: FC<SubscriptionFormSheetProps> = ({
  state,
  groups,
  onClose,
  onSaved,
  showToast,
}) => {
  const isEdit = state.mode === 'edit';
  const [name, setName] = useState(isEdit ? state.sub.name : '');
  const [amountStr, setAmountStr] = useState(
    isEdit ? String(state.sub.amount_cents / 100) : ''
  );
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

    const parsedAmount = Number(amountStr.trim());
    if (!amountStr.trim() || !Number.isFinite(parsedAmount) || parsedAmount < 0.01 || parsedAmount > 1_000_000) {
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

        <div className="grid grid-cols-2 gap-3">
          <div className="space-y-1.5">
            <label
              htmlFor="sub-amount-input"
              className="block text-[13px] font-medium text-[var(--label-secondary)]"
            >
              月费用 (¥)
            </label>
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
              className="w-full h-11 px-3.5 rounded-xl bg-[var(--bg-grouped)] border border-[var(--separator)] text-[15px] text-[var(--label-primary)] tabular-nums outline-none focus:border-[var(--accent)] focus:ring-2 focus:ring-[var(--accent-soft)] transition-shadow"
            />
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
