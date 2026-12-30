import type { Category, PaymentMethod, Transaction, TransactionQuery } from '../lib/api';

export const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'] as const;

export interface DayInfo {
  primary: string;
  sub: string;
}

export function getDayInfo(dateStr: string, baseDate: Date = new Date()): DayInfo {
  try {
    const pad = (n: number) => String(n).padStart(2, '0');
    const todayStr = `${baseDate.getFullYear()}-${pad(baseDate.getMonth() + 1)}-${pad(baseDate.getDate())}`;

    const yesterday = new Date(baseDate);
    yesterday.setDate(yesterday.getDate() - 1);
    const yesterdayStr = `${yesterday.getFullYear()}-${pad(yesterday.getMonth() + 1)}-${pad(yesterday.getDate())}`;

    const parts = dateStr.split('-');
    if (parts.length === 3) {
      const year = parseInt(parts[0], 10);
      const month = parseInt(parts[1], 10);
      const day = parseInt(parts[2], 10);
      if (Number.isNaN(year) || Number.isNaN(month) || Number.isNaN(day)) {
        return { primary: dateStr, sub: '' };
      }
      const localDate = new Date(year, month - 1, day);
      const weekday = WEEKDAYS[localDate.getDay()];

      if (dateStr === todayStr) {
        return {
          primary: '今天',
          sub: `${month}月${day}日 ${weekday}`,
        };
      }
      if (dateStr === yesterdayStr) {
        return {
          primary: '昨天',
          sub: `${month}月${day}日 ${weekday}`,
        };
      }
      if (year !== baseDate.getFullYear()) {
        return {
          primary: `${year}年${month}月${day}日`,
          sub: weekday,
        };
      }
      return {
        primary: `${month}月${day}日`,
        sub: weekday,
      };
    }
    return { primary: dateStr, sub: '' };
  } catch {
    return { primary: dateStr, sub: '' };
  }
}

export function formatEarlierDate(iso: string, now = new Date()): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const year = date.getFullYear() === now.getFullYear() ? '' : `${date.getFullYear()}年`;
  return `${year}${date.getMonth() + 1}月${date.getDate()}日`;
}

export function formatTime(isoStr: string): string {
  try {
    const d = new Date(isoStr);
    if (Number.isNaN(d.getTime())) return '';
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  } catch {
    return '';
  }
}

export interface MetaItemInput {
  category_name?: string | null;
  tag_name?: string | null;
  payment_method_name?: string | null;
  source_payment_method_name?: string | null;
  type?: string | null;
  fee?: number | null;
  transacted_at?: string | null;
}

export function buildMetaParts(item: MetaItemInput): string[] {
  const metaParts: string[] = [];
  if (item.category_name) metaParts.push(item.category_name);
  if (item.tag_name) metaParts.push(item.tag_name);

  const isRepayment = item.type === 'repayment';
  const isTransfer = item.type === 'transfer';

  if (isTransfer || isRepayment) {
    if (item.source_payment_method_name && item.payment_method_name) {
      metaParts.push(`${item.source_payment_method_name} → ${item.payment_method_name}`);
    } else if (item.payment_method_name) {
      metaParts.push(`${isTransfer ? '转入' : '还入'} ${item.payment_method_name}`);
    }
  } else if (item.payment_method_name) {
    metaParts.push(item.payment_method_name);
  }

  if (isTransfer && item.fee && item.fee > 0) {
    metaParts.push(`手续费 ¥${item.fee.toFixed(2)}`);
  }

  if (item.transacted_at) {
    const timeStr = formatTime(item.transacted_at);
    if (timeStr) metaParts.push(timeStr);
  }

  return metaParts;
}

export function isRefunded(item: {
  refunded_at?: string | null;
  refund_amount_cents?: number;
}): boolean {
  return Boolean(item.refunded_at) || (item.refund_amount_cents ?? 0) > 0;
}

