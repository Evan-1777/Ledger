import { kvStorage } from '../native/storage';
import type { Category, PaymentMethod, StatsSummary, Transaction } from './api';

export const CACHE_VERSION = 1;

export const CACHE_KEYS = {
  config: 'ledger_snapshot_config',
  transactions: 'ledger_snapshot_transactions',
  stats: 'ledger_snapshot_stats',
} as const;

export interface CacheEnvelope<T> {
  version: number;
  server: string;
  data: T;
}

export interface ConfigSnapshot {
  categories: Category[];
  paymentMethods: PaymentMethod[];
}

export interface ColdStartSnapshots {
  config: ConfigSnapshot | null;
  transactions: Transaction[] | null;
  stats: StatsSummary | null;
}

export function resolveServerKey(serverUrl: string | null | undefined): string {
  const trimmed = serverUrl?.trim();
  return trimmed ? trimmed.replace(/\/+$/, '') : 'same-origin';
}

export async function readSnapshot<T>(key: string, serverKey: string): Promise<T | null> {
  try {
    const raw = await kvStorage.get(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<CacheEnvelope<T>>;
    if (
      !parsed ||
      typeof parsed !== 'object' ||
      parsed.version !== CACHE_VERSION ||
      parsed.server !== serverKey ||
      !('data' in parsed) ||
      parsed.data === undefined
    ) {
      return null;
    }
    return parsed.data as T;
  } catch {
    return null;
  }
}

export async function writeSnapshot<T>(key: string, serverKey: string, data: T): Promise<void> {
  try {
    const envelope: CacheEnvelope<T> = {
      version: CACHE_VERSION,
      server: serverKey,
      data,
    };
    await kvStorage.set(key, JSON.stringify(envelope));
  } catch {
    // Best-effort write-through; never block main flow
  }
}

export async function readAllSnapshots(serverKey: string): Promise<ColdStartSnapshots> {
  const [config, transactions, stats] = await Promise.all([
    readSnapshot<ConfigSnapshot>(CACHE_KEYS.config, serverKey),
    readSnapshot<Transaction[]>(CACHE_KEYS.transactions, serverKey),
    readSnapshot<StatsSummary>(CACHE_KEYS.stats, serverKey),
  ]);
  return { config, transactions, stats };
}

export async function clearAllSnapshots(): Promise<void> {
  await Promise.all([
    kvStorage.remove(CACHE_KEYS.config),
    kvStorage.remove(CACHE_KEYS.transactions),
    kvStorage.remove(CACHE_KEYS.stats),
  ]);
}
