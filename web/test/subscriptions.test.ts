import { test, describe } from 'vitest';
import assert from 'node:assert/strict';
import {
  buildMonthRenewalSchedule,
  buildSubscriptionSections,
  calendarDayDiff,
  formatRenewalDate,
  mergeSubsetOrder,
  toCnyCents,
  nextRenewalDate,
  summarizeSubscriptions,
} from '../src/pages/subscriptionsUtils.ts';
import type { Subscription, SubscriptionGroup } from '../src/lib/api.ts';

const sub = (
  id: number,
  name: string,
  groupId: number | null,
  amountCents: number,
  billingDay: number,
  status: 'active' | 'paused' = 'active'
): Subscription => ({
  id,
  group_id: groupId,
  name,
  amount_cents: amountCents,
  amount: amountCents / 100,
  billing_day: billingDay,
  status,
  currency: 'CNY',
  sort_order: id,
  created_at: '2026-10-01T00:00:00Z',
});

const group = (id: number, name: string, sortOrder: number): SubscriptionGroup => ({
  id,
  name,
  sort_order: sortOrder,
  created_at: '2026-10-01T00:00:00Z',
});

const ymd = (date: Date) => [date.getFullYear(), date.getMonth() + 1, date.getDate()];

describe('subscriptionsUtils - nextRenewalDate', () => {
  test('moves to next month when the billing day already passed', () => {
    assert.deepStrictEqual(ymd(nextRenewalDate(1, new Date(2026, 9, 31))), [2026, 11, 1]);
    assert.deepStrictEqual(ymd(nextRenewalDate(5, new Date(2026, 9, 31))), [2026, 11, 5]);
  });

  test('keeps today when the billing day is today', () => {
    assert.deepStrictEqual(ymd(nextRenewalDate(31, new Date(2026, 9, 31))), [2026, 10, 31]);
  });

  test('rolls over into the next year', () => {
    assert.deepStrictEqual(ymd(nextRenewalDate(1, new Date(2026, 11, 31))), [2027, 1, 1]);
  });

  test('clamps day 31 to the last day of short months', () => {
    assert.deepStrictEqual(ymd(nextRenewalDate(31, new Date(2027, 1, 10))), [2027, 2, 28]);
    assert.deepStrictEqual(ymd(nextRenewalDate(31, new Date(2027, 3, 10))), [2027, 4, 30]);
  });

  test('does not mutate the supplied date', () => {
    const now = new Date(2026, 9, 31, 23, 59);
    nextRenewalDate(1, now);
    assert.deepStrictEqual(ymd(now), [2026, 10, 31]);
  });
});

describe('subscriptionsUtils - calendarDayDiff and formatRenewalDate', () => {
  test('counts whole days across month and year boundaries', () => {
    assert.strictEqual(calendarDayDiff(new Date(2026, 9, 31), new Date(2026, 10, 6)), 6);
    assert.strictEqual(calendarDayDiff(new Date(2026, 11, 31), new Date(2027, 0, 1)), 1);
    assert.strictEqual(calendarDayDiff(new Date(2026, 9, 31), new Date(2026, 9, 31, 23, 59)), 0);
  });

  test('formats the renewal date as month and day', () => {
    assert.strictEqual(formatRenewalDate(new Date(2026, 10, 5)), '11 月 5 日');
  });
});

