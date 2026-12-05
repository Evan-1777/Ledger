import type { Category, PaymentMethod } from '../lib/api';

export type RecordType = 'expense' | 'income' | 'transfer' | 'repayment';

export function targetChannels(type: RecordType, channels: PaymentMethod[]): PaymentMethod[] {
  if (type === 'expense') return channels;
  if (type === 'income' || type === 'transfer') {
    return channels.filter((c) => c.type === 'asset');
  }
  return channels.filter((c) => c.type === 'liability');
}

export function sourceChannels(
  type: RecordType,
  channels: PaymentMethod[],
  excludeTargetId?: number | null
): PaymentMethod[] {
  if (type === 'transfer') {
    return channels.filter((c) => c.type === 'asset' && c.id !== excludeTargetId);
  }
  if (type === 'repayment') {
    return channels.filter((c) => c.type === 'asset');
  }
  return [];
}

export function transferReady(channels: PaymentMethod[]): boolean {
  return channels.filter((c) => c.type === 'asset').length >= 2;
}

export function repaymentReady(channels: PaymentMethod[]): boolean {
  return channels.some((c) => c.type === 'liability');
}

export function categoryHasTags(category: Category | null | undefined): boolean {
  return Boolean(category && Array.isArray(category.tags) && category.tags.length > 0);
}

export function resolveRecordDescription(opts: {
  type: RecordType;
  rawDescription: string;
  categoryName?: string | null;
  tagName?: string | null;
}): string {
  const trimmed = opts.rawDescription.trim();
  if (trimmed) return trimmed;
  if (opts.type === 'transfer') return '账户转账';
  if (opts.type === 'repayment') return '债务偿还';
  const tag = opts.tagName?.trim();
  if (tag) return tag;
  const cat = opts.categoryName?.trim();
  if (cat) return cat;
  return opts.type === 'income' ? '收入' : '支出';
}

export function parsePositiveAmount(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const n = Number(trimmed);
  if (!Number.isFinite(n) || n <= 0) return null;
  return Math.round(n * 100) / 100;
}

export function parseFee(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return 0;
  const n = Number(trimmed);
  if (!Number.isFinite(n) || n < 0) return null;
  return Math.round(n * 100) / 100;
}
