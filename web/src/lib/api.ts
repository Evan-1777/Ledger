import {
  ApiError,
  httpRequest,
  onUnauthorized,
  setHttpAuthToken,
  setHttpServerUrl,
} from '../native/http';
import { tokenStorage } from '../native/storage';

export { ApiError, onUnauthorized, setHttpAuthToken, setHttpServerUrl };

export interface PaymentMethod {
  id: number;
  name: string;
  sort_order: number;
  type: 'asset' | 'liability';
  initial_balance: number;
  credit_limit: number;
  created_at: string;
}

export interface Tag {
  id: number;
  category_id: number;
  name: string;
  sort_order: number;
  created_at: string;
}

export interface Category {
  id: number;
  name: string;
  sort_order: number;
  type: 'expense' | 'income' | 'system';
  exclude_from_stats?: boolean;
  created_at: string;
  tags: Tag[];
}

export interface Transaction {
  id: number;
  type: 'expense' | 'income' | 'repayment' | 'transfer';
  amount_cents: number;
  amount: number;
  fee_cents?: number;
  fee?: number;
  description: string;
  payment_method_id: number;
  payment_method_name: string;
  source_payment_method_id?: number;
  source_payment_method_name?: string;
  category_id: number;
  category_name: string;
  tag_id: number;
  tag_name: string;
  transacted_at: string;
  created_at: string;
  refunded_at?: string | null;
}

export interface TransactionWindowResponse {
  items: Transaction[];
  window_days: number;
  has_more: boolean;
  next_window_days: number | null;
  latest_older_at: string | null;
}

export interface TransactionQuery {
  type?: 'all' | 'expense' | 'income' | 'repayment' | 'transfer';
  categoryId?: number;
  tagId?: number;
  paymentMethodId?: number;
  q?: string;
  limit?: number;
  all?: boolean;
}

export interface TagStat {
  id: number;
  name: string;
  amount: number;
  percentage: number;
}

export interface CategoryStat {
  id: number;
  name: string;
  amount: number;
  percentage: number;
  tags: TagStat[];
}

export interface PaymentMethodStat {
  id: number;
  name: string;
  amount: number;
  percentage: number;
}

export interface MonthlyTrend {
  month: string;
  expense: number;
  income: number;
}

export interface AssetChannelStat {
  id: number;
  name: string;
  type: string;
  remaining_balance: number;
  initial_balance: number;
  percentage: number;
}

export interface LiabilityChannelStat {
  id: number;
  name: string;
  type: string;
  current_debt: number;
  initial_debt: number;
  credit_limit: number;
  remaining_credit: number;
  usage_rate: number;
}

export interface SubscriptionGroup {
  id: number;
  name: string;
  sort_order: number;
  created_at: string;
}

export type SubscriptionCurrency = 'CNY' | 'USD';

export interface ExchangeRate {
  usd_cny: number;
  updated_at: string | null;
  source: 'default' | 'manual' | 'sync';
}

export interface Subscription {
  id: number;
  group_id: number | null;
  name: string;
  amount_cents: number;
  amount: number;
  billing_day: number;
  status: 'active' | 'paused';
  currency: SubscriptionCurrency;
  sort_order: number;
  created_at: string;
}

export interface SubscriptionInput {
  name: string;
  group_id: number | null;
  amount: number;
  billing_day: number;
  status: 'active' | 'paused';
  currency?: SubscriptionCurrency;
}

export interface AssetSummary {
  total_assets: number;
  total_liabilities: number;
  net_assets: number;
  asset_channels: AssetChannelStat[];
  liability_channels: LiabilityChannelStat[];
}

export interface StatsSummary {
  week_expense: number;
  week_income: number;
  month_expense: number;
  month_income: number;
  last_month_expense: number;
  last_month_income: number;
  month_balance: number;
  savings_rate: number;
  category_distribution: CategoryStat[];
  income_category_distribution: CategoryStat[];
  payment_distribution: PaymentMethodStat[];
  income_payment_distribution: PaymentMethodStat[];
  monthly_trends: MonthlyTrend[];
  asset_summary: AssetSummary;
}

export interface RangeStats {
  days: number;
  expense: number;
  income: number;
  balance: number;
  previous_expense: number;
  previous_income: number;
  expense_count: number;
  income_count: number;
  category_distribution: CategoryStat[];
  income_category_distribution: CategoryStat[];
  payment_distribution: PaymentMethodStat[];
  income_payment_distribution: PaymentMethodStat[];
  monthly_trends: MonthlyTrend[];
}

export interface StatsQuery {
  start?: string;
  end?: string;
  categoryId?: number;
  tagId?: number;
}

/** Legacy compatibility bridge for Phase 1–2 transition; SessionContext supersedes this in Phase 2 */
type AuthCallback = (authenticated: boolean) => void;
let legacyAuthUnsub: (() => void) | null = null;

