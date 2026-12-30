import type { BillingCycle, Subscription, SubscriptionCurrency, SubscriptionGroup } from '../lib/api';

export type SubscriptionFilter = 'all' | 'active' | 'paused';

export interface SubscriptionSection {
  key: string;
  name: string;
  group: SubscriptionGroup | null;
  items: Subscription[];
  allIds: number[];
  activeCount: number;
  totalCount: number;
  monthlyCents: number;
}

export interface SubscriptionSummary {
  monthlyCents: number;
  annualCents: number;
  upcomingCents: number;
  upcomingCount: number;
  activeCount: number;
  hasActiveUsd: boolean;
}

export const CYCLE_LABELS: Record<BillingCycle, string> = {
  weekly: '每周',
  monthly: '每月',
  quarterly: '每季',
  yearly: '每年',
};

const WEEKDAY_NAMES = ['周一', '周二', '周三', '周四', '周五', '周六', '周日'] as const;

export function formatBillingSchedule(sub: Pick<Subscription, 'billing_cycle' | 'billing_day' | 'billing_month'>): string {
  const cycle = sub.billing_cycle ?? 'monthly';
  if (cycle === 'weekly') {
    const idx = Math.min(7, Math.max(1, sub.billing_day)) - 1;
    return `每${WEEKDAY_NAMES[idx]}`;
  }
  if (cycle === 'yearly') {
    const m = sub.billing_month ?? 1;
    return `每年 ${m} 月 ${sub.billing_day} 日`;
  }
  if (cycle === 'quarterly') {
    const qm = sub.billing_month ?? 1;
    return `每季第 ${qm} 月 ${sub.billing_day} 日`;
  }
  return `每月 ${sub.billing_day} 日`;
}

export function startOfLocalDay(now: Date): Date {
  return new Date(now.getFullYear(), now.getMonth(), now.getDate());
}

export function daysInMonth(year: number, monthIndex: number): number {
  return new Date(year, monthIndex + 1, 0).getDate();
}

/** Next billing date at local midnight; supports weekly/monthly/quarterly/yearly cycles. */
export function nextRenewalDate(
  billingDay: number,
  now: Date,
  cycle: BillingCycle = 'monthly',
  billingMonth?: number | null
): Date {
  const today = startOfLocalDay(now);
  const year = today.getFullYear();
  const month = today.getMonth();

  if (cycle === 'weekly') {
    // billingDay: 1=Mon..7=Sun; JS getDay: 0=Sun..6=Sat
    const targetJsDay = billingDay % 7;
    const currentJsDay = today.getDay();
    const delta = (targetJsDay - currentJsDay + 7) % 7;
    return new Date(year, month, today.getDate() + delta);
  }

  if (cycle === 'yearly') {
    const mIndex = Math.min(12, Math.max(1, billingMonth ?? 1)) - 1;
    const thisYear = new Date(year, mIndex, Math.min(billingDay, daysInMonth(year, mIndex)));
    if (thisYear >= today) return thisYear;
    return new Date(year + 1, mIndex, Math.min(billingDay, daysInMonth(year + 1, mIndex)));
  }

  if (cycle === 'quarterly') {
    const offsetInQuarter = Math.min(3, Math.max(1, billingMonth ?? 1)) - 1;
    const candidateMonths = [0, 3, 6, 9].map((qStart) => qStart + offsetInQuarter);
    for (const mIndex of candidateMonths) {
      const candidate = new Date(year, mIndex, Math.min(billingDay, daysInMonth(year, mIndex)));
      if (candidate >= today) return candidate;
    }
    const nextYearMonth = candidateMonths[0];
    return new Date(year + 1, nextYearMonth, Math.min(billingDay, daysInMonth(year + 1, nextYearMonth)));
  }

  // monthly (default)
  const thisMonth = new Date(year, month, Math.min(billingDay, daysInMonth(year, month)));
  if (thisMonth >= today) {
    return thisMonth;
  }
  return new Date(year, month + 1, Math.min(billingDay, daysInMonth(year, month + 1)));
}

/** Whole-day difference in UTC to stay stable across DST shifts. */
export function calendarDayDiff(from: Date, to: Date): number {
  const start = Date.UTC(from.getFullYear(), from.getMonth(), from.getDate());
  const end = Date.UTC(to.getFullYear(), to.getMonth(), to.getDate());
  return Math.round((end - start) / 86_400_000);
}

export function formatRenewalDate(date: Date): string {
  return `${date.getMonth() + 1} 月 ${date.getDate()} 日`;
}

export function toCnyCents(amountCents: number, currency: SubscriptionCurrency, usdCnyRate: number): number {
  if (currency !== 'USD') return amountCents;
  return Math.round((amountCents * Math.round(usdCnyRate * 10_000)) / 10_000);
}

/** Normalized monthly equivalent in CNY cents for any billing cycle. */
export function toMonthlyEquivalentCents(
  amountCents: number,
  currency: SubscriptionCurrency,
  usdCnyRate: number,
  cycle: BillingCycle = 'monthly'
): number {
  const cny = toCnyCents(amountCents, currency, usdCnyRate);
  switch (cycle) {
    case 'weekly':
      return Math.round((cny * 52) / 12);
    case 'quarterly':
      return Math.round(cny / 3);
    case 'yearly':
      return Math.round(cny / 12);
    default:
      return cny;
  }
}

