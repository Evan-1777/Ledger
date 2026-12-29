import { useMemo, useState } from 'react';
import type { FC, FormEvent } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Check,
  FolderPlus,
  MoreHorizontal,
  Pause,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  Trash2,
} from 'lucide-react';
import { Button, SegmentedControl } from '../ui';
import type { SegmentedOption } from '../ui';
import { api } from '../lib/api';
import type {
  BillingCycle,
  Subscription,
  SubscriptionCurrency,
  SubscriptionGroup,
} from '../lib/api';
import { formatMoney } from '../lib/format';
import { lifecycle } from '../native/lifecycle';
import {
  buildSubscriptionSections,
  calendarDayDiff,
  CYCLE_LABELS,
  formatBillingSchedule,
  formatRenewalDate,
  mergeSubsetOrder,
  nextRenewalDate,
  startOfLocalDay,
  summarizeSubscriptions,
  toCnyCents,
} from './subscriptionsUtils';
import type { SubscriptionFilter } from './subscriptionsUtils';
import { useLedger } from '../state/LedgerContext';
import { useAppShell } from '../components/AppShell';
import {
  ConfirmDialog,
  EmptyState,
  ErrorState,
  FittedSheet,
  MobileHeader,
  MoneyText,
  OverflowMenu,
  Skeleton,
} from '../components/primitives';

const CYCLE_OPTIONS: readonly SegmentedOption<BillingCycle>[] = [
  { id: 'weekly', label: '每周' },
  { id: 'monthly', label: '每月' },
  { id: 'quarterly', label: '每季' },
  { id: 'yearly', label: '每年' },
];

const CURRENCY_OPTIONS: readonly SegmentedOption<SubscriptionCurrency>[] = [
  { id: 'CNY', label: 'CNY ¥' },
  { id: 'USD', label: 'USD $' },
];

