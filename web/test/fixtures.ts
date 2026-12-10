import type { ExchangeRate, Transaction, TransactionWindowResponse } from '../src/lib/api';

export const defaultRate: ExchangeRate = { usd_cny: 7.25, updated_at: null, source: 'default' };

export function transactionWindow(items: Transaction[] = [], days = 30, next: number | null = null, olderAt: string | null = null): TransactionWindowResponse {
  return { items, window_days: days, has_more: next !== null, next_window_days: next, latest_older_at: olderAt };
}