export function onAuthStateChange(listener: AuthCallback): () => void {
  legacyAuthUnsub?.();
  legacyAuthUnsub = onUnauthorized(() => listener(false));
  return () => {
    legacyAuthUnsub?.();
    legacyAuthUnsub = null;
  };
}

export const api = {
  async login(
    password: string,
    baseUrlOverride?: string | null
  ): Promise<{ token: string; expires_at: number }> {
    return httpRequest<{ token: string; expires_at: number }>('/api/auth/login', {
      method: 'POST',
      body: { password },
      auth: false,
      notifyOnUnauthorized: false,
      baseUrlOverride,
    });
  },

  /** Strict auth check: resolves true on 200; rethrows ApiError (401 vs network) without swallowing */
  async checkAuth(): Promise<boolean> {
    await httpRequest<{ status: string }>('/api/auth/check', {
      method: 'GET',
      auth: true,
      notifyOnUnauthorized: false,
    });
    return true;
  },

  async logout(): Promise<void> {
    setHttpAuthToken(null);
    await tokenStorage.removeToken();
  },

  // Payment Methods
  getPaymentMethods(): Promise<PaymentMethod[]> {
    return httpRequest<PaymentMethod[]>('/api/payment-methods');
  },

  createPaymentMethod(
    name: string,
    sort_order: number,
    type: 'asset' | 'liability' = 'asset',
    initial_balance: number = 0,
    credit_limit: number = 0
  ): Promise<PaymentMethod> {
    return httpRequest<PaymentMethod>('/api/payment-methods', {
      method: 'POST',
      body: { name, sort_order, type, initial_balance, credit_limit },
    });
  },

  updatePaymentMethod(
    id: number,
    name: string,
    sort_order: number,
    type?: 'asset' | 'liability',
    initial_balance?: number,
    credit_limit?: number
  ): Promise<PaymentMethod> {
    return httpRequest<PaymentMethod>(`/api/payment-methods/${id}`, {
      method: 'PUT',
      body: { name, sort_order, type, initial_balance, credit_limit },
    });
  },

  deletePaymentMethod(id: number): Promise<{ success: boolean }> {
    return httpRequest<{ success: boolean }>(`/api/payment-methods/${id}`, {
      method: 'DELETE',
    });
  },

  // Categories
  getCategories(): Promise<Category[]> {
    return httpRequest<Category[]>('/api/categories');
  },

  createCategory(
    name: string,
    sort_order: number,
    type: 'expense' | 'income' = 'expense',
    exclude_from_stats?: boolean
  ): Promise<Category> {
    const body: Record<string, unknown> = { name, sort_order, type };
    if (exclude_from_stats !== undefined) {
      body.exclude_from_stats = exclude_from_stats;
    }
    return httpRequest<Category>('/api/categories', {
      method: 'POST',
      body,
    });
  },

  updateCategory(
    id: number,
    name: string,
    sort_order: number,
    type?: 'expense' | 'income',
    exclude_from_stats?: boolean
  ): Promise<Category> {
    const body: Record<string, unknown> = { name, sort_order };
    if (type !== undefined) body.type = type;
    if (exclude_from_stats !== undefined) body.exclude_from_stats = exclude_from_stats;
    return httpRequest<Category>(`/api/categories/${id}`, {
      method: 'PUT',
      body,
    });
  },

  deleteCategory(id: number): Promise<{ success: boolean }> {
    return httpRequest<{ success: boolean }>(`/api/categories/${id}`, {
      method: 'DELETE',
    });
  },

  // Tags
  getTags(categoryId?: number): Promise<Tag[]> {
    return httpRequest<Tag[]>('/api/tags', {
      query: categoryId ? { category_id: categoryId } : undefined,
    });
  },

  createTag(categoryId: number, name: string, sort_order: number): Promise<Tag> {
    return httpRequest<Tag>('/api/tags', {
      method: 'POST',
      body: { category_id: categoryId, name, sort_order },
    });
  },

  updateTag(id: number, name: string, sort_order: number): Promise<Tag> {
    return httpRequest<Tag>(`/api/tags/${id}`, {
      method: 'PUT',
      body: { name, sort_order },
    });
  },

  deleteTag(id: number): Promise<{ success: boolean }> {
    return httpRequest<{ success: boolean }>(`/api/tags/${id}`, {
      method: 'DELETE',
    });
  },

  // Transactions
  getTransactionsWindow(params?: { days?: number }): Promise<TransactionWindowResponse> {
    return httpRequest<TransactionWindowResponse>('/api/transactions/window', { query: { days: params?.days } });
  },

  getTransactions(
    queryOrType?: TransactionQuery | 'all' | 'expense' | 'income' | 'repayment' | 'transfer',
    legacyLimit = 100
  ): Promise<Transaction[]> {
    const q: TransactionQuery =
      typeof queryOrType === 'string'
        ? { type: queryOrType, limit: legacyLimit }
        : { limit: legacyLimit, ...queryOrType };

    return httpRequest<Transaction[]>('/api/transactions', {
      query: {
        type: q.type && q.type !== 'all' ? q.type : undefined,
        category_id: q.categoryId,
        tag_id: q.tagId,
        payment_method_id: q.paymentMethodId,
        q: q.q?.trim() || undefined,
        all: q.all ? 1 : undefined,
        limit: q.all ? undefined : q.limit ?? 100,
      },
    });
  },

  createTransaction(data: {
    type?: 'expense' | 'income' | 'repayment' | 'transfer';
    amount: number;
    fee?: number;
    description: string;
    payment_method_id: number;
    source_payment_method_id?: number;
    category_id: number;
    tag_id: number;
    transacted_at?: string;
  }): Promise<Transaction> {
    return httpRequest<Transaction>('/api/transactions', {
      method: 'POST',
      body: data,
    });
  },

  updateTransaction(
    id: number,
    data: {
      type?: 'expense' | 'income' | 'repayment' | 'transfer';
      amount: number;
      fee?: number;
      description: string;
      payment_method_id: number;
      source_payment_method_id?: number;
      category_id: number;
      tag_id: number;
      transacted_at?: string;
    }
  ): Promise<Transaction> {
    return httpRequest<Transaction>(`/api/transactions/${id}`, {
      method: 'PUT',
      body: data,
    });
  },

  deleteTransaction(id: number): Promise<{ success: boolean }> {
    return httpRequest<{ success: boolean }>(`/api/transactions/${id}`, {
      method: 'DELETE',
    });
  },

  refundTransaction(id: number): Promise<Transaction> {
    return httpRequest<Transaction>(`/api/transactions/${id}/refund`, {
      method: 'POST',
    });
  },

  cancelRefundTransaction(id: number): Promise<Transaction> {
    return httpRequest<Transaction>(`/api/transactions/${id}/refund`, {
      method: 'DELETE',
    });
  },

  // Subscription groups
  getSubscriptionGroups(): Promise<SubscriptionGroup[]> {
    return httpRequest<SubscriptionGroup[]>('/api/subscription-groups');
  },

  createSubscriptionGroup(name: string, sort_order: number): Promise<SubscriptionGroup> {
    return httpRequest<SubscriptionGroup>('/api/subscription-groups', {
      method: 'POST',
      body: { name, sort_order },
    });
  },

  updateSubscriptionGroup(id: number, name: string, sort_order: number): Promise<SubscriptionGroup> {
    return httpRequest<SubscriptionGroup>(`/api/subscription-groups/${id}`, {
      method: 'PUT',
      body: { name, sort_order },
    });
  },

  deleteSubscriptionGroup(id: number): Promise<{ success: boolean }> {
    return httpRequest<{ success: boolean }>(`/api/subscription-groups/${id}`, {
      method: 'DELETE',
    });
  },

  // Subscriptions
  getSubscriptions(): Promise<Subscription[]> {
    return httpRequest<Subscription[]>('/api/subscriptions');
  },

  createSubscription(data: SubscriptionInput): Promise<Subscription> {
    return httpRequest<Subscription>('/api/subscriptions', {
      method: 'POST',
      body: data,
    });
  },

  updateSubscription(id: number, data: SubscriptionInput): Promise<Subscription> {
    return httpRequest<Subscription>(`/api/subscriptions/${id}`, {
      method: 'PUT',
      body: data,
    });
  },

  reorderSubscriptions(groupId: number | null, orderedIds: number[]): Promise<{ success: boolean }> {
    return httpRequest('/api/subscriptions/reorder', {
      method: 'PUT', body: { group_id: groupId, ordered_ids: orderedIds },
    });
  },

  getExchangeRate(): Promise<ExchangeRate> {
    return httpRequest('/api/exchange-rate');
  },

  updateExchangeRate(usdCny: number): Promise<ExchangeRate> {
    return httpRequest('/api/exchange-rate', { method: 'PUT', body: { usd_cny: usdCny } });
  },

  syncExchangeRate(): Promise<ExchangeRate> {
    return httpRequest('/api/exchange-rate/sync', { method: 'POST' });
  },

  deleteSubscription(id: number): Promise<{ success: boolean }> {
    return httpRequest<{ success: boolean }>(`/api/subscriptions/${id}`, {
      method: 'DELETE',
    });
  },

  // Stats
  getStatsSummary(): Promise<StatsSummary> {
    return httpRequest<StatsSummary>('/api/stats/summary');
  },

  getStatsRange(query?: StatsQuery): Promise<RangeStats> {
    return httpRequest<RangeStats>('/api/stats/range', {
      query: {
        start: query?.start,
        end: query?.end,
        category_id: query?.categoryId,
        tag_id: query?.tagId,
      },
    });
  },
};
