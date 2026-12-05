import { describe, expect, test } from 'vitest';
import {
  buildStatsDimensionSummary,
  dailyAverage,
  monthOverMonth,
  ratioOf,
  resolveStatsRange,
  statsRangeLabel,
  trendLabel,
} from '../src/pages/statsUtils';
import {
  categoryHasTags,
  parseFee,
  parsePositiveAmount,
  repaymentReady,
  resolveRecordDescription,
  sourceChannels,
  targetChannels,
  transferReady,
} from '../src/pages/recordRules';
import {
  buildQuerySummary,
  groupTransactionsByDay,
  isUnfilteredQuery,
} from '../src/pages/streamUtils';
import type { Category, PaymentMethod, Transaction } from '../src/lib/api';

const makeChannel = (id: number, name: string, type: 'asset' | 'liability'): PaymentMethod => ({
  id,
  name,
  sort_order: id,
  type,
  initial_balance: 0,
  credit_limit: type === 'liability' ? 10000 : 0,
  created_at: '2026-01-01T00:00:00Z',
});

const makeCategory = (id: number, name: string, tags: string[] = []): Category => ({
  id,
  name,
  sort_order: id,
  type: 'expense',
  exclude_from_stats: false,
  created_at: '2026-01-01T00:00:00Z',
  tags: tags.map((t, i) => ({
    id: id * 10 + i + 1,
    category_id: id,
    name: t,
    sort_order: i + 1,
    created_at: '2026-01-01T00:00:00Z',
  })),
});

describe('statsUtils', () => {
  // 2026-10-15 (Thursday)
  const now = new Date(2026, 9, 15, 10, 0, 0);

  test('resolves week, month, lastMonth, last30, and custom ranges accurately', () => {
    expect(resolveStatsRange('week', undefined, now)).toEqual({
      start: '2026-10-12',
      end: '2026-10-15',
      days: 4,
    });
    expect(resolveStatsRange('month', undefined, now)).toEqual({
      start: '2026-10-01',
      end: '2026-10-15',
      days: 15,
    });
    expect(resolveStatsRange('lastMonth', undefined, now)).toEqual({
      start: '2026-09-01',
      end: '2026-09-30',
      days: 30,
    });
    expect(resolveStatsRange('last30', undefined, now)).toEqual({
      start: '2026-09-16',
      end: '2026-10-15',
      days: 30,
    });
    const custom = resolveStatsRange('custom', { start: '2026-10-01', end: '2026-10-10' }, now);
    expect(custom).toEqual({ start: '2026-10-01', end: '2026-10-10', days: 10 });
    expect(statsRangeLabel('custom', custom)).toBe('2026-10-01 至 2026-10-10');
  });

  test('computes dailyAverage, monthOverMonth, ratioOf, trendLabel, and dimension summary', () => {
    expect(dailyAverage(300, 10)).toBe(30);
    expect(dailyAverage(300, 0)).toBe(300);

    expect(monthOverMonth(120, 100)).toBeCloseTo(20);
    expect(monthOverMonth(80, 100)).toBeCloseTo(-20);
    expect(monthOverMonth(120, 0)).toBeNull();

    expect(ratioOf(25, 100)).toBe(25);
    expect(ratioOf(25, 0)).toBe(0);
    expect(trendLabel('2026-09')).toBe('9月');

    const cats = [makeCategory(1, '餐饮', ['早餐', '咖啡'])];
    expect(buildStatsDimensionSummary({}, cats)).toBe('全部维度');
    expect(buildStatsDimensionSummary({ categoryId: 1 }, cats)).toBe('餐饮');
    expect(buildStatsDimensionSummary({ categoryId: 1, tagId: 12 }, cats)).toBe('餐饮 · 咖啡');
  });
});

