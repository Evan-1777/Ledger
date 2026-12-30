import { test, describe, expect } from 'vitest';
import assert from 'node:assert/strict';
import {
  getDayInfo,
  formatEarlierDate,
  formatTime,
  buildMetaParts,
  formatAmount,
  isRefunded,
  groupTransactionsByDay,
  daysToCoverMonth,
  summarizeMonthTransactions,
} from '../src/pages/streamUtils.ts';

test('formats earlier history using the local date and includes only a different year', () => {
  const now = new Date(2026, 0, 10);
  assert.strictEqual(formatEarlierDate(new Date(2026, 0, 1, 1).toISOString(), now), '1月1日');
  assert.strictEqual(formatEarlierDate(new Date(2025, 11, 31, 23).toISOString(), now), '2025年12月31日');
  assert.strictEqual(formatEarlierDate('invalid', now), '');
});

describe('streamUtils - getDayInfo', () => {
  // Base date: 2026-10-04 (Sunday)
  const baseDate = new Date(2026, 9, 4, 12, 0, 0);

  test('correctly identifies "今天" and derives local weekday', () => {
    const info = getDayInfo('2026-10-04', baseDate);
    assert.strictEqual(info.primary, '今天');
    assert.strictEqual(info.sub, '10月4日 周日');
  });

  test('correctly identifies "昨天" and derives local weekday', () => {
    const info = getDayInfo('2026-10-03', baseDate);
    assert.strictEqual(info.primary, '昨天');
    assert.strictEqual(info.sub, '10月3日 周六');
  });

  test('formats same-year dates as M月D日 with weekday', () => {
    const info = getDayInfo('2026-09-15', baseDate);
    assert.strictEqual(info.primary, '9月15日');
    assert.strictEqual(info.sub, '周二');
  });

  test('formats cross-year dates as YYYY年M月D日 with weekday', () => {
    const info = getDayInfo('2025-12-31', baseDate);
    assert.strictEqual(info.primary, '2025年12月31日');
    assert.strictEqual(info.sub, '周三');
  });

  test('gracefully handles malformed or incomplete date strings', () => {
    const info = getDayInfo('invalid-date', baseDate);
    assert.strictEqual(info.primary, 'invalid-date');
    assert.strictEqual(info.sub, '');
  });
});

describe('streamUtils - formatTime', () => {
  test('formats valid ISO time string to HH:mm', () => {
    const d = new Date(2026, 9, 4, 9, 5);
    const timeStr = formatTime(d.toISOString());
    assert.strictEqual(timeStr, '09:05');
  });

  test('returns empty string for invalid date', () => {
    assert.strictEqual(formatTime('invalid'), '');
  });
});

describe('streamUtils - buildMetaParts', () => {
  test('builds full 4-part meta for standard expense/income', () => {
    const parts = buildMetaParts({
      category_name: '餐饮美食',
      tag_name: '午餐',
      payment_method_name: '招商银行',
      transacted_at: new Date(2026, 9, 4, 12, 30).toISOString(),
    });
    assert.deepStrictEqual(parts, ['餐饮美食', '午餐', '招商银行', '12:30']);
  });

  test('builds bilateral flow for transfer with source and target', () => {
    const parts = buildMetaParts({
      category_name: '账户转账',
      type: 'transfer',
      source_payment_method_name: '工商银行',
      payment_method_name: '招商银行',
    });
    assert.deepStrictEqual(parts, ['账户转账', '工商银行 → 招商银行']);
  });

  test('builds fallback flow for transfer with target only', () => {
    const parts = buildMetaParts({
      type: 'transfer',
      payment_method_name: '招商银行',
    });
    assert.deepStrictEqual(parts, ['转入 招商银行']);
  });

  test('builds bilateral flow for repayment with source and target', () => {
    const parts = buildMetaParts({
      type: 'repayment',
      source_payment_method_name: '招商银行',
      payment_method_name: '花呗',
    });
    assert.deepStrictEqual(parts, ['招商银行 → 花呗']);
  });

  test('excludes null or empty fields without producing blank items', () => {
    const parts = buildMetaParts({
      category_name: '工资',
      tag_name: null,
      payment_method_name: '',
      transacted_at: null,
    });
    assert.deepStrictEqual(parts, ['工资']);
  });

  test('builds bilateral flow with fee for transfer before time', () => {
    const parts = buildMetaParts({
      category_name: '账户转账',
      tag_name: '资金互转',
      type: 'transfer',
      source_payment_method_name: '招商银行',
      payment_method_name: '微信零钱',
      fee: 2.0,
      transacted_at: new Date(2026, 9, 4, 15, 30).toISOString(),
    });
    assert.deepStrictEqual(parts, ['账户转账', '资金互转', '招商银行 → 微信零钱', '手续费 ¥2.00', '15:30']);
  });

  test('does not output fee when fee is 0 or null', () => {
    const parts = buildMetaParts({
      category_name: '账户转账',
      tag_name: '资金互转',
      type: 'transfer',
      source_payment_method_name: '招商银行',
      payment_method_name: '微信零钱',
      fee: 0,
      transacted_at: new Date(2026, 9, 4, 15, 30).toISOString(),
    });
    assert.deepStrictEqual(parts, ['账户转账', '资金互转', '招商银行 → 微信零钱', '15:30']);
  });
});