export const SubscriptionsPage: FC = () => {
  const {
    categories,
    paymentMethods,
    subscriptionGroups,
    subscriptions,
    subscriptionsLoading,
    subscriptionsLoaded,
    subscriptionsError,
    subscriptionsReordering,
    exchangeRate,
    exchangeRateSaving,
    updateExchangeRate,
    syncExchangeRate,
    reorderSubscriptions,
    refreshSubscriptions,
    onSubscriptionsMutated,
    onTransactionMutated,
    showToast,
  } = useLedger();
  const { scrolled } = useAppShell();

  const [filter, setFilter] = useState<SubscriptionFilter>('all');
  const [selectedSub, setSelectedSub] = useState<Subscription | null>(null);
  const [recordingId, setRecordingId] = useState<number | null>(null);

  // Add/Edit Subscription sheet
  const [formOpen, setFormOpen] = useState(false);
  const [editingSub, setEditingSub] = useState<Subscription | null>(null);
  const [name, setName] = useState('');
  const [amountStr, setAmountStr] = useState('');
  const [currency, setCurrency] = useState<SubscriptionCurrency>('CNY');
  const [cycle, setCycle] = useState<BillingCycle>('monthly');
  const [billingDay, setBillingDay] = useState('1');
  const [billingMonth, setBillingMonth] = useState('1');
  const [groupId, setGroupId] = useState<string>('');
  const [status, setStatus] = useState<'active' | 'paused'>('active');
  const [categoryId, setCategoryId] = useState<string>('');
  const [tagId, setTagId] = useState<string>('');
  const [paymentMethodId, setPaymentMethodId] = useState<string>('');
  const [formError, setFormError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  // Group sheet
  const [groupSheetOpen, setGroupSheetOpen] = useState(false);
  const [editingGroup, setEditingGroup] = useState<SubscriptionGroup | null>(null);
  const [groupName, setGroupName] = useState('');
  const [groupSaving, setGroupSaving] = useState(false);

  // Exchange rate sheet
  const [rateOpen, setRateOpen] = useState(false);
  const [rateStr, setRateStr] = useState('');

  // Delete confirmations
  const [deleteSubTarget, setDeleteSubTarget] = useState<Subscription | null>(null);
  const [deleteGroupTarget, setDeleteGroupTarget] = useState<SubscriptionGroup | null>(null);
  const [deleting, setDeleting] = useState(false);

  const now = useMemo(() => new Date(), []);
  const today = useMemo(() => startOfLocalDay(now), [now]);
  const summary = useMemo(
    () => summarizeSubscriptions(subscriptions, now, exchangeRate.usd_cny),
    [subscriptions, now, exchangeRate.usd_cny]
  );
  const sections = useMemo(
    () =>
      buildSubscriptionSections(
        subscriptionGroups,
        subscriptions,
        filter,
        exchangeRate.usd_cny
      ),
    [subscriptionGroups, subscriptions, filter, exchangeRate.usd_cny]
  );

  const activeCount = useMemo(
    () => subscriptions.filter((s) => s.status === 'active').length,
    [subscriptions]
  );
  const pausedCount = subscriptions.length - activeCount;

  const filterOptions: readonly SegmentedOption<SubscriptionFilter>[] = useMemo(
    () => [
      { id: 'all', label: '全部', count: subscriptions.length },
      { id: 'active', label: '使用中', count: activeCount },
      { id: 'paused', label: '已暂停', count: pausedCount },
    ],
    [subscriptions.length, activeCount, pausedCount]
  );

  const expenseCategories = useMemo(
    () => categories.filter((c) => c.type === 'expense'),
    [categories]
  );
  const selectedCatObj = useMemo(
    () => expenseCategories.find((c) => String(c.id) === categoryId) ?? null,
    [expenseCategories, categoryId]
  );

  const openCreateSub = () => {
    setEditingSub(null);
    setName('');
    setAmountStr('');
    setCurrency('CNY');
    setCycle('monthly');
    setBillingDay(String(now.getDate()));
    setBillingMonth(String(now.getMonth() + 1));
    setGroupId(subscriptionGroups[0] ? String(subscriptionGroups[0].id) : '');
    setStatus('active');
    setCategoryId('');
    setTagId('');
    setPaymentMethodId('');
    setFormError('');
    setFormOpen(true);
  };

  const openEditSub = (sub: Subscription) => {
    setEditingSub(sub);
    setName(sub.name);
    setAmountStr((sub.amount_cents / 100).toFixed(2));
    setCurrency(sub.currency);
    setCycle(sub.billing_cycle ?? 'monthly');
    setBillingDay(String(sub.billing_day));
    setBillingMonth(String(sub.billing_month ?? 1));
    setGroupId(sub.group_id !== null ? String(sub.group_id) : '');
    setStatus(sub.status);
    setCategoryId(sub.category_id ? String(sub.category_id) : '');
    setTagId(sub.tag_id ? String(sub.tag_id) : '');
    setPaymentMethodId(sub.payment_method_id ? String(sub.payment_method_id) : '');
    setFormError('');
    setSelectedSub(null);
    setFormOpen(true);
  };

  const handleSaveSub = async (e: FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    const trimmedName = name.trim();
    const amount = Number(amountStr.trim());
    const day = Number(billingDay);
    const monthVal = Number(billingMonth);

    if (!trimmedName) {
      setFormError('请输入订阅名称');
      return;
    }
    if (!Number.isFinite(amount) || amount <= 0) {
      setFormError('请输入大于 0 的金额');
      return;
    }
    const maxDay = cycle === 'weekly' ? 7 : 31;
    if (!Number.isInteger(day) || day < 1 || day > maxDay) {
      setFormError(cycle === 'weekly' ? '扣款日为周一(1)至周日(7)' : '扣款日需在 1 至 31 之间');
      return;
    }

    setSubmitting(true);
    setFormError('');
    try {
      const payload = {
        name: trimmedName,
        group_id: groupId ? Number(groupId) : null,
        amount: Math.round(amount * 100) / 100,
        currency,
        billing_cycle: cycle,
        billing_day: day,
        billing_month: cycle === 'yearly' || cycle === 'quarterly' ? monthVal : null,
        status,
        category_id: categoryId ? Number(categoryId) : null,
        tag_id: tagId ? Number(tagId) : null,
        payment_method_id: paymentMethodId ? Number(paymentMethodId) : null,
      };
      if (editingSub) {
        await api.updateSubscription(editingSub.id, payload);
        showToast('success', '订阅已更新');
      } else {
        await api.createSubscription(payload);
        if (filter !== 'all' && filter !== status) {
          setFilter('all');
        }
        showToast('success', '订阅已添加');
      }
      await onSubscriptionsMutated();
      setFormOpen(false);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : '保存订阅失败');
    } finally {
      setSubmitting(false);
    }
  };

  const handleTogglePause = async (sub: Subscription) => {
    const nextStatus = sub.status === 'active' ? 'paused' : 'active';
    try {
      const updated = await api.updateSubscription(sub.id, {
        name: sub.name,
        group_id: sub.group_id,
        amount: sub.amount_cents / 100,
        currency: sub.currency,
        billing_cycle: sub.billing_cycle ?? 'monthly',
        billing_day: sub.billing_day,
        billing_month: sub.billing_month ?? null,
        status: nextStatus,
        category_id: sub.category_id ?? null,
        tag_id: sub.tag_id ?? null,
        payment_method_id: sub.payment_method_id ?? null,
      });
      setSelectedSub(updated);
      lifecycle.impactLight();
      showToast('success', nextStatus === 'paused' ? '已暂停订阅' : '已恢复订阅');
      await onSubscriptionsMutated();
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : '更新状态失败');
    }
  };

  const handleRecordNow = async (sub: Subscription) => {
    if (recordingId !== null) return;
    setRecordingId(sub.id);
    try {
      await api.recordSubscription(sub.id);
      lifecycle.impactLight();
      showToast('success', `「${sub.name}」已入账`);
      await Promise.all([onSubscriptionsMutated(), onTransactionMutated()]);
      setSelectedSub(null);
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : '一键入账失败');
    } finally {
      setRecordingId(null);
    }
  };

  const handleMoveInGroup = async (sub: Subscription, direction: -1 | 1) => {
    const section = sections.find((s) => (s.group?.id ?? null) === sub.group_id);
    if (!section) return;
    const visibleIds = section.items.map((i) => i.id);
    const idx = visibleIds.indexOf(sub.id);
    const targetIdx = idx + direction;
    if (idx < 0 || targetIdx < 0 || targetIdx >= visibleIds.length) return;
    const nextVisible = [...visibleIds];
    [nextVisible[idx], nextVisible[targetIdx]] = [nextVisible[targetIdx], nextVisible[idx]];
    const merged = mergeSubsetOrder(section.allIds, visibleIds, nextVisible);
    await reorderSubscriptions(sub.group_id, merged);
    lifecycle.impactLight();
  };

  const handleSaveGroup = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = groupName.trim();
    if (!trimmed) {
      showToast('error', '请输入分组名称');
      return;
    }
    setGroupSaving(true);
    try {
      if (editingGroup) {
        await api.updateSubscriptionGroup(editingGroup.id, trimmed, editingGroup.sort_order);
        showToast('success', '分组已重命名');
      } else {
        await api.createSubscriptionGroup(trimmed, subscriptionGroups.length + 1);
        showToast('success', '分组已新建');
      }
      await onSubscriptionsMutated();
      setGroupSheetOpen(false);
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : '保存分组失败');
    } finally {
      setGroupSaving(false);
    }
  };

  const handleDeleteSubConfirm = async () => {
    if (!deleteSubTarget || deleting) return;
    setDeleting(true);
    try {
      await api.deleteSubscription(deleteSubTarget.id);
      showToast('success', `已删除「${deleteSubTarget.name}」`);
      setDeleteSubTarget(null);
      setSelectedSub(null);
      await onSubscriptionsMutated();
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : '删除失败');
    } finally {
      setDeleting(false);
    }
  };

  const handleDeleteGroupConfirm = async () => {
    if (!deleteGroupTarget || deleting) return;
    setDeleting(true);
    try {
      await api.deleteSubscriptionGroup(deleteGroupTarget.id);
      showToast('success', `已删除分组「${deleteGroupTarget.name}」`);
      setDeleteGroupTarget(null);
      await onSubscriptionsMutated();
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : '删除分组失败');
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="mobile-dock-clearance">
      <MobileHeader
        title="订阅"
        scrolled={scrolled}
        actions={
          <>
            <Button variant="solid" size="sm" onClick={openCreateSub}>
              <Plus size={14} strokeWidth={2} aria-hidden="true" />
              添加
            </Button>
            <OverflowMenu
              trigger={
                <Button variant="ghost" size="sm" iconOnly aria-label="订阅更多操作">
                  <MoreHorizontal size={17} strokeWidth={1.65} aria-hidden="true" />
                </Button>
              }
              groups={[
                {
                  items: [
                    {
                      id: 'new-group',
                      label: '新建分组',
                      icon: <FolderPlus size={15} />,
                      onSelect: () => {
                        setEditingGroup(null);
                        setGroupName('');
                        setGroupSheetOpen(true);
                      },
                    },
                    {
                      id: 'rate',
                      label: `美元汇率 (${exchangeRate.usd_cny.toFixed(2)})`,
                      icon: <RefreshCw size={15} />,
                      onSelect: () => {
                        setRateStr(exchangeRate.usd_cny.toFixed(4));
                        setRateOpen(true);
                      },
                    },
                  ],
                },
              ]}
            />
          </>
        }
      />

      <div className="flex flex-col gap-3.5 px-4 pt-1">
        {/* Sculpted Recurring Summary Card */}
        <section aria-label="订阅概览" className="bento-card p-5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[12.5px] font-medium text-[var(--ui-text-muted)]">月度预估</span>
            {summary.hasActiveUsd && (
              <span className="text-[11.5px] tabular-nums text-[var(--ui-text-quaternary)]">
                $1 = ¥{exchangeRate.usd_cny.toFixed(2)}
              </span>
            )}
          </div>

          <div className="mt-1">
            <MoneyText
              value={formatMoney(summary.monthlyCents / 100, { sign: 'none' })}
              size="hero"
              className="text-[var(--ui-text-primary)]"
            />
          </div>

          <div className="mt-4 grid grid-cols-2 gap-2.5">
            <div className="rounded-[13px] bg-[var(--card-inset-bg)] px-3.5 py-2.5">
              <div className="text-[11px] text-[var(--ui-text-muted)]">年化支出</div>
              <div className="mt-0.5 truncate">
                <MoneyText
                  value={formatMoney(summary.annualCents / 100, { sign: 'none' })}
                  size="md"
                  className="text-[var(--ui-text-primary)]"
                />
              </div>
            </div>
            <div className="rounded-[13px] bg-[var(--card-inset-bg)] px-3.5 py-2.5">
              <div className="text-[11px] text-[var(--ui-text-muted)]">未来 7 天到期</div>
              <div className="mt-0.5 truncate">
                {summary.upcomingCount > 0 ? (
                  <span className="text-[14px] font-medium tabular-nums text-[var(--ui-status-warning-fg)]">
                    {summary.upcomingCount} 项 · {formatMoney(summary.upcomingCents / 100, { sign: 'none' })}
                  </span>
                ) : (
                  <span className="text-[13.5px] font-medium text-[var(--ui-text-muted)]">
                    暂无待扣款
                  </span>
                )}
              </div>
            </div>
          </div>
        </section>

        {/* Filter Segmented Control */}
        <SegmentedControl
          ariaLabel="订阅状态筛选"
          options={filterOptions}
          value={filter}
          onValueChange={(next) => {
            lifecycle.impactLight();
            setFilter(next);
          }}
          pageLevel
          size="sm"
        />

        {/* Grouped Subscription Cards */}
        {!subscriptionsLoaded && subscriptionsLoading ? (
          <div className="flex flex-col gap-3">
            <Skeleton className="h-28 w-full rounded-[20px]" />
            <Skeleton className="h-28 w-full rounded-[20px]" />
          </div>
        ) : subscriptionsError && subscriptions.length === 0 ? (
          <ErrorState message={subscriptionsError} onRetry={() => void refreshSubscriptions()} />
        ) : sections.length === 0 ? (
          <EmptyState
            title={subscriptions.length === 0 ? '还没有固定订阅' : '当前筛选下无订阅'}
            action={
              subscriptions.length === 0 ? (
                <Button variant="solid" size="sm" onClick={openCreateSub}>
                  添加第一个订阅
                </Button>
              ) : (
                <Button variant="subtle" size="sm" onClick={() => setFilter('all')}>
                  查看全部
                </Button>
              )
            }
          />
        ) : (
          <div className="flex flex-col gap-3.5">
            {sections.map((section) => {
              const countText =
                filter === 'active'
                  ? `${section.items.length} 项使用中`
                  : filter === 'paused'
                    ? `${section.items.length} 项已暂停`
                    : `共 ${section.totalCount} 项`;
              const showSubtotal = filter !== 'paused' && section.monthlyCents > 0;

              return (
                <section key={section.key} aria-label={section.name} className="bento-card">
                  <div className="flex items-center justify-between gap-2 px-4 py-2.5 hairline-b">
                    <div className="flex items-baseline gap-2 min-w-0">
                      <h2 className="m-0 truncate text-[13px] font-medium text-[var(--ui-text-primary)]">
                        {section.name}
                      </h2>
                      <span className="shrink-0 text-[11.5px] text-[var(--ui-text-quaternary)] tabular-nums">
                        {countText}
                      </span>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <span className="text-[12px] tabular-nums text-[var(--ui-text-muted)]">
                        {showSubtotal
                          ? `${formatMoney(section.monthlyCents / 100, { sign: 'none' })}/月`
                          : '—'}
                      </span>
                      {section.group && (
                        <OverflowMenu
                          trigger={
                            <Button
                              variant="ghost"
                              size="xs"
                              iconOnly
                              aria-label={`分组操作：${section.name}`}
                            >
                              <MoreHorizontal size={14} aria-hidden="true" />
                            </Button>
                          }
                          groups={[
                            {
                              items: [
                                {
                                  id: 'rename',
                                  label: '重命名分组',
                                  icon: <Pencil size={14} />,
                                  onSelect: () => {
                                    setEditingGroup(section.group);
                                    setGroupName(section.group!.name);
                                    setGroupSheetOpen(true);
                                  },
                                },
                                {
                                  id: 'delete',
                                  label: '删除分组',
                                  icon: <Trash2 size={14} />,
                                  tone: 'danger',
                                  onSelect: () => setDeleteGroupTarget(section.group),
                                },
                              ],
                            },
                          ]}
                        />
                      )}
                    </div>
                  </div>

                  {section.items.length === 0 ? (
                    <div className="px-4 py-3.5 text-[13px] text-[var(--ui-text-muted)]">
                      此分组暂无订阅
                    </div>
                  ) : (
                    <div>
                      {section.items.map((sub) => {
                        const cycleVal = sub.billing_cycle ?? 'monthly';
                        const nextDate = nextRenewalDate(
                          sub.billing_day,
                          now,
                          cycleVal,
                          sub.billing_month
                        );
                        const daysUntil = calendarDayDiff(today, nextDate);
                        const isPaused = sub.status === 'paused';
                        const isSoon = !isPaused && daysUntil >= 0 && daysUntil <= 6;
                        const cnyCents = toCnyCents(
                          sub.amount_cents,
                          sub.currency,
                          exchangeRate.usd_cny
                        );
                        const weekDays = ['一', '二', '三', '四', '五', '六', '日'];
                        const badgeTop =
                          cycleVal === 'weekly'
                            ? '周'
                            : cycleVal === 'yearly' && sub.billing_month
                              ? `${sub.billing_month}月`
                              : '每月';
                        const badgeNum =
                          cycleVal === 'weekly'
                            ? weekDays[(sub.billing_day - 1) % 7] ?? String(sub.billing_day)
                            : String(sub.billing_day);

                        return (
                          <div
                            key={sub.id}
                            className="list-row-divider flex items-center gap-2.5 px-4 py-3"
                          >
                            <button
                              type="button"
                              onClick={() => setSelectedSub(sub)}
                              className="flex min-w-0 flex-1 items-center gap-3 text-left"
                            >
                              {/* Crisp Calendar Renewal Day Badge */}
                              <span
                                aria-hidden="true"
                                className="inline-flex h-10 w-10 shrink-0 flex-col items-center justify-center rounded-[11px] tabular-nums"
                                style={{
                                  background: isPaused
                                    ? 'var(--card-inset-bg)'
                                    : isSoon
                                      ? 'var(--ui-status-warning-bg)'
                                      : 'color-mix(in oklch, var(--ui-identity-lagoon) 11%, transparent)',
                                  color: isPaused
                                    ? 'var(--ui-text-quaternary)'
                                    : isSoon
                                      ? 'var(--ui-status-warning-fg)'
                                      : 'var(--ui-identity-lagoon)',
                                }}
                              >
                                <span className="text-[9px] font-medium leading-none opacity-80">
                                  {badgeTop}
                                </span>
                                <span className="mt-0.5 text-[14px] font-semibold leading-none">
                                  {badgeNum}
                                </span>
                              </span>

                              <div className="min-w-0 flex-1">
                                <div className="flex items-center gap-1.5">
                                  <span
                                    className="truncate text-[15px] font-medium leading-5"
                                    style={{
                                      color: isPaused
                                        ? 'var(--ui-text-muted)'
                                        : 'var(--ui-text-primary)',
                                    }}
                                  >
                                    {sub.name}
                                  </span>
                                  {isPaused && <span className="soft-tag">已暂停</span>}
                                  {isSoon && (
                                    <span className="soft-tag" data-tone="warning">
                                      {daysUntil === 0 ? '今天' : `${daysUntil}天后`}
                                    </span>
                                  )}
                                </div>
                                <div className="mt-0.5 truncate text-[12px] leading-4 text-[var(--ui-text-muted)]">
                                  {isPaused
                                    ? formatBillingSchedule(sub)
                                    : `下次 ${formatRenewalDate(nextDate)}`}
                                  {sub.currency === 'USD' &&
                                    ` · ≈${formatMoney(cnyCents / 100, { sign: 'none' })}`}
                                </div>
                              </div>
                              <div className="shrink-0 text-right tabular-nums">
                                <MoneyText
                                  value={formatMoney(sub.amount_cents / 100, {
                                    sign: 'none',
                                    currency: sub.currency,
                                  })}
                                  size="md"
                                  className={
                                    isPaused
                                      ? 'text-[var(--ui-text-muted)]'
                                      : 'text-[var(--ui-text-primary)]'
                                  }
                                />
                                <div className="text-[11px] leading-4 text-[var(--ui-text-quaternary)]">
                                  {CYCLE_LABELS[cycleVal]}
                                </div>
                              </div>
                            </button>

                            {!isPaused && (
                              <button
                                type="button"
                                disabled={recordingId === sub.id}
                                aria-label={`入账 ${sub.name}`}
                                onClick={() => void handleRecordNow(sub)}
                                className="chip-pill shrink-0 !min-h-[28px] !px-2.5 !text-[12px] disabled:opacity-50"
                              >
                                {recordingId === sub.id ? '处理中' : '入账'}
                              </button>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </section>
              );
            })}
          </div>
        )}
      </div>

      {/* Subscription Detail & Action Sheet */}
      <FittedSheet
        open={selectedSub !== null}
        onClose={() => setSelectedSub(null)}
        title={selectedSub?.name ?? '订阅详情'}
      >
        {selectedSub && (
          <div className="flex flex-col gap-4 pb-2">
            <div className="surface-group divide-y divide-[var(--ui-border-hairline)] text-[14px]">
              <div className="flex justify-between px-4 py-2.5">
                <span className="text-[var(--ui-text-muted)]">周期与金额</span>
                <span className="font-medium tabular-nums">
                  {CYCLE_LABELS[selectedSub.billing_cycle ?? 'monthly']}{' '}
                  {formatMoney(selectedSub.amount_cents / 100, {
                    sign: 'none',
                    currency: selectedSub.currency,
                  })}
                </span>
              </div>
              <div className="flex justify-between px-4 py-2.5">
                <span className="text-[var(--ui-text-muted)]">扣款日</span>
                <span className="font-medium">{formatBillingSchedule(selectedSub)}</span>
              </div>
              <div className="flex justify-between px-4 py-2.5">
                <span className="text-[var(--ui-text-muted)]">状态</span>
                <span className="font-medium">
                  {selectedSub.status === 'active' ? '使用中' : '已暂停'}
                </span>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2">
              {selectedSub.status === 'active' && (
                <Button
                  variant="solid"
                  size="md"
                  loading={recordingId === selectedSub.id}
                  onClick={() => void handleRecordNow(selectedSub)}
                >
                  <Check size={15} aria-hidden="true" />
                  立即入账
                </Button>
              )}
              <Button variant="subtle" size="md" onClick={() => openEditSub(selectedSub)}>
                <Pencil size={15} aria-hidden="true" />
                编辑
              </Button>
              <Button
                variant="subtle"
                size="md"
                onClick={() => void handleTogglePause(selectedSub)}
              >
                {selectedSub.status === 'active' ? (
                  <>
                    <Pause size={15} aria-hidden="true" />
                    暂停订阅
                  </>
                ) : (
                  <>
                    <Play size={15} aria-hidden="true" />
                    恢复订阅
                  </>
                )}
              </Button>
              <div className="flex gap-1.5">
                <Button
                  variant="subtle"
                  size="md"
                  disabled={subscriptionsReordering}
                  aria-label="上移排序"
                  onClick={() => void handleMoveInGroup(selectedSub, -1)}
                  className="flex-1"
                >
                  <ArrowUp size={15} aria-hidden="true" />
                </Button>
                <Button
                  variant="subtle"
                  size="md"
                  disabled={subscriptionsReordering}
                  aria-label="下移排序"
                  onClick={() => void handleMoveInGroup(selectedSub, 1)}
                  className="flex-1"
                >
                  <ArrowDown size={15} aria-hidden="true" />
                </Button>
              </div>
              <Button
                variant="danger"
                size="md"
                onClick={() => setDeleteSubTarget(selectedSub)}
                className="col-span-2"
              >
                <Trash2 size={15} aria-hidden="true" />
                删除订阅
              </Button>
            </div>
          </div>
        )}
      </FittedSheet>

      {/* Add / Edit Subscription Sheet */}
      <FittedSheet
        open={formOpen}
        onClose={() => setFormOpen(false)}
        title={editingSub ? '编辑订阅' : '添加订阅'}
        locked={submitting}
      >
        <form onSubmit={(e) => void handleSaveSub(e)} className="flex flex-col gap-3.5 pb-2" noValidate>
          <div className="flex flex-col gap-1">
            <label className="text-[12px] font-medium text-[var(--ui-text-muted)]">名称</label>
            <input
              type="text"
              placeholder="例如 iCloud+、Spotify"
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="mobile-input"
            />
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <div className="flex flex-col gap-1">
              <label className="text-[12px] font-medium text-[var(--ui-text-muted)]">金额</label>
              <input
                type="text"
                inputMode="decimal"
                placeholder="0.00"
                value={amountStr}
                onChange={(e) => setAmountStr(e.target.value.replace(/[^\d.]/g, ''))}
                className="mobile-input tabular-nums"
              />
            </div>
            <div className="flex flex-col gap-1">
              <label className="text-[12px] font-medium text-[var(--ui-text-muted)]">币种</label>
              <SegmentedControl
                ariaLabel="币种"
                options={CURRENCY_OPTIONS}
                value={currency}
                onValueChange={setCurrency}
                size="sm"
              />
            </div>
          </div>

          <div className="flex flex-col gap-1">
            <span className="text-[12px] font-medium text-[var(--ui-text-muted)]">扣款周期</span>
            <SegmentedControl
              ariaLabel="扣款周期"
              options={CYCLE_OPTIONS}
              value={cycle}
              onValueChange={setCycle}
              pageLevel
              size="sm"
            />
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            {(cycle === 'yearly' || cycle === 'quarterly') && (
              <div className="flex flex-col gap-1">
                <label className="text-[12px] font-medium text-[var(--ui-text-muted)]">
                  {cycle === 'yearly' ? '月份 (1–12)' : '季内第几月 (1–3)'}
                </label>
                <input
                  type="number"
                  min={1}
                  max={cycle === 'yearly' ? 12 : 3}
                  value={billingMonth}
                  onChange={(e) => setBillingMonth(e.target.value)}
                  className="mobile-input tabular-nums"
                />
              </div>
            )}
            <div className="flex flex-col gap-1">
              <label className="text-[12px] font-medium text-[var(--ui-text-muted)]">
                {cycle === 'weekly' ? '星期 (1–7)' : '扣款日 (1–31)'}
              </label>
              <input
                type="number"
                min={1}
                max={cycle === 'weekly' ? 7 : 31}
                value={billingDay}
                onChange={(e) => setBillingDay(e.target.value)}
                className="mobile-input tabular-nums"
              />
            </div>
            <div className="flex flex-col gap-1">
              <label className="text-[12px] font-medium text-[var(--ui-text-muted)]">分组</label>
              <select
                value={groupId}
                onChange={(e) => setGroupId(e.target.value)}
                className="mobile-select"
              >
                <option value="">未分组</option>
                {subscriptionGroups.map((g) => (
                  <option key={g.id} value={String(g.id)}>
                    {g.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Optional auto-record defaults */}
          <div className="grid grid-cols-2 gap-2.5">
            <div className="flex flex-col gap-1">
              <label className="text-[12px] font-medium text-[var(--ui-text-muted)]">
                入账分类（选填）
              </label>
              <select
                value={categoryId}
                onChange={(e) => {
                  const next = e.target.value;
                  setCategoryId(next);
                  const cat = expenseCategories.find((c) => String(c.id) === next);
                  setTagId(cat?.tags?.[0] ? String(cat.tags[0].id) : '');
                }}
                className="mobile-select"
              >
                <option value="">默认</option>
                {expenseCategories.map((c) => (
                  <option key={c.id} value={String(c.id)}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex flex-col gap-1">
              <label className="text-[12px] font-medium text-[var(--ui-text-muted)]">
                入账账户（选填）
              </label>
              <select
                value={paymentMethodId}
                onChange={(e) => setPaymentMethodId(e.target.value)}
                className="mobile-select"
              >
                <option value="">默认</option>
                {paymentMethods.map((pm) => (
                  <option key={pm.id} value={String(pm.id)}>
                    {pm.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {selectedCatObj && selectedCatObj.tags.length > 0 && (
            <div className="flex flex-col gap-1">
              <label className="text-[12px] font-medium text-[var(--ui-text-muted)]">入账标签</label>
              <select
                value={tagId}
                onChange={(e) => setTagId(e.target.value)}
                className="mobile-select"
              >
                {selectedCatObj.tags.map((t) => (
                  <option key={t.id} value={String(t.id)}>
                    {t.name}
                  </option>
                ))}
              </select>
            </div>
          )}

          {formError && (
            <p role="alert" className="m-0 text-[12px] text-[var(--ui-status-danger-fg)]">
              {formError}
            </p>
          )}

          <div className="flex justify-end gap-2 pt-2 hairline-t">
            <Button type="button" variant="subtle" size="md" onClick={() => setFormOpen(false)}>
              取消
            </Button>
            <Button type="submit" variant="solid" size="md" loading={submitting}>
              保存
            </Button>
          </div>
        </form>
      </FittedSheet>

      {/* Group Create / Rename Sheet */}
      <FittedSheet
        open={groupSheetOpen}
        onClose={() => setGroupSheetOpen(false)}
        title={editingGroup ? '重命名分组' : '新建分组'}
        locked={groupSaving}
      >
        <form onSubmit={(e) => void handleSaveGroup(e)} className="flex flex-col gap-4 pb-2">
          <input
            type="text"
            placeholder="分组名称，如「数字服务」"
            value={groupName}
            onChange={(e) => setGroupName(e.target.value)}
            className="mobile-input"
          />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="subtle" size="md" onClick={() => setGroupSheetOpen(false)}>
              取消
            </Button>
            <Button type="submit" variant="solid" size="md" loading={groupSaving}>
              保存
            </Button>
          </div>
        </form>
      </FittedSheet>

      {/* Exchange Rate Sheet */}
      <FittedSheet
        open={rateOpen}
        onClose={() => setRateOpen(false)}
        title="美元兑人民币汇率"
        locked={exchangeRateSaving}
      >
        <div className="flex flex-col gap-4 pb-2">
          <div className="flex items-center gap-2">
            <span className="text-[14px] text-[var(--ui-text-secondary)]">1 USD = ¥</span>
            <input
              type="text"
              inputMode="decimal"
              value={rateStr}
              onChange={(e) => setRateStr(e.target.value.replace(/[^\d.]/g, ''))}
              className="mobile-input flex-1 tabular-nums"
            />
          </div>
          <div className="flex items-center justify-between gap-2">
            <Button
              variant="subtle"
              size="sm"
              loading={exchangeRateSaving}
              onClick={async () => {
                const ok = await syncExchangeRate();
                if (ok) setRateOpen(false);
              }}
            >
              <RefreshCw size={14} aria-hidden="true" />
              在线同步
            </Button>
            <Button
              variant="solid"
              size="md"
              loading={exchangeRateSaving}
              onClick={async () => {
                const n = Number(rateStr);
                if (!Number.isFinite(n) || n < 1 || n > 100) {
                  showToast('error', '汇率需在 1 至 100 之间');
                  return;
                }
                const ok = await updateExchangeRate(n);
                if (ok) setRateOpen(false);
              }}
            >
              保存
            </Button>
          </div>
        </div>
      </FittedSheet>

      <ConfirmDialog
        open={deleteSubTarget !== null}
        title="删除订阅"
        description={
          deleteSubTarget ? `永久删除订阅「${deleteSubTarget.name}」？此操作不可撤销。` : ''
        }
        confirmLabel="删除"
        danger
        busy={deleting}
        onConfirm={() => void handleDeleteSubConfirm()}
        onClose={() => setDeleteSubTarget(null)}
      />

      <ConfirmDialog
        open={deleteGroupTarget !== null}
        title="删除分组"
        description={
          deleteGroupTarget
            ? `删除分组「${deleteGroupTarget.name}」？组内订阅将移至「未分组」。`
            : ''
        }
        confirmLabel="删除"
        danger
        busy={deleting}
        onConfirm={() => void handleDeleteGroupConfirm()}
        onClose={() => setDeleteGroupTarget(null)}
      />
    </div>
  );
};