export function summarizeSubscriptions(subs: Subscription[], now: Date, usdCnyRate = 7.25): SubscriptionSummary {
  const today = startOfLocalDay(now);
  let monthlyCents = 0;
  let upcomingCents = 0;
  let upcomingCount = 0;
  let activeCount = 0;
  let hasActiveUsd = false;

  for (const sub of subs) {
    if (sub.status !== 'active') continue;
    activeCount += 1;
    if (sub.currency === 'USD') hasActiveUsd = true;
    const cycle = sub.billing_cycle ?? 'monthly';
    const cnyCents = toCnyCents(sub.amount_cents, sub.currency, usdCnyRate);
    monthlyCents += toMonthlyEquivalentCents(sub.amount_cents, sub.currency, usdCnyRate, cycle);
    const diff = calendarDayDiff(today, nextRenewalDate(sub.billing_day, now, cycle, sub.billing_month));
    if (diff >= 0 && diff <= 6) {
      upcomingCents += cnyCents;
      upcomingCount += 1;
    }
  }

  return {
    monthlyCents,
    annualCents: monthlyCents * 12,
    upcomingCents,
    upcomingCount,
    activeCount,
    hasActiveUsd,
  };
}

export function mergeSubsetOrder(allGroupIds: number[], visibleIds: number[], reorderedVisibleIds: number[]): number[] {
  const visible = new Set(visibleIds);
  let index = 0;
  return allGroupIds.map((id) => (visible.has(id) ? reorderedVisibleIds[index++] : id));
}

export function buildSubscriptionSections(
  groups: SubscriptionGroup[],
  subs: Subscription[],
  filter: SubscriptionFilter,
  usdCnyRate = 7.25
): SubscriptionSection[] {
  const orderedGroups = [...groups].sort((a, b) => a.sort_order - b.sort_order || a.id - b.id);
  const sections: SubscriptionSection[] = [];

  const toSection = (key: string, name: string, group: SubscriptionGroup | null, groupSubs: Subscription[]) => {
    groupSubs.sort((a, b) => a.sort_order - b.sort_order || a.billing_day - b.billing_day || a.id - b.id);
    const items = groupSubs.filter((sub) => filter === 'all' || sub.status === filter);
    if (filter !== 'all' && items.length === 0) return;
    sections.push({
      key,
      name,
      group,
      items,
      allIds: groupSubs.map((sub) => sub.id),
      activeCount: groupSubs.filter((sub) => sub.status === 'active').length,
      totalCount: groupSubs.length,
      monthlyCents: groupSubs.reduce(
        (sum, sub) =>
          sub.status === 'active'
            ? sum + toMonthlyEquivalentCents(sub.amount_cents, sub.currency, usdCnyRate, sub.billing_cycle ?? 'monthly')
            : sum,
        0
      ),
    });
  };

  for (const group of orderedGroups) {
    toSection(`group-${group.id}`, group.name, group, subs.filter((sub) => sub.group_id === group.id));
  }

  const ungrouped = subs.filter((sub) => sub.group_id === null);
  if (ungrouped.length > 0) {
    toSection('ungrouped', '未分组', null, ungrouped);
  }

  return sections;
}

export interface MonthRenewalDay {
  day: number;
  items: Subscription[];
  cnyTotalCents: number;
}

export interface MonthRenewalSchedule {
  year: number;
  monthIndex: number; // 0-based
  daysCount: number;
  firstWeekdayCol: number; // 1=Mon..7=Sun
  byDay: Map<number, MonthRenewalDay>;
  monthTotalCents: number;
}

/**
 * Computes exact renewal dates & per-item converted CNY totals for all active
 * subscriptions within a given calendar month (supports weekly/monthly/quarterly/yearly
 * and clamps billing_day to month-end).
 */
export function buildMonthRenewalSchedule(
  subs: Subscription[],
  year: number,
  monthIndex: number,
  usdCnyRate = 7.25
): MonthRenewalSchedule {
  const daysCount = daysInMonth(year, monthIndex);
  const firstJsDay = new Date(year, monthIndex, 1).getDay(); // 0=Sun..6=Sat
  const firstWeekdayCol = firstJsDay === 0 ? 7 : firstJsDay;
  const byDay = new Map<number, MonthRenewalDay>();
  let monthTotalCents = 0;

  const pushHit = (day: number, sub: Subscription) => {
    if (day < 1 || day > daysCount) return;
    const cnyCents = toCnyCents(sub.amount_cents, sub.currency, usdCnyRate);
    monthTotalCents += cnyCents;
    let bucket = byDay.get(day);
    if (!bucket) {
      bucket = { day, items: [], cnyTotalCents: 0 };
      byDay.set(day, bucket);
    }
    bucket.items.push(sub);
    bucket.cnyTotalCents += cnyCents;
  };

  for (const sub of subs) {
    if (sub.status !== 'active') continue;
    const cycle = sub.billing_cycle ?? 'monthly';
    if (cycle === 'monthly') {
      pushHit(Math.min(sub.billing_day, daysCount), sub);
    } else if (cycle === 'yearly') {
      const targetMonth = Math.min(12, Math.max(1, sub.billing_month ?? 1)) - 1;
      if (targetMonth === monthIndex) {
        pushHit(Math.min(sub.billing_day, daysCount), sub);
      }
    } else if (cycle === 'quarterly') {
      const offset = Math.min(3, Math.max(1, sub.billing_month ?? 1)) - 1;
      if (monthIndex % 3 === offset) {
        pushHit(Math.min(sub.billing_day, daysCount), sub);
      }
    } else if (cycle === 'weekly') {
      const targetJsDay = sub.billing_day % 7; // 1=Mon..7=Sun -> 1..6,0
      for (let d = 1; d <= daysCount; d++) {
        if (new Date(year, monthIndex, d).getDay() === targetJsDay) {
          pushHit(d, sub);
        }
      }
    }
  }

  return {
    year,
    monthIndex,
    daysCount,
    firstWeekdayCol,
    byDay,
    monthTotalCents,
  };
}