describe('subscriptionsUtils - summarizeSubscriptions', () => {
  test('sums only active subscriptions and derives the annual estimate', () => {
    const subs = [
      sub(1, 'Netflix', 1, 6800, 31),
      sub(2, 'Spotify', 1, 1500, 5),
      sub(3, 'Notion', 2, 7200, 1),
      sub(4, 'Medium', 2, 3500, 31, 'paused'),
    ];
    const summary = summarizeSubscriptions(subs, new Date(2026, 9, 31));
    assert.strictEqual(summary.monthlyCents, 15500);
    assert.strictEqual(summary.annualCents, 186000);
    assert.strictEqual(summary.activeCount, 3);
    assert.strictEqual(summary.upcomingCents, 15500);
    assert.strictEqual(summary.upcomingCount, 3);
  });

  test('includes today through day 6 and excludes day 7 and later', () => {
    const subs = [
      sub(1, 'today', null, 1000, 31),
      sub(2, 'sixth', null, 2000, 6),
      sub(3, 'seventh', null, 4000, 7),
      sub(4, 'month-end', null, 500, 30),
    ];
    const summary = summarizeSubscriptions(subs, new Date(2026, 9, 31));
    assert.strictEqual(summary.upcomingCents, 3000);
    assert.strictEqual(summary.upcomingCount, 2);
    assert.strictEqual(summary.monthlyCents, 7500);
  });

  test('ignores paused subscriptions entirely', () => {
    const summary = summarizeSubscriptions(
      [sub(1, 'active', null, 1000, 31), sub(2, 'paused', null, 5000, 31, 'paused')],
      new Date(2026, 9, 31)
    );
    assert.deepStrictEqual(summary, {
      monthlyCents: 1000,
      annualCents: 12000,
      upcomingCents: 1000,
      upcomingCount: 1,
      activeCount: 1,
      hasActiveUsd: false,
    });
  });

  test('converts each active item to integer CNY cents consistently across totals and groups', () => {
    const now = new Date(2026, 9, 3);
    const yuan = sub(1, '人民币', 1, 1000, 3);
    const usd: Subscription = { ...sub(2, '美元', 1, 199, 7), currency: 'USD' };
    const paused: Subscription = { ...sub(3, '暂停', 1, 999, 7, 'paused'), currency: 'USD' };
    const items = [yuan, usd, paused];
    assert.strictEqual(toCnyCents(199, 'USD', 7.185), 1430);
    assert.strictEqual(toCnyCents(100, 'USD', 1.255), 126);
    assert.strictEqual(toCnyCents(1000, 'CNY', 8), 1000);
    assert.deepStrictEqual(summarizeSubscriptions(items, now, 7.185), {
      monthlyCents: 2430, annualCents: 29160, upcomingCents: 2430, upcomingCount: 2,
      activeCount: 2, hasActiveUsd: true,
    });
    assert.strictEqual(buildSubscriptionSections([group(1, '影音', 1)], items, 'all', 7.185)[0].monthlyCents, 2430);
    assert.strictEqual(summarizeSubscriptions([yuan, paused], now).hasActiveUsd, false);
  });

  test('keeps hidden subscriptions in their exact slots when sorting a visible subset', () => {
    assert.deepStrictEqual(mergeSubsetOrder([1, 2, 3, 4, 5], [1, 3, 5], [5, 1, 3]), [5, 2, 1, 4, 3]);
    assert.deepStrictEqual(mergeSubsetOrder([1, 2, 3, 4, 5], [2, 4], [4, 2]), [1, 4, 3, 2, 5]);
  });

  test('returns zeros for an empty list', () => {
    assert.deepStrictEqual(summarizeSubscriptions([], new Date(2026, 9, 31)), {
      monthlyCents: 0,
      annualCents: 0,
      upcomingCents: 0,
      upcomingCount: 0,
      activeCount: 0,
      hasActiveUsd: false,
    });
  });
});

describe('subscriptionsUtils - buildSubscriptionSections', () => {
  const groups = [
    group(2, '软件工具', 2),
    group(1, '影音娱乐', 1),
    group(4, '全暂停', 4),
    group(3, '空分组', 3),
  ];
  const subs = [
    sub(1, 'Netflix', 1, 2000, 20),
    sub(2, 'Spotify', 1, 1000, 5),
    sub(3, 'Adobe', 2, 3000, 15, 'paused'),
    sub(4, 'Medium', 4, 4000, 10, 'paused'),
    sub(5, '临时', null, 500, 1),
    sub(6, '旧订阅', null, 600, 2, 'paused'),
  ];

  test('orders groups and items by stored sort_order with ungrouped last', () => {
    const sections = buildSubscriptionSections(groups, subs, 'all');
    assert.deepStrictEqual(
      sections.map((section) => section.key),
      ['group-1', 'group-2', 'group-3', 'group-4', 'ungrouped']
    );
    assert.deepStrictEqual(
      sections[0].items.map((item) => item.name),
      ['Netflix', 'Spotify']
    );
    assert.strictEqual(sections[0].monthlyCents, 3000);
    assert.strictEqual(sections[0].activeCount, 2);
    assert.strictEqual(sections[1].monthlyCents, 0);
    assert.strictEqual(sections[2].totalCount, 0);
    assert.strictEqual(sections[4].monthlyCents, 500);
    assert.strictEqual(sections[4].totalCount, 2);
  });

  test('active filter drops empty, paused-only groups and paused items', () => {
    const sections = buildSubscriptionSections(groups, subs, 'active');
    assert.deepStrictEqual(
      sections.map((section) => section.key),
      ['group-1', 'ungrouped']
    );
    assert.ok(sections.every((section) => section.items.every((item) => item.status === 'active')));
    assert.deepStrictEqual(
      sections[1].items.map((item) => item.name),
      ['临时']
    );
  });

  test('paused filter keeps only paused rows and their groups', () => {
    const sections = buildSubscriptionSections(groups, subs, 'paused');
    assert.deepStrictEqual(
      sections.map((section) => section.key),
      ['group-2', 'group-4', 'ungrouped']
    );
    assert.ok(sections.every((section) => section.items.every((item) => item.status === 'paused')));
    assert.strictEqual(sections[0].activeCount, 0);
    assert.strictEqual(sections[0].monthlyCents, 0);
  });
});