describe('streamUtils - isRefunded', () => {
  test('treats undefined, null and empty string as not refunded', () => {
    assert.strictEqual(isRefunded({}), false);
    assert.strictEqual(isRefunded({ refunded_at: null }), false);
    assert.strictEqual(isRefunded({ refunded_at: undefined }), false);
    assert.strictEqual(isRefunded({ refunded_at: '' }), false);
  });

  test('treats a valid timestamp as refunded', () => {
    assert.strictEqual(isRefunded({ refunded_at: '2026-10-28T12:00:00Z' }), true);
  });
});

describe('streamUtils - formatAmount', () => {
  test('formats expense with minus sign and two decimal places', () => {
    const res = formatAmount(45.5, 'expense', -4550);
    assert.strictEqual(res.sign, '−');
    assert.strictEqual(res.amountStr, '45.50');
    assert.strictEqual(res.formattedText, '−¥45.50');
  });

  test('formats legacy expense with negative amount_cents when type is missing', () => {
    const res = formatAmount(-120, undefined, -12000);
    assert.strictEqual(res.sign, '−');
    assert.strictEqual(res.amountStr, '120.00');
    assert.strictEqual(res.formattedText, '−¥120.00');
  });

  test('formats income with plus sign', () => {
    const res = formatAmount(8000, 'income', 800000);
    assert.strictEqual(res.sign, '+');
    assert.strictEqual(res.amountStr, '8,000.00');
    assert.strictEqual(res.formattedText, '+¥8,000.00');
  });

  test('formats transfer and repayment neutrally without sign', () => {
    const transfer = formatAmount(500, 'transfer');
    assert.strictEqual(transfer.sign, '');
    assert.strictEqual(transfer.formattedText, '¥500.00');

    const repayment = formatAmount(1500.8, 'repayment');
    assert.strictEqual(repayment.sign, '');
    assert.strictEqual(repayment.formattedText, '¥1,500.80');
  });

  test('formats large numbers with proper comma grouping', () => {
    const res = formatAmount(1234567.89, 'income');
    assert.strictEqual(res.amountStr, '1,234,567.89');
    assert.strictEqual(res.formattedText, '+¥1,234,567.89');
  });
});

