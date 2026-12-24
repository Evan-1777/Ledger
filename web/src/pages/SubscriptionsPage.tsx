import { useEffect, useMemo, useRef, useState } from 'react';
import type { FC } from 'react';
import { api } from '../lib/api';
import { useAppShell } from '../components/AppShell';
import type {
  BillingCycle,
  Subscription,
  SubscriptionCurrency,
  SubscriptionGroup,
} from '../lib/api';
import { formatMoney } from '../lib/format';
import { donutColor } from '../lib/palette';
import {
  ChevronDownIcon,
  ChevronUpIcon,
  EditIcon,
  FolderPlusIcon,
  GripIcon,
  PauseIcon,
  PlayIcon,
  PlusIcon,
  ReceiptIcon,
  SubscriptionsIcon,
  TrashIcon,
} from '../components/Icons';
import {
  Badge,
  Button,
  CapsuleTabs,
  ConfirmDialog,
  EmptyState,
  ErrorState,
  GroupedCard,
  HeroBand,
  IconButton,
  OverflowMenu,
  PageHeader,
  SelectField,
  SheetDialog,
  Skeleton,
} from '../components/primitives';
import { useLedger } from '../state/LedgerContext';
import { parsePositiveAmount } from './recordRules';
import {
  CYCLE_LABELS,
  buildSubscriptionSections,
  formatBillingSchedule,
  formatRenewalDate,
  mergeSubsetOrder,
  nextRenewalDate,
  summarizeSubscriptions,
  toCnyCents,
} from './subscriptionsUtils';
import type { SubscriptionFilter } from './subscriptionsUtils';

const CYCLE_OPTIONS: Array<{ value: BillingCycle; label: string }> = [
  { value: 'weekly', label: '每周' },
  { value: 'monthly', label: '每月' },
  { value: 'quarterly', label: '每季' },
  { value: 'yearly', label: '每年' },
];