/** Resolved refund amount in positive Yuan (handles legacy payloads with only refunded_at). */
export function getRefundAmount(item: {
  amount: number;
  amount_cents?: number;
  refunded_at?: string | null;
  refund_amount?: number;
  refund_amount_cents?: number;
}): number {
  const absAmt = Math.abs(item.amount);
  if (typeof item.refund_amount_cents === 'number' && item.refund_amount_cents > 0) {
    return Math.min(absAmt, item.refund_amount_cents / 100);
  }
  if (typeof item.refund_amount === 'number' && item.refund_amount > 0) {
    return Math.min(absAmt, item.refund_amount);
  }
  if (item.refunded_at) {
    return absAmt;
  }
  return 0;
}

export function isFullyRefunded(item: {
  amount: number;
  amount_cents?: number;
  refunded_at?: string | null;
  refund_amount?: number;
  refund_amount_cents?: number;
}): boolean {
  const absAmt = Math.abs(item.amount);
  if (absAmt <= 0) return false;
  return getRefundAmount(item) >= absAmt - 0.0001;
}

export function isPartiallyRefunded(item: {
  amount: number;
  amount_cents?: number;
  refunded_at?: string | null;
  refund_amount?: number;
  refund_amount_cents?: number;
}): boolean {
  const refunded = getRefundAmount(item);
  return refunded > 0 && !isFullyRefunded(item);
}

/** Positive net effective amount after partial or full refund. */
export function getNetEffectiveAmount(item: {
  amount: number;
  amount_cents?: number;
  refunded_at?: string | null;
  refund_amount?: number;
  refund_amount_cents?: number;
}): number {
  const absAmt = Math.abs(item.amount);
  const refunded = getRefundAmount(item);
  return Math.max(0, Math.round((absAmt - refunded) * 100) / 100);
}

