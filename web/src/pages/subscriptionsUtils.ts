import type { Subscription, SubscriptionCurrency, SubscriptionGroup } from '../lib/api';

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

export function startOfLocalDay(now: Date): Date {
  return new Date(now.getFullYear(), now.getMonth(), now.getDate());
}

export function daysInMonth(year: number, monthIndex: number): number {
  return new Date(year, monthIndex + 1, 0).getDate();
}

/** Next billing date at local midnight; short months clamp to their last day. */
export function nextRenewalDate(billingDay: number, now: Date): Date {
  const today = startOfLocalDay(now);
  const year = today.getFullYear();
  const month = today.getMonth();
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
  // The stored rate has four decimal places; scale it before rounding half-cents.
  return Math.round(amountCents * Math.round(usdCnyRate * 10_000) / 10_000);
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
    const cnyCents = toCnyCents(sub.amount_cents, sub.currency, usdCnyRate);
    monthlyCents += cnyCents;
    const diff = calendarDayDiff(today, nextRenewalDate(sub.billing_day, now));
    if (diff >= 0 && diff <= 6) {
      upcomingCents += cnyCents;
      upcomingCount += 1;
    }
  }

  return { monthlyCents, annualCents: monthlyCents * 12, upcomingCents, upcomingCount, activeCount, hasActiveUsd };
}

export function mergeSubsetOrder(allGroupIds: number[], visibleIds: number[], reorderedVisibleIds: number[]): number[] {
  const visible = new Set(visibleIds);
  let index = 0;
  return allGroupIds.map((id) => visible.has(id) ? reorderedVisibleIds[index++] : id);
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
      monthlyCents: groupSubs.reduce((sum, sub) => (sub.status === 'active' ? sum + toCnyCents(sub.amount_cents, sub.currency, usdCnyRate) : sum), 0),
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