const WEEKDAY_OPTIONS = [
  { value: 1, label: '周一' },
  { value: 2, label: '周二' },
  { value: 3, label: '周三' },
  { value: 4, label: '周四' },
  { value: 5, label: '周五' },
  { value: 6, label: '周六' },
  { value: 7, label: '周日' },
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
    reorderSubscriptions,
    refreshSubscriptions,
    onSubscriptionsMutated,
    onTransactionMutated,
    showToast,
  } = useLedger();

  const { isMobile, setMobilePrimaryAction } = useAppShell();
  const [filter, setFilter] = useState<SubscriptionFilter>('all');

  // Subscription Form State
  const [subSheetOpen, setSubSheetOpen] = useState(false);
  const [editingSub, setEditingSub] = useState<Subscription | null>(null);
  const [subName, setSubName] = useState('');
  const [subAmount, setSubAmount] = useState('');
  const [subCurrency, setSubCurrency] = useState<SubscriptionCurrency>('CNY');
  const [subCycle, setSubCycle] = useState<BillingCycle>('monthly');
  const [subBillingDay, setSubBillingDay] = useState('1');
  const [subBillingMonth, setSubBillingMonth] = useState('1');
  const [subGroupId, setSubGroupId] = useState<string>('');
  const [subCatId, setSubCatId] = useState<string>('');
  const [subTagId, setSubTagId] = useState<string>('');
  const [subPmId, setSubPmId] = useState<string>('');
  const [subErrors, setSubErrors] = useState<Record<string, string>>({});
  const [subBusy, setSubBusy] = useState(false);

  // Group Form State
  const [groupSheetOpen, setGroupSheetOpen] = useState(false);
  const [editingGroup, setEditingGroup] = useState<SubscriptionGroup | null>(null);
  const [groupName, setGroupName] = useState('');
  const [groupError, setGroupError] = useState('');
  const [groupBusy, setGroupBusy] = useState(false);

  // One-click Record-to-Stream Sheet (P2)
  const [recordTarget, setRecordTarget] = useState<Subscription | null>(null);
  const [recCatId, setRecCatId] = useState<string>('');
  const [recTagId, setRecTagId] = useState<string>('');
  const [recPmId, setRecPmId] = useState<string>('');
  const [recDesc, setRecDesc] = useState('');
  const [recBusy, setRecBusy] = useState(false);

  // Delete Confirmations
  const [deleteSubTarget, setDeleteSubTarget] = useState<Subscription | null>(null);
  const [deleteGroupTarget, setDeleteGroupTarget] = useState<SubscriptionGroup | null>(null);
  const [deleting, setDeleting] = useState(false);

  // Drag reorder state
  const [dragging, setDragging] = useState<{ groupId: number | null; id: number } | null>(null);

  const now = useMemo(() => new Date(), []);
  const summary = useMemo(
    () => summarizeSubscriptions(subscriptions, now, exchangeRate.usd_cny),
    [subscriptions, now, exchangeRate.usd_cny]
  );
  const sections = useMemo(
    () => buildSubscriptionSections(subscriptionGroups, subscriptions, filter, exchangeRate.usd_cny),
    [subscriptionGroups, subscriptions, filter, exchangeRate.usd_cny]
  );

  const expenseCategories = useMemo(
    () => categories.filter((c) => c.type === 'expense' && c.tags.length > 0),
    [categories]
  );

  const openCreateSub = (presetGroupId?: number | null) => {
    setEditingSub(null);
    setSubName('');
    setSubAmount('');
    setSubCurrency('CNY');
    setSubCycle('monthly');
    setSubBillingDay(String(new Date().getDate()));
    setSubBillingMonth(String(new Date().getMonth() + 1));
    setSubGroupId(presetGroupId ? String(presetGroupId) : '');
    setSubCatId('');
    setSubTagId('');
    setSubPmId('');
    setSubErrors({});
    setSubSheetOpen(true);
  };

  const openEditSub = (sub: Subscription) => {
    setEditingSub(sub);
    setSubName(sub.name);
    setSubAmount((sub.amount_cents / 100).toFixed(2));
    setSubCurrency(sub.currency);
    setSubCycle(sub.billing_cycle ?? 'monthly');
    setSubBillingDay(String(sub.billing_day));
    setSubBillingMonth(String(sub.billing_month ?? 1));
    setSubGroupId(sub.group_id ? String(sub.group_id) : '');
    setSubCatId(sub.category_id ? String(sub.category_id) : '');
    setSubTagId(sub.tag_id ? String(sub.tag_id) : '');
    setSubPmId(sub.payment_method_id ? String(sub.payment_method_id) : '');
    setSubErrors({});
    setSubSheetOpen(true);
  };

  const handleSaveSub = async () => {
    const errs: Record<string, string> = {};
    const trimmedName = subName.trim();
    if (!trimmedName) errs.name = '请输入订阅名称';
    const parsedAmt = parsePositiveAmount(subAmount);
    if (!parsedAmt || parsedAmt < 0.01 || parsedAmt > 1_000_000) {
      errs.amount = '金额需在 0.01 至 1,000,000 之间';
    }
    const dayNum = Number(subBillingDay);
    if (subCycle === 'weekly') {
      if (!Number.isInteger(dayNum) || dayNum < 1 || dayNum > 7) {
        errs.billingDay = '请选择周一至周日';
      }
    } else if (!Number.isInteger(dayNum) || dayNum < 1 || dayNum > 31) {
      errs.billingDay = '扣款日需在 1 至 31 之间';
    }

    let monthNum: number | null = null;
    if (subCycle === 'yearly') {
      const m = Number(subBillingMonth);
      if (!Number.isInteger(m) || m < 1 || m > 12) errs.billingMonth = '月份需在 1 至 12 之间';
      else monthNum = m;
    } else if (subCycle === 'quarterly') {
      const m = Number(subBillingMonth);
      if (!Number.isInteger(m) || m < 1 || m > 3) errs.billingMonth = '季度内月份需为 1–3';
      else monthNum = m;
    }

    if (Object.keys(errs).length > 0) {
      setSubErrors(errs);
      const firstKey = Object.keys(errs)[0];
      const fieldId =
        firstKey === 'name'
          ? 'sub-name'
          : firstKey === 'amount'
            ? 'sub-amount'
            : firstKey === 'billingDay'
              ? 'sub-day'
              : 'sub-month';
      document.getElementById(fieldId)?.focus();
      return;
    }

    setSubBusy(true);
    try {
      const payload = {
        name: trimmedName,
        group_id: subGroupId ? Number(subGroupId) : null,
        amount: parsedAmt!,
        billing_day: dayNum,
        billing_cycle: subCycle,
        billing_month: monthNum,
        status: editingSub?.status ?? ('active' as const),
        currency: subCurrency,
        category_id: subCatId ? Number(subCatId) : null,
        tag_id: subTagId ? Number(subTagId) : null,
        payment_method_id: subPmId ? Number(subPmId) : null,
      };
      if (editingSub) {
        await api.updateSubscription(editingSub.id, payload);
        showToast('success', '订阅已更新');
      } else {
        await api.createSubscription(payload);
        if (filter === 'paused') setFilter('all');
        showToast('success', '已添加订阅');
      }
      setSubSheetOpen(false);
      await onSubscriptionsMutated();
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : '保存订阅失败');
    } finally {
      setSubBusy(false);
    }
  };

  const handleToggleStatus = async (sub: Subscription) => {
    const nextStatus = sub.status === 'active' ? 'paused' : 'active';
    try {
      await api.updateSubscription(sub.id, {
        name: sub.name,
        group_id: sub.group_id,
        amount: sub.amount_cents / 100,
        billing_day: sub.billing_day,
        billing_cycle: sub.billing_cycle ?? 'monthly',
        billing_month: sub.billing_month ?? null,
        status: nextStatus,
        currency: sub.currency,
        category_id: sub.category_id ?? null,
        tag_id: sub.tag_id ?? null,
        payment_method_id: sub.payment_method_id ?? null,
      });
      showToast('success', nextStatus === 'paused' ? '已暂停订阅' : '已恢复订阅');
      await onSubscriptionsMutated();
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : '切换状态失败');
    }
  };

  const openRecordSheet = (sub: Subscription) => {
    setRecordTarget(sub);
    const defaultCat =
      (sub.category_id && expenseCategories.find((c) => c.id === sub.category_id)) ||
      expenseCategories[0] ||
      null;
    const defaultTag =
      (defaultCat && sub.tag_id && defaultCat.tags.find((t) => t.id === sub.tag_id)) ||
      defaultCat?.tags[0] ||
      null;
    const defaultPm =
      (sub.payment_method_id && paymentMethods.find((p) => p.id === sub.payment_method_id)) ||
      paymentMethods[0] ||
      null;
    setRecCatId(defaultCat ? String(defaultCat.id) : '');
    setRecTagId(defaultTag ? String(defaultTag.id) : '');
    setRecPmId(defaultPm ? String(defaultPm.id) : '');
    setRecDesc(sub.name);
  };

  const handleRecordToStream = async () => {
    if (!recordTarget) return;
    if (!recCatId || !recTagId || !recPmId) {
      showToast('error', '请选择分类、标签和支付渠道');
      return;
    }
    setRecBusy(true);
    try {
      const res = await api.recordSubscription(recordTarget.id, {
        category_id: Number(recCatId),
        tag_id: Number(recTagId),
        payment_method_id: Number(recPmId),
        description: recDesc.trim() || recordTarget.name,
      });
      setRecordTarget(null);
      showToast(
        'success',
        `已入账 ¥${formatMoney(Math.abs(res.transaction.amount), { sign: 'none', withCurrency: false })} 到流水`
      );
      await Promise.all([onSubscriptionsMutated(), onTransactionMutated()]);
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : '入账失败');
    } finally {
      setRecBusy(false);
    }
  };

  const openGroupSheet = (group?: SubscriptionGroup) => {
    setEditingGroup(group ?? null);
    setGroupName(group?.name ?? '');
    setGroupError('');
    setGroupSheetOpen(true);
  };

  const handleSaveGroup = async () => {
    const trimmed = groupName.trim();
    if (!trimmed) {
      setGroupError('请输入分组名称');
      return;
    }
    setGroupBusy(true);
    try {
      if (editingGroup) {
        await api.updateSubscriptionGroup(editingGroup.id, trimmed, editingGroup.sort_order);
        showToast('success', '分组已更新');
      } else {
        await api.createSubscriptionGroup(trimmed, subscriptionGroups.length + 1);
        if (filter !== 'all') setFilter('all');
        showToast('success', '已新建分组');
      }
      setGroupSheetOpen(false);
      await onSubscriptionsMutated();
    } catch (err) {
      setGroupError(err instanceof Error ? err.message : '保存分组失败');
    } finally {
      setGroupBusy(false);
    }
  };

  const handleMoveGroup = async (group: SubscriptionGroup, direction: -1 | 1) => {
    const sorted = [...subscriptionGroups].sort((a, b) => a.sort_order - b.sort_order || a.id - b.id);
    const idx = sorted.findIndex((g) => g.id === group.id);
    const targetIdx = idx + direction;
    if (idx < 0 || targetIdx < 0 || targetIdx >= sorted.length) return;
    const neighbor = sorted[targetIdx];
    const orderA = neighbor.sort_order === group.sort_order ? targetIdx + 1 : neighbor.sort_order;
    const orderB = neighbor.sort_order === group.sort_order ? idx + 1 : group.sort_order;
    try {
      await api.updateSubscriptionGroup(group.id, group.name, orderA);
      await api.updateSubscriptionGroup(neighbor.id, neighbor.name, orderB);
      await onSubscriptionsMutated();
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : '调整分组顺序失败');
    }
  };

  const handleMoveSubInSection = async (
    sectionAllIds: number[],
    visibleIds: number[],
    groupId: number | null,
    subId: number,
    direction: -1 | 1
  ) => {
    const idx = visibleIds.indexOf(subId);
    const targetIdx = idx + direction;
    if (idx < 0 || targetIdx < 0 || targetIdx >= visibleIds.length) return;
    const nextVisible = [...visibleIds];
    [nextVisible[idx], nextVisible[targetIdx]] = [nextVisible[targetIdx], nextVisible[idx]];
    const merged = mergeSubsetOrder(sectionAllIds, visibleIds, nextVisible);
    await reorderSubscriptions(groupId, merged);
  };

  const handleDropOnSub = async (
    sectionAllIds: number[],
    visibleIds: number[],
    groupId: number | null,
    targetId: number
  ) => {
    if (!dragging || dragging.groupId !== groupId || dragging.id === targetId) {
      setDragging(null);
      return;
    }
    const fromIdx = visibleIds.indexOf(dragging.id);
    const toIdx = visibleIds.indexOf(targetId);
    setDragging(null);
    if (fromIdx < 0 || toIdx < 0) return;
    const nextVisible = [...visibleIds];
    const [moved] = nextVisible.splice(fromIdx, 1);
    nextVisible.splice(toIdx, 0, moved);
    const merged = mergeSubsetOrder(sectionAllIds, visibleIds, nextVisible);
    await reorderSubscriptions(groupId, merged);
  };

  const subPreviewCny = useMemo(() => {
    if (subCurrency !== 'USD') return null;
    const amt = parsePositiveAmount(subAmount);
    if (!amt) return null;
    return toCnyCents(Math.round(amt * 100), 'USD', exchangeRate.usd_cny) / 100;
  }, [subCurrency, subAmount, exchangeRate.usd_cny]);

  const activeSectionsForBar = sections.filter((s) => s.monthlyCents > 0);
  const barTotal = activeSectionsForBar.reduce((acc, s) => acc + s.monthlyCents, 0);

  // Register contextual '+' action in mobile split dock (replaces old top-bar add button)
  const openCreateSubRef = useRef(openCreateSub);
  openCreateSubRef.current = openCreateSub;
  useEffect(() => {
    setMobilePrimaryAction({
      label: '添加订阅',
      onPress: () => openCreateSubRef.current(),
    });
    return () => setMobilePrimaryAction(null);
  }, [setMobilePrimaryAction]);

  return (
    <div className="flex flex-col gap-5">
      <PageHeader title="订阅开支" />

      {subscriptionsError && !subscriptionsLoaded ? (
        <ErrorState message={subscriptionsError} onRetry={() => void refreshSubscriptions()} />
      ) : !subscriptionsLoaded && subscriptionsLoading ? (
        <div className="flex flex-col gap-4">
          <Skeleton className="h-40 w-full rounded-[var(--ui-radius-card)]" />
          <Skeleton className="h-52 w-full rounded-[var(--ui-radius-card)]" />
        </div>
      ) : (
        <>
          {/* Monthly / Annual / 7-Day Forecast Hero */}
          <HeroBand
            eyebrow="折合每月固定开支"
            primary={
              <>
                <span className="hero-amount-currency">¥</span>
                <span>{formatMoney(summary.monthlyCents / 100, { sign: 'none', withCurrency: false })}</span>
              </>
            }
            primaryNote={
              summary.hasActiveUsd ? (
                <span className="num text-[12px] text-[var(--ui-text-muted)]">
                  1 USD = ¥{exchangeRate.usd_cny.toFixed(4)}
                </span>
              ) : null
            }
            metrics={[
              {
                label: '年度预估',
                value: `¥${formatMoney(summary.annualCents / 100, { sign: 'none', withCurrency: false })}`,
                sub: `${summary.activeCount} 项使用中`,
              },
              {
                label: '未来 7 天续费',
                value: `¥${formatMoney(summary.upcomingCents / 100, { sign: 'none', withCurrency: false })}`,
                sub: summary.upcomingCount > 0 ? `${summary.upcomingCount} 项即将扣款` : '近期无扣款',
                tone: summary.upcomingCount > 0 ? 'expense' : 'muted',
              },
            ]}
            footer={
              barTotal > 0 ? (
                <div className="flex flex-col gap-2.5">
                  <div
                    aria-label="按分组划分的每月固定开支"
                    className="flex h-2 w-full overflow-hidden rounded-[var(--ui-radius-pill)] bg-[var(--ui-control-track)]"
                  >
                    {activeSectionsForBar.map((sec, idx) => (
                      <div
                        key={sec.key}
                        title={`${sec.name}: ¥${(sec.monthlyCents / 100).toFixed(2)}/月`}
                        style={{
                          width: `${(sec.monthlyCents / barTotal) * 100}%`,
                          backgroundColor: donutColor(idx),
                        }}
                        className="h-full"
                      />
                    ))}
                  </div>
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[12px] text-[var(--ui-text-muted)]">
                    {activeSectionsForBar.map((sec, idx) => (
                      <span key={sec.key} className="inline-flex items-center gap-1.5">
                        <span
                          aria-hidden="true"
                          className="h-2 w-2 shrink-0 rounded-full"
                          style={{ backgroundColor: donutColor(idx) }}
                        />
                        <span className="text-[var(--ui-text-secondary)]">{sec.name}</span>
                        <span className="num">
                          {Math.round((sec.monthlyCents / barTotal) * 100)}%
                        </span>
                      </span>
                    ))}
                  </div>
                </div>
              ) : null
            }
          />

          {/* Workspace Control Bar: 28px Status Filter with counts + Actions (.ui-design v0.4.0 01 §7–8) */}
          <div className="flex min-h-[40px] flex-wrap items-center justify-between gap-4">
            <CapsuleTabs
              value={filter}
              onChange={setFilter}
              ariaLabel="订阅状态筛选"
              options={[
                { value: 'all', label: '全部', count: subscriptions.length },
                {
                  value: 'active',
                  label: '使用中',
                  count: subscriptions.filter((s) => s.status !== 'paused').length,
                },
                {
                  value: 'paused',
                  label: '已暂停',
                  count: subscriptions.filter((s) => s.status === 'paused').length,
                },
              ]}
            />
            {isMobile ? (
              <IconButton label="新建分组" size={28} showTooltip onClick={() => openGroupSheet()}>
                <FolderPlusIcon size={16} />
              </IconButton>
            ) : (
              <div className="flex items-center gap-2">
                <Button variant="secondary" size="sm" onClick={() => openGroupSheet()}>
                  <FolderPlusIcon size={14} />
                  新建分组
                </Button>
                <Button variant="secondary" size="sm" onClick={() => openCreateSub()}>
                  <PlusIcon size={14} />
                  添加订阅
                </Button>
              </div>
            )}
          </div>

          {/* Subscription Sections */}
          {sections.length === 0 ? (
            <EmptyState
              icon={<SubscriptionsIcon size={22} />}
              title={subscriptions.length === 0 ? '暂无订阅项目' : '该状态下暂无订阅'}
              action={
                subscriptions.length === 0 ? (
                  <Button variant="primary" onClick={() => openCreateSub()}>
                    <PlusIcon size={15} />
                    添加订阅
                  </Button>
                ) : (
                  <Button variant="secondary" onClick={() => setFilter('all')}>
                    查看全部
                  </Button>
                )
              }
            />
          ) : (
            <div className="flex flex-col gap-4">
              {sections.map((section, secIdx) => {
                const countLabel =
                  filter === 'active'
                    ? `${section.items.length} 项使用中`
                    : filter === 'paused'
                      ? `${section.items.length} 项已暂停`
                      : `共 ${section.totalCount} 项`;
                const visibleIds = section.items.map((i) => i.id);
                const groupIndex = section.group
                  ? subscriptionGroups
                      .slice()
                      .sort((a, b) => a.sort_order - b.sort_order || a.id - b.id)
                      .findIndex((g) => g.id === section.group?.id)
                  : -1;

                return (
                  <GroupedCard
                    key={section.key}
                    title={
                      <div className="flex items-center gap-2">
                        <span
                          aria-hidden="true"
                          className="h-2.5 w-2.5 shrink-0 rounded-full"
                          style={{
                            backgroundColor:
                              section.monthlyCents > 0
                                ? donutColor(secIdx)
                                : 'var(--ui-border-strong)',
                          }}
                        />
                        <span className="truncate">{section.name}</span>
                        <span className="text-[12px] font-normal text-[var(--ui-text-muted)]">
                          {countLabel}
                        </span>
                      </div>
                    }
                    trailing={
                      <div className="flex items-center gap-2">
                        <span className="num text-[13px] font-semibold text-[var(--ui-text-secondary)]">
                          {filter === 'paused' || section.activeCount === 0
                            ? '—'
                            : `¥${formatMoney(section.monthlyCents / 100, {
                                sign: 'none',
                                withCurrency: false,
                              })}/月`}
                        </span>
                        {section.group ? (
                          <OverflowMenu
                            label={`分组操作：${section.name}`}
                            size={30}
                            items={[
                              {
                                label: '添加订阅',
                                icon: <PlusIcon size={14} />,
                                onSelect: () => openCreateSub(section.group!.id),
                              },
                              {
                                label: '重命名分组',
                                icon: <EditIcon size={14} />,
                                onSelect: () => openGroupSheet(section.group!),
                              },
                              {
                                label: '上移',
                                icon: <ChevronUpIcon size={14} />,
                                disabled: groupIndex <= 0,
                                onSelect: () => void handleMoveGroup(section.group!, -1),
                              },
                              {
                                label: '下移',
                                icon: <ChevronDownIcon size={14} />,
                                disabled: groupIndex < 0 || groupIndex >= subscriptionGroups.length - 1,
                                onSelect: () => void handleMoveGroup(section.group!, 1),
                              },
                              {
                                label: '删除分组',
                                icon: <TrashIcon size={14} />,
                                danger: true,
                                onSelect: () => setDeleteGroupTarget(section.group!),
                              },
                            ]}
                          />
                        ) : null}
                      </div>
                    }
                  >
                    {section.items.length === 0 ? (
                      <div className="flex items-center justify-between px-4 py-4 text-[13px] text-[var(--ui-text-muted)]">
                        <span>暂无订阅项</span>
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => openCreateSub(section.group?.id ?? null)}
                        >
                          <PlusIcon size={14} />
                          添加订阅
                        </Button>
                      </div>
                    ) : (
                      <ul className="warm-list">
                        {section.items.map((sub, itemIdx) => {
                          const cycle = sub.billing_cycle ?? 'monthly';
                          const nextDate = nextRenewalDate(
                            sub.billing_day,
                            now,
                            cycle,
                            sub.billing_month
                          );
                          const isPaused = sub.status === 'paused';
                          const cnyVal =
                            sub.currency === 'USD'
                              ? toCnyCents(sub.amount_cents, 'USD', exchangeRate.usd_cny) / 100
                              : null;

                          return (
                            <li
                              key={sub.id}
                              draggable={section.items.length > 1 && !subscriptionsReordering}
                              onDragStart={() =>
                                setDragging({ groupId: section.group?.id ?? null, id: sub.id })
                              }
                              onDragOver={(e) => e.preventDefault()}
                              onDrop={() =>
                                void handleDropOnSub(
                                  section.allIds,
                                  visibleIds,
                                  section.group?.id ?? null,
                                  sub.id
                                )
                              }
                              className={`flex items-center gap-3 px-4 py-3 transition-colors ${
                                isPaused
                                  ? 'bg-[var(--ui-surface-subtle)]/70 opacity-75'
                                  : 'hover:bg-[var(--ui-surface-interactive-hover)]/45'
                              }`}
                            >
                              {section.items.length > 1 ? (
                                <span
                                  aria-hidden="true"
                                  className="hidden w-[15px] shrink-0 cursor-grab text-[var(--ui-text-muted)] min-[840px]:inline-flex"
                                >
                                  <GripIcon size={15} />
                                </span>
                              ) : sections.some((s) => s.items.length > 1) ? (
                                <span
                                  aria-hidden="true"
                                  className="hidden w-[15px] shrink-0 min-[840px]:inline-flex"
                                />
                              ) : null}

                              <button
                                type="button"
                                onClick={() => openEditSub(sub)}
                                className="min-w-0 flex-1 rounded-[6px] text-left cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ui-border-focus)]"
                              >
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <span className="truncate text-[14px] font-medium text-[var(--ui-text-primary)]">
                                    {sub.name}
                                  </span>
                                  <Badge tone="neutral">{CYCLE_LABELS[cycle]}</Badge>
                                  {isPaused ? <Badge tone="warning">已暂停</Badge> : null}
                                  {sub.last_recorded_at ? (
                                    <Badge tone="success">已入账</Badge>
                                  ) : null}
                                </div>
                                <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[12px] text-[var(--ui-text-muted)]">
                                  <span>{formatBillingSchedule(sub)}</span>
                                  {!isPaused ? (
                                    <>
                                      <span>·</span>
                                      <span className="whitespace-nowrap">
                                        下次 {formatRenewalDate(nextDate)}
                                      </span>
                                    </>
                                  ) : null}
                                </div>
                              </button>

                              <div className="flex shrink-0 flex-col items-end">
                                <span className="num text-[15px] font-semibold text-[var(--ui-text-primary)] whitespace-nowrap">
                                  {formatMoney(sub.amount_cents / 100, {
                                    sign: 'none',
                                    currency: sub.currency,
                                  })}
                                </span>
                                {cnyVal !== null ? (
                                  <span className="num text-[11px] text-[var(--ui-text-muted)] whitespace-nowrap">
                                    ≈ ¥{formatMoney(cnyVal, { sign: 'none', withCurrency: false })}
                                  </span>
                                ) : null}
                              </div>

                              <div className="flex shrink-0 items-center gap-0.5">
                                <span className="hidden min-[600px]:inline-flex">
                                  <IconButton
                                    label={`入账：${sub.name}`}
                                    size={30}
                                    showTooltip
                                    className="text-[var(--ui-text-muted)] hover:text-[var(--ui-accent-text)]"
                                    onClick={() => openRecordSheet(sub)}
                                  >
                                    <ReceiptIcon size={15} />
                                  </IconButton>
                                </span>
                                <OverflowMenu
                                  label={`操作：${sub.name}`}
                                  size={32}
                                  items={[
                                    {
                                      label: '入账到流水',
                                      icon: <ReceiptIcon size={14} />,
                                      onSelect: () => openRecordSheet(sub),
                                    },
                                    {
                                      label: '编辑',
                                      icon: <EditIcon size={14} />,
                                      onSelect: () => openEditSub(sub),
                                    },
                                    {
                                      label: isPaused ? '恢复订阅' : '暂停订阅',
                                      icon: isPaused ? <PlayIcon size={14} /> : <PauseIcon size={14} />,
                                      onSelect: () => void handleToggleStatus(sub),
                                    },
                                    ...(section.items.length > 1
                                      ? [
                                          {
                                            label: '上移',
                                            icon: <ChevronUpIcon size={14} />,
                                            disabled: itemIdx === 0 || subscriptionsReordering,
                                            onSelect: () =>
                                              void handleMoveSubInSection(
                                                section.allIds,
                                                visibleIds,
                                                section.group?.id ?? null,
                                                sub.id,
                                                -1
                                              ),
                                          },
                                          {
                                            label: '下移',
                                            icon: <ChevronDownIcon size={14} />,
                                            disabled:
                                              itemIdx === section.items.length - 1 ||
                                              subscriptionsReordering,
                                            onSelect: () =>
                                              void handleMoveSubInSection(
                                                section.allIds,
                                                visibleIds,
                                                section.group?.id ?? null,
                                                sub.id,
                                                1
                                              ),
                                          },
                                        ]
                                      : []),
                                    {
                                      label: '删除',
                                      icon: <TrashIcon size={14} />,
                                      danger: true,
                                      onSelect: () => setDeleteSubTarget(sub),
                                    },
                                  ]}
                                />
                              </div>
                            </li>
                          );
                        })}
                      </ul>
                    )}
                  </GroupedCard>
                );
              })}
            </div>
          )}
        </>
      )}

      {/* Create / Edit Subscription Sheet */}
      <SheetDialog
        open={subSheetOpen}
        onClose={() => setSubSheetOpen(false)}
        title={editingSub ? '编辑订阅' : '添加订阅'}
        busy={subBusy}
        footer={
          <div className="flex items-center gap-2">
            <Button variant="secondary" onClick={() => setSubSheetOpen(false)} disabled={subBusy}>
              取消
            </Button>
            <Button variant="primary" loading={subBusy} onClick={() => void handleSaveSub()}>
              {editingSub ? '保存' : '添加订阅'}
            </Button>
          </div>
        }
      >
        <div className="flex flex-col gap-4">
          <div className="flex flex-col gap-1">
            <label htmlFor="sub-name" className="text-[12px] font-medium text-[var(--ui-text-muted)]">
              服务名称
            </label>
            <input
              id="sub-name"
              type="text"
              placeholder="iCloud+、Spotify"
              value={subName}
              aria-invalid={Boolean(subErrors.name)}
              onChange={(e) => {
                setSubName(e.target.value);
                setSubErrors((p) => ({ ...p, name: '' }));
              }}
              className="warm-input"
            />
            {subErrors.name ? (
              <p className="text-[12px] text-[var(--ui-status-danger-fg)]">{subErrors.name}</p>
            ) : null}
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="flex flex-col gap-1">
              <label htmlFor="sub-amount" className="text-[12px] font-medium text-[var(--ui-text-muted)]">
                每期金额
              </label>
              <input
                id="sub-amount"
                type="text"
                inputMode="decimal"
                placeholder="0.00"
                value={subAmount}
                aria-invalid={Boolean(subErrors.amount)}
                onChange={(e) => {
                  if (/^\d*\.?\d{0,2}$/.test(e.target.value)) {
                    setSubAmount(e.target.value);
                    setSubErrors((p) => ({ ...p, amount: '' }));
                  }
                }}
                className="warm-input num"
              />
              {subErrors.amount ? (
                <p className="text-[12px] text-[var(--ui-status-danger-fg)]">{subErrors.amount}</p>
              ) : subPreviewCny !== null ? (
                <p className="num text-[11px] text-[var(--ui-text-muted)]">
                  ≈ ¥{formatMoney(subPreviewCny, { sign: 'none', withCurrency: false })}（1 USD = ¥{exchangeRate.usd_cny.toFixed(4)}）
                </p>
              ) : null}
            </div>

            <div className="flex flex-col gap-1">
              <span className="text-[12px] font-medium text-[var(--ui-text-muted)]">币种</span>
              <CapsuleTabs
                value={subCurrency}
                onChange={setSubCurrency}
                ariaLabel="订阅币种"
                fullWidth
                options={[
                  { value: 'CNY', label: 'CNY ¥' },
                  { value: 'USD', label: 'USD $' },
                ]}
              />
            </div>
          </div>

          <div className="flex flex-col gap-1.5">
            <span className="text-[12px] font-medium text-[var(--ui-text-muted)]">扣款周期</span>
            <CapsuleTabs
              value={subCycle}
              onChange={(next) => {
                setSubCycle(next);
                if (next === 'weekly' && (Number(subBillingDay) < 1 || Number(subBillingDay) > 7)) {
                  setSubBillingDay('1');
                }
                if (next === 'quarterly' && Number(subBillingMonth) > 3) {
                  setSubBillingMonth('1');
                }
              }}
              ariaLabel="扣款周期"
              fullWidth
              options={CYCLE_OPTIONS}
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            {subCycle === 'yearly' || subCycle === 'quarterly' ? (
              <div className="flex flex-col gap-1">
                <label htmlFor="sub-month" className="text-[12px] font-medium text-[var(--ui-text-muted)]">
                  {subCycle === 'yearly' ? '扣款月份' : '季度内第几月'}
                </label>
                <SelectField
                  id="sub-month"
                  value={subBillingMonth}
                  onChange={setSubBillingMonth}
                  options={(subCycle === 'yearly'
                    ? Array.from({ length: 12 }, (_, i) => i + 1)
                    : [1, 2, 3]
                  ).map((m) => ({
                    value: String(m),
                    label: subCycle === 'yearly' ? `${m} 月` : `第 ${m} 个月`,
                  }))}
                />
              </div>
            ) : null}

            <div className="flex flex-col gap-1">
              <label htmlFor="sub-day" className="text-[12px] font-medium text-[var(--ui-text-muted)]">
                {subCycle === 'weekly' ? '扣款星期' : '扣款日'}
              </label>
              {subCycle === 'weekly' ? (
                <SelectField
                  id="sub-day"
                  value={subBillingDay}
                  onChange={setSubBillingDay}
                  options={WEEKDAY_OPTIONS.map((w) => ({
                    value: String(w.value),
                    label: w.label,
                  }))}
                />
              ) : (
                <input
                  id="sub-day"
                  type="number"
                  min={1}
                  max={31}
                  value={subBillingDay}
                  onChange={(e) => setSubBillingDay(e.target.value)}
                  className="warm-input num"
                />
              )}
              {subErrors.billingDay ? (
                <p className="text-[12px] text-[var(--ui-status-danger-fg)]">{subErrors.billingDay}</p>
              ) : null}
            </div>

            <div className="flex flex-col gap-1">
              <label htmlFor="sub-group" className="text-[12px] font-medium text-[var(--ui-text-muted)]">
                所属分组
              </label>
              <SelectField
                id="sub-group"
                value={subGroupId}
                onChange={setSubGroupId}
                options={[
                  { value: '', label: '未分组' },
                  ...subscriptionGroups.map((g) => ({
                    value: String(g.id),
                    label: g.name,
                  })),
                ]}
              />
            </div>
          </div>

          {/* Optional defaults for 1-click record to stream */}
          <div className="rounded-[var(--ui-radius-ctrl)] bg-[var(--ui-surface-subtle)] p-3">
            <div className="mb-2 text-[12px] font-medium text-[var(--ui-text-secondary)]">
              默认入账归属（可选）
            </div>
            <div className="grid grid-cols-1 gap-2.5 min-[600px]:grid-cols-3">
              <SelectField
                ariaLabel="默认分类"
                value={subCatId}
                onChange={(id) => {
                  setSubCatId(id);
                  const cat = expenseCategories.find((c) => String(c.id) === id);
                  setSubTagId(cat?.tags[0] ? String(cat.tags[0].id) : '');
                }}
                options={[
                  { value: '', label: '分类（不预设）' },
                  ...expenseCategories.map((c) => ({
                    value: String(c.id),
                    label: c.name,
                  })),
                ]}
              />
              <SelectField
                ariaLabel="默认标签"
                disabled={!subCatId}
                value={subTagId}
                onChange={setSubTagId}
                options={[
                  { value: '', label: '细分标签' },
                  ...(expenseCategories.find((c) => String(c.id) === subCatId)?.tags ?? []).map((t) => ({
                    value: String(t.id),
                    label: t.name,
                  })),
                ]}
              />
              <SelectField
                ariaLabel="默认支付渠道"
                value={subPmId}
                onChange={setSubPmId}
                options={[
                  { value: '', label: '渠道（不预设）' },
                  ...paymentMethods.map((pm) => ({
                    value: String(pm.id),
                    label: pm.name,
                  })),
                ]}
              />
            </div>
          </div>
        </div>
      </SheetDialog>

      {/* One-Click Record Subscription to Stream Sheet */}
      <SheetDialog
        open={Boolean(recordTarget)}
        onClose={() => setRecordTarget(null)}
        title="订阅入账到流水"
        subtitle={
          recordTarget
            ? `${recordTarget.name} · ${formatMoney(recordTarget.amount_cents / 100, {
                sign: 'none',
                currency: recordTarget.currency,
              })}${
                recordTarget.currency === 'USD'
                  ? `（约 ¥${formatMoney(
                      toCnyCents(recordTarget.amount_cents, 'USD', exchangeRate.usd_cny) / 100,
                      { sign: 'none', withCurrency: false }
                    )}）`
                  : ''
              }`
            : undefined
        }
        maxWidthClass="min-[840px]:max-w-[440px]"
        busy={recBusy}
        footer={
          <div className="flex items-center gap-2">
            <Button variant="secondary" onClick={() => setRecordTarget(null)} disabled={recBusy}>
              取消
            </Button>
            <Button variant="primary" loading={recBusy} onClick={() => void handleRecordToStream()}>
              确认入账
            </Button>
          </div>
        }
      >
        <div className="flex flex-col gap-3.5">
          <div className="grid grid-cols-2 gap-3">
            <div className="flex flex-col gap-1">
              <label htmlFor="rec-cat" className="text-[12px] font-medium text-[var(--ui-text-muted)]">
                支出分类
              </label>
              <SelectField
                id="rec-cat"
                value={recCatId}
                onChange={(id) => {
                  setRecCatId(id);
                  const cat = expenseCategories.find((c) => String(c.id) === id);
                  setRecTagId(cat?.tags[0] ? String(cat.tags[0].id) : '');
                }}
                options={expenseCategories.map((c) => ({
                  value: String(c.id),
                  label: c.name,
                }))}
              />
            </div>
            <div className="flex flex-col gap-1">
              <label htmlFor="rec-tag" className="text-[12px] font-medium text-[var(--ui-text-muted)]">
                细分标签
              </label>
              <SelectField
                id="rec-tag"
                value={recTagId}
                onChange={setRecTagId}
                options={(expenseCategories.find((c) => String(c.id) === recCatId)?.tags ?? []).map((t) => ({
                  value: String(t.id),
                  label: t.name,
                }))}
              />
            </div>
          </div>

          <div className="flex flex-col gap-1">
            <label htmlFor="rec-pm" className="text-[12px] font-medium text-[var(--ui-text-muted)]">
              支付渠道
            </label>
            <SelectField
              id="rec-pm"
              value={recPmId}
              onChange={setRecPmId}
              options={paymentMethods.map((pm) => ({
                value: String(pm.id),
                label: pm.name,
              }))}
            />
          </div>

          <div className="flex flex-col gap-1">
            <label htmlFor="rec-desc" className="text-[12px] font-medium text-[var(--ui-text-muted)]">
              账单备注
            </label>
            <input
              id="rec-desc"
              type="text"
              value={recDesc}
              onChange={(e) => setRecDesc(e.target.value)}
              className="warm-input"
            />
          </div>
        </div>
      </SheetDialog>

      {/* Group Create / Rename Sheet */}
      <SheetDialog
        open={groupSheetOpen}
        onClose={() => setGroupSheetOpen(false)}
        title={editingGroup ? '重命名分组' : '新建分组'}
        maxWidthClass="min-[840px]:max-w-[400px]"
        busy={groupBusy}
        footer={
          <div className="flex items-center gap-2">
            <Button variant="secondary" onClick={() => setGroupSheetOpen(false)} disabled={groupBusy}>
              取消
            </Button>
            <Button variant="primary" loading={groupBusy} onClick={() => void handleSaveGroup()}>
              保存
            </Button>
          </div>
        }
      >
        <div className="flex flex-col gap-1.5">
          <label htmlFor="group-name" className="text-[12px] font-medium text-[var(--ui-text-muted)]">
            分组名称
          </label>
          <input
            id="group-name"
            type="text"
            placeholder="如：云服务、影音娱乐"
            value={groupName}
            aria-invalid={Boolean(groupError)}
            onChange={(e) => {
              setGroupName(e.target.value);
              setGroupError('');
            }}
            className="warm-input"
          />
          {groupError ? (
            <p className="text-[12px] text-[var(--ui-status-danger-fg)]">{groupError}</p>
          ) : null}
        </div>
      </SheetDialog>

      {/* Delete Subscription Confirm */}
      <ConfirmDialog
        open={Boolean(deleteSubTarget)}
        title="删除订阅"
        message={deleteSubTarget ? `确定删除「${deleteSubTarget.name}」？不影响历史流水。` : ''}
        confirmLabel="删除"
        destructive
        busy={deleting}
        onCancel={() => setDeleteSubTarget(null)}
        onConfirm={async () => {
          if (!deleteSubTarget) return;
          setDeleting(true);
          try {
            await api.deleteSubscription(deleteSubTarget.id);
            setDeleteSubTarget(null);
            showToast('success', '已删除订阅');
            await onSubscriptionsMutated();
          } catch (err) {
            showToast('error', err instanceof Error ? err.message : '删除失败');
          } finally {
            setDeleting(false);
          }
        }}
      />

      {/* Delete Group Confirm */}
      <ConfirmDialog
        open={Boolean(deleteGroupTarget)}
        title="删除分组"
        message={
          deleteGroupTarget
            ? subscriptions.some((s) => s.group_id === deleteGroupTarget.id)
              ? `删除「${deleteGroupTarget.name}」后，组内订阅将移入「未分组」。`
              : `确定删除空分组「${deleteGroupTarget.name}」？`
            : ''
        }
        confirmLabel="删除分组"
        destructive
        busy={deleting}
        onCancel={() => setDeleteGroupTarget(null)}
        onConfirm={async () => {
          if (!deleteGroupTarget) return;
          setDeleting(true);
          try {
            await api.deleteSubscriptionGroup(deleteGroupTarget.id);
            setDeleteGroupTarget(null);
            showToast('success', '已删除分组');
            await onSubscriptionsMutated();
          } catch (err) {
            showToast('error', err instanceof Error ? err.message : '删除分组失败');
          } finally {
            setDeleting(false);
          }
        }}
      />
    </div>
  );
};