describe('recordRules', () => {
  const channels = [
    makeChannel(1, '招商储蓄卡', 'asset'),
    makeChannel(2, '微信零钱', 'asset'),
    makeChannel(3, '招行信用卡', 'liability'),
  ];

  test('enforces target/source channel pools and readiness guards', () => {
    expect(targetChannels('expense', channels).map((c) => c.id)).toEqual([1, 2, 3]);
    expect(targetChannels('income', channels).map((c) => c.id)).toEqual([1, 2]);
    expect(targetChannels('transfer', channels).map((c) => c.id)).toEqual([1, 2]);
    expect(targetChannels('repayment', channels).map((c) => c.id)).toEqual([3]);

    expect(sourceChannels('transfer', channels, 1).map((c) => c.id)).toEqual([2]);
    expect(sourceChannels('repayment', channels).map((c) => c.id)).toEqual([1, 2]);
    expect(sourceChannels('expense', channels)).toEqual([]);

    expect(transferReady(channels)).toBe(true);
    expect(transferReady([channels[0], channels[2]])).toBe(false);
    expect(repaymentReady(channels)).toBe(true);
    expect(repaymentReady([channels[0]])).toBe(false);
  });

  test('checks category tags and resolves fallback descriptions for empty notes', () => {
    expect(categoryHasTags(makeCategory(1, '空分类', []))).toBe(false);
    expect(categoryHasTags(makeCategory(2, '餐饮', ['早餐']))).toBe(true);

    expect(
      resolveRecordDescription({
        type: 'expense',
        rawDescription: '  冰美式  ',
        categoryName: '餐饮',
        tagName: '咖啡',
      })
    ).toBe('冰美式');
    expect(
      resolveRecordDescription({
        type: 'expense',
        rawDescription: '   ',
        categoryName: '餐饮',
        tagName: '早餐',
      })
    ).toBe('早餐');
    expect(
      resolveRecordDescription({
        type: 'income',
        rawDescription: '',
        categoryName: '工资',
        tagName: '',
      })
    ).toBe('工资');
    expect(resolveRecordDescription({ type: 'transfer', rawDescription: '' })).toBe('账户转账');
    expect(resolveRecordDescription({ type: 'repayment', rawDescription: '' })).toBe('债务偿还');

    expect(parsePositiveAmount('12.34')).toBe(12.34);
    expect(parsePositiveAmount('0')).toBeNull();
    expect(parsePositiveAmount('-5')).toBeNull();
    expect(parseFee('')).toBe(0);
    expect(parseFee('2.5')).toBe(2.5);
    expect(parseFee('-1')).toBeNull();
  });
});

describe('streamUtils grouping and filter helpers', () => {
  const baseDate = new Date(2026, 9, 15, 12, 0, 0);
  const tx = (overrides: Partial<Transaction>): Transaction => ({
    id: 1,
    type: 'expense',
    amount_cents: -3000,
    amount: 30,
    description: '午餐',
    payment_method_id: 1,
    payment_method_name: '招商储蓄卡',
    category_id: 1,
    category_name: '餐饮',
    tag_id: 11,
    tag_name: '午餐',
    transacted_at: new Date(2026, 9, 15, 12, 30).toISOString(),
    created_at: new Date(2026, 9, 15, 12, 30).toISOString(),
    ...overrides,
  });

  test('groupTransactionsByDay excludes refunded transactions and exclude_from_stats categories', () => {
    const groups = groupTransactionsByDay(
      [
        tx({ id: 1, type: 'expense', amount: 30, category_id: 1 }),
        tx({ id: 2, type: 'expense', amount: 50, category_id: 1, refunded_at: '2026-10-15T14:00:00Z' }),
        tx({ id: 3, type: 'expense', amount: 200, category_id: 99 }),
        tx({ id: 4, type: 'income', amount: 100, category_id: 2 }),
        tx({ id: 5, type: 'transfer', amount: 500, category_id: 100 }),
      ],
      new Set([99]),
      baseDate
    );

    expect(groups).toHaveLength(1);
    expect(groups[0].dayInfo.primary).toBe('今天');
    expect(groups[0].items).toHaveLength(5);
    expect(groups[0].expenseTotal).toBe(30);
    expect(groups[0].incomeTotal).toBe(100);
  });

  test('isUnfilteredQuery and buildQuerySummary reflect active criteria', () => {
    expect(isUnfilteredQuery({})).toBe(true);
    expect(isUnfilteredQuery({ type: 'all', q: '   ' })).toBe(true);
    expect(isUnfilteredQuery({ type: 'expense' })).toBe(false);
    expect(isUnfilteredQuery({ q: '咖啡' })).toBe(false);

    const cats = [makeCategory(1, '餐饮', ['咖啡'])];
    const pms = [makeChannel(3, '招行信用卡', 'liability')];
    expect(
      buildQuerySummary(
        { type: 'expense', categoryId: 1, tagId: 11, paymentMethodId: 3, q: '拿铁' },
        cats,
        pms
      )
    ).toEqual(['支出', '餐饮', '咖啡', '招行信用卡', '搜索「拿铁」']);
  });
});