export function toLocalDateKey(isoStr: string): string {
  const d = new Date(isoStr);
  if (Number.isNaN(d.getTime())) return isoStr.slice(0, 10);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function toLocalMonthKey(date: Date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}`;
}

/** Number of local calendar days from target YYYY-MM-01 through today (inclusive). */
export function daysToCoverMonth(monthKey: string, now: Date = new Date()): number {
  const [yStr, mStr] = monthKey.split('-');
  const year = Number(yStr);
  const month = Number(mStr);
  if (!Number.isInteger(year) || !Number.isInteger(month) || month < 1 || month > 12) {
    return 30;
  }
  const monthStartUtc = Date.UTC(year, month - 1, 1);
  const todayUtc = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  const diff = Math.floor((todayUtc - monthStartUtc) / 86_400_000);
  return Math.max(1, diff + 1);
}

export function getMonthDaysCount(monthKey: string): number {
  const [yStr, mStr] = monthKey.split('-');
  const year = Number(yStr);
  const month = Number(mStr);
  if (!Number.isInteger(year) || !Number.isInteger(month) || month < 1 || month > 12) {
    return 30;
  }
  return new Date(year, month, 0).getDate();
}

export function listRecentMonths(now: Date = new Date(), count: number = 12): string[] {
  const result: string[] = [];
  for (let i = 0; i < count; i++) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    result.push(toLocalMonthKey(d));
  }
  return result;
}

export interface MonthlyStreamSummary {
  monthRows: Transaction[];
  dailyExpenseCents: number[];
  expenseCents: number;
  incomeCents: number;
  balanceCents: number;
}

/**
 * Slices transactions to the target local month (capped at today for current month)
 * and computes consistent daily & total effective net cents (excluding excluded categories,
 * refunded portions, transfers, and repayments).
 */
export function summarizeMonthTransactions(
  transactions: Transaction[],
  monthKey: string,
  excludedCategoryIds: ReadonlySet<number> = new Set(),
  now: Date = new Date()
): MonthlyStreamSummary {
  const daysCount = getMonthDaysCount(monthKey);
  const currentMonthKey = toLocalMonthKey(now);
  const todayKey = toLocalDateKey(now.toISOString());
  const capToday = monthKey === currentMonthKey;

  const dailyExpenseCents = Array<number>(daysCount).fill(0);
  const monthRows: Transaction[] = [];
  let expenseCents = 0;
  let incomeCents = 0;

  for (const tx of transactions) {
    const dateKey = toLocalDateKey(tx.transacted_at);
    if (!dateKey.startsWith(monthKey)) continue;
    if (capToday && dateKey > todayKey) continue;
    monthRows.push(tx);

    if (excludedCategoryIds.has(tx.category_id)) continue;
    const netCents = Math.round(getNetEffectiveAmount(tx) * 100);
    if (netCents <= 0) continue;

    if (tx.type === 'expense') {
      expenseCents += netCents;
      const dayIdx = Number(dateKey.slice(8, 10)) - 1;
      if (dayIdx >= 0 && dayIdx < daysCount) {
        dailyExpenseCents[dayIdx] += netCents;
      }
    } else if (tx.type === 'income') {
      incomeCents += netCents;
    }
  }

  return {
    monthRows,
    dailyExpenseCents,
    expenseCents,
    incomeCents,
    balanceCents: incomeCents - expenseCents,
  };
}

export interface TransactionDayGroup {
  dateKey: string;
  dayInfo: DayInfo;
  items: Transaction[];
  expenseTotal: number;
  incomeTotal: number;
}

export function groupTransactionsByDay(
  transactions: Transaction[],
  excludedCategoryIds: ReadonlySet<number> = new Set(),
  baseDate: Date = new Date()
): TransactionDayGroup[] {
  const groups = new Map<string, TransactionDayGroup>();

  for (const tx of transactions) {
    const key = toLocalDateKey(tx.transacted_at);
    let group = groups.get(key);
    if (!group) {
      group = {
        dateKey: key,
        dayInfo: getDayInfo(key, baseDate),
        items: [],
        expenseTotal: 0,
        incomeTotal: 0,
      };
      groups.set(key, group);
    }
    group.items.push(tx);

    if (excludedCategoryIds.has(tx.category_id)) {
      continue;
    }
    const netAmount = getNetEffectiveAmount(tx);
    if (netAmount <= 0) {
      continue;
    }
    if (tx.type === 'expense') {
      group.expenseTotal = Math.round((group.expenseTotal + netAmount) * 100) / 100;
    } else if (tx.type === 'income') {
      group.incomeTotal = Math.round((group.incomeTotal + netAmount) * 100) / 100;
    }
  }

  return Array.from(groups.values());
}

export function isUnfilteredQuery(query: TransactionQuery): boolean {
  return (
    (!query.type || query.type === 'all') &&
    !query.categoryId &&
    !query.tagId &&
    !query.paymentMethodId &&
    !(query.q && query.q.trim().length > 0)
  );
}

const TYPE_LABELS: Record<string, string> = {
  expense: '支出',
  income: '收入',
  transfer: '转账',
  repayment: '还款',
};

export function buildQuerySummary(
  query: TransactionQuery,
  categories: Category[],
  paymentMethods: PaymentMethod[]
): string[] {
  const parts: string[] = [];
  if (query.type && query.type !== 'all') {
    parts.push(TYPE_LABELS[query.type] ?? query.type);
  }
  if (query.categoryId) {
    const cat = categories.find((c) => c.id === query.categoryId);
    if (cat) {
      parts.push(cat.name);
      if (query.tagId) {
        const tag = cat.tags.find((t) => t.id === query.tagId);
        if (tag) parts.push(tag.name);
      }
    }
  }
  if (query.paymentMethodId) {
    const pm = paymentMethods.find((p) => p.id === query.paymentMethodId);
    if (pm) parts.push(pm.name);
  }
  const keyword = query.q?.trim();
  if (keyword) {
    parts.push(`搜索「${keyword}」`);
  }
  return parts;
}

export { formatAmount } from '../lib/format.ts';
export type { FormattedAmount } from '../lib/format.ts';
