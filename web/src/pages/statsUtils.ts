import type { Category } from '../lib/api';

export type StatsRangePreset = 'week' | 'month' | 'lastMonth' | 'last30' | 'custom';

export interface DateRange {
  start: string;
  end: string;
  days: number;
}

export function formatYmd(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function parseYmd(ymd: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd.trim());
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  const d = new Date(year, month - 1, day);
  if (d.getFullYear() !== year || d.getMonth() !== month - 1 || d.getDate() !== day) {
    return null;
  }
  return d;
}

export function diffDaysInclusive(startYmd: string, endYmd: string): number {
  const s = parseYmd(startYmd);
  const e = parseYmd(endYmd);
  if (!s || !e) return 1;
  const ms = Date.UTC(e.getFullYear(), e.getMonth(), e.getDate()) -
    Date.UTC(s.getFullYear(), s.getMonth(), s.getDate());
  return Math.max(1, Math.floor(ms / 86400000) + 1);
}

export function resolveStatsRange(
  preset: StatsRangePreset,
  custom?: { start?: string; end?: string },
  now: Date = new Date()
): DateRange {
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());

  if (preset === 'week') {
    const dayOfWeek = today.getDay(); // 0=Sun..6=Sat
    const offsetToMonday = dayOfWeek === 0 ? 6 : dayOfWeek - 1;
    const startDate = new Date(today.getFullYear(), today.getMonth(), today.getDate() - offsetToMonday);
    const start = formatYmd(startDate);
    const end = formatYmd(today);
    return { start, end, days: diffDaysInclusive(start, end) };
  }

  if (preset === 'month') {
    const startDate = new Date(today.getFullYear(), today.getMonth(), 1);
    const start = formatYmd(startDate);
    const end = formatYmd(today);
    return { start, end, days: diffDaysInclusive(start, end) };
  }

  if (preset === 'lastMonth') {
    const startDate = new Date(today.getFullYear(), today.getMonth() - 1, 1);
    const endDate = new Date(today.getFullYear(), today.getMonth(), 0);
    const start = formatYmd(startDate);
    const end = formatYmd(endDate);
    return { start, end, days: diffDaysInclusive(start, end) };
  }

  if (preset === 'last30') {
    const startDate = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 29);
    const start = formatYmd(startDate);
    const end = formatYmd(today);
    return { start, end, days: 30 };
  }

  // custom
  const fallbackStart = formatYmd(new Date(today.getFullYear(), today.getMonth(), 1));
  const fallbackEnd = formatYmd(today);
  const s = custom?.start && parseYmd(custom.start) ? custom.start : fallbackStart;
  const e = custom?.end && parseYmd(custom.end) ? custom.end : fallbackEnd;
  if (s > e) {
    return { start: e, end: s, days: diffDaysInclusive(e, s) };
  }
  return { start: s, end: e, days: diffDaysInclusive(s, e) };
}

export function statsRangeLabel(preset: StatsRangePreset, range: DateRange): string {
  switch (preset) {
    case 'week':
      return '本周';
    case 'month':
      return '本月';
    case 'lastMonth':
      return '上月';
    case 'last30':
      return '近 30 天';
    case 'custom':
      return `${range.start} 至 ${range.end}`;
  }
}

export function buildStatsDimensionSummary(
  query: { categoryId?: number; tagId?: number },
  categories: Category[]
): string {
  if (!query.categoryId) return '全部维度';
  const cat = categories.find((c) => c.id === query.categoryId);
  if (!cat) return '全部维度';
  if (query.tagId) {
    const tag = cat.tags.find((t) => t.id === query.tagId);
    if (tag) return `${cat.name} · ${tag.name}`;
  }
  return cat.name;
}

export function dailyAverage(amount: number, days: number): number {
  if (!Number.isFinite(amount)) return 0;
  return amount / Math.max(1, Math.floor(days));
}

export function monthOverMonth(current: number, previous: number): number | null {
  if (!Number.isFinite(current) || !Number.isFinite(previous) || previous <= 0) {
    return null;
  }
  return ((current - previous) / previous) * 100;
}

export function ratioOf(part: number, total: number): number {
  if (!Number.isFinite(part) || !Number.isFinite(total) || total <= 0) {
    return 0;
  }
  return (part / total) * 100;
}

export function trendLabel(monthStr: string): string {
  const parts = monthStr.split('-');
  if (parts.length >= 2) {
    const m = Number(parts[1]);
    if (Number.isFinite(m) && m >= 1 && m <= 12) {
      return `${m}月`;
    }
  }
  return monthStr;
}