describe('multi-cycle subscriptions', () => {
  test('normalizes weekly, quarterly, and yearly subscriptions into monthly equivalent cents', () => {
    const now = new Date(2026, 5, 10, 9, 0, 0); // 2026-06-10 (Wednesday)
    const subs = [
      {
        id: 1,
        group_id: null,
        name: '年付云盘',
        amount_cents: 12000,
        amount: 120,
        billing_day: 15,
        billing_cycle: 'yearly' as const,
        billing_month: 6,
        status: 'active' as const,
        currency: 'CNY' as const,
        sort_order: 1,
        created_at: '2026-01-01T00:00:00Z',
      },
      {
        id: 2,
        group_id: null,
        name: '季付会员',
        amount_cents: 9000,
        amount: 90,
        billing_day: 20,
        billing_cycle: 'quarterly' as const,
        billing_month: 1,
        status: 'active' as const,
        currency: 'CNY' as const,
        sort_order: 2,
        created_at: '2026-01-01T00:00:00Z',
      },
    ];
    const summary = summarizeSubscriptions(subs, now, 7.25);
    // 12000/12 = 1000, 9000/3 = 3000 -> total 4000 cents/month
    assert.strictEqual(summary.monthlyCents, 4000);
    // June 15 is 5 days from June 10 -> in 7-day upcoming window
    assert.strictEqual(summary.upcomingCount, 1);
    assert.strictEqual(summary.upcomingCents, 12000);
  });

  test('buildMonthRenewalSchedule aligns first weekday, clamps month-end, and aggregates multiple same-day subscriptions', () => {
    const subs = [
      {
        id: 1,
        group_id: null,
        name: 'iCloud+',
        amount_cents: 2100,
        amount: 21,
        billing_day: 31,
        billing_cycle: 'monthly' as const,
        status: 'active' as const,
        currency: 'CNY' as const,
        sort_order: 1,
        created_at: '2026-01-01T00:00:00Z',
      },
      {
        id: 2,
        group_id: null,
        name: 'ChatGPT',
        amount_cents: 2000,
        amount: 20,
        billing_day: 28,
        billing_cycle: 'monthly' as const,
        status: 'active' as const,
        currency: 'USD' as const,
        sort_order: 2,
        created_at: '2026-01-01T00:00:00Z',
      },
    ];
    // Feb 2027: 2027-02-01 is Monday (col 1), 28 days -> both day 31 & day 28 land on Feb 28!
    const sched = buildMonthRenewalSchedule(subs, 2027, 1, 7.25);
    assert.strictEqual(sched.firstWeekdayCol, 1);
    assert.strictEqual(sched.daysCount, 28);
    const day28 = sched.byDay.get(28);
    assert.ok(day28);
    assert.strictEqual(day28.items.length, 2);
    // 2100 + 2000 * 7.25 = 2100 + 14500 = 16600 cents
    assert.strictEqual(day28.cnyTotalCents, 16600);
    assert.strictEqual(sched.monthTotalCents, 16600);
  });
});