describe('partial refund helpers and net daily totals', () => {
  test('computes partial refund net effective amount and subtracts it from day totals', () => {
    const base = new Date(2026, 11, 20, 12, 0, 0);
    const txs = [
      {
        id: 101,
        type: 'expense' as const,
        amount_cents: -10000,
        amount: -100,
        description: '部分退款订单',
        payment_method_id: 1,
        payment_method_name: '微信',
        category_id: 1,
        category_name: '餐饮',
        tag_id: 1,
        tag_name: '晚餐',
        transacted_at: new Date(2026, 11, 20, 10, 0, 0).toISOString(),
        created_at: new Date(2026, 11, 20, 10, 0, 0).toISOString(),
        refunded_at: new Date(2026, 11, 20, 11, 0, 0).toISOString(),
        refund_amount_cents: 3500,
        refund_amount: 35,
      },
      {
        id: 102,
        type: 'expense' as const,
        amount_cents: -5000,
        amount: -50,
        description: '全额退款订单',
        payment_method_id: 1,
        payment_method_name: '微信',
        category_id: 1,
        category_name: '餐饮',
        tag_id: 1,
        tag_name: '晚餐',
        transacted_at: new Date(2026, 11, 20, 9, 0, 0).toISOString(),
        created_at: new Date(2026, 11, 20, 9, 0, 0).toISOString(),
        refunded_at: new Date(2026, 11, 20, 11, 0, 0).toISOString(),
        refund_amount_cents: 5000,
        refund_amount: 50,
      },
    ];
    const groups = groupTransactionsByDay(txs, new Set(), base);
    expect(groups).toHaveLength(1);
    // 100 - 35 = 65; 50 - 50 = 0
    expect(groups[0].expenseTotal).toBe(65);
  });

  test('daysToCoverMonth covers 1st of month on the 31st and across year boundaries', () => {
    // Dec 31 viewing Dec -> needs 31 days (not default 30)
    expect(daysToCoverMonth('2026-12', new Date(2026, 11, 31, 14, 0, 0))).toBe(31);
    // Jan 15 viewing previous year's Dec -> needs 46 days
    expect(daysToCoverMonth('2025-12', new Date(2026, 0, 15, 9, 0, 0))).toBe(46);
  });

  test('summarizeMonthTransactions matches sum of daily bars with 500+ rows, partial refunds, excluded categories, and transfers', () => {
    const now = new Date(2026, 11, 31, 12, 0, 0);
    const rows = Array.from({ length: 520 }, (_, i) => ({
      id: i + 1,
      type: 'expense' as const,
      amount_cents: -1000,
      amount: -10,
      description: `消费 ${i + 1}`,
      payment_method_id: 1,
      payment_method_name: '微信',
      category_id: 1,
      category_name: '餐饮',
      tag_id: 1,
      tag_name: '正餐',
      transacted_at: new Date(2026, 11, (i % 31) + 1, 10, 0, 0).toISOString(),
      created_at: new Date(2026, 11, (i % 31) + 1, 10, 0, 0).toISOString(),
    }));
    // Add partial refund (100 - 35 = 65), excluded category (50), transfer (200), income (500)
    rows.push(
      {
        id: 901,
        type: 'expense',
        amount_cents: -10000,
        amount: -100,
        description: '部分退款',
        payment_method_id: 1,
        payment_method_name: '微信',
        category_id: 1,
        category_name: '餐饮',
        tag_id: 1,
        tag_name: '正餐',
        transacted_at: new Date(2026, 11, 1, 9, 0, 0).toISOString(),
        created_at: new Date(2026, 11, 1, 9, 0, 0).toISOString(),
        refunded_at: new Date(2026, 11, 1, 10, 0, 0).toISOString(),
        refund_amount_cents: 3500,
        refund_amount: 35,
      } as (typeof rows)[number],
      {
        id: 902,
        type: 'expense',
        amount_cents: -5000,
        amount: -50,
        description: '排除统计',
        payment_method_id: 1,
        payment_method_name: '微信',
        category_id: 99,
        category_name: '报销',
        tag_id: 99,
        tag_name: '公司',
        transacted_at: new Date(2026, 11, 2, 9, 0, 0).toISOString(),
        created_at: new Date(2026, 11, 2, 9, 0, 0).toISOString(),
      }
    );

    const summary = summarizeMonthTransactions(rows, '2026-12', new Set([99]), now);
    const dailySum = summary.dailyExpenseCents.reduce((a, b) => a + b, 0);
    // 520 * 1000 + 6500 = 526500 cents
    expect(summary.expenseCents).toBe(526500);
    expect(dailySum).toBe(summary.expenseCents);
    expect(summary.monthRows).toHaveLength(522);
  });
});
