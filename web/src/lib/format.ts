const amountNumberFormat = new Intl.NumberFormat('zh-CN', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

export const pad2 = (n: number): string => String(n).padStart(2, '0');

export interface FormattedAmount {
  sign: string;
  amountStr: string;
  formattedText: string;
}

export function formatAmount(
  amount: number,
  type?: string | null,
  amountCents?: number | null
): FormattedAmount {
  const isRepayment = type === 'repayment';
  const isTransfer = type === 'transfer';
  const isNeutral = isRepayment || isTransfer;
  const isExp = type === 'expense' || (!type && (amountCents ?? 0) < 0);

  const amountStr = amountNumberFormat.format(Math.abs(amount));
  const sign = isNeutral ? '' : isExp ? '−' : '+';
  return {
    sign,
    amountStr,
    formattedText: `${sign}¥${amountStr}`,
  };
}

export function formatMoney(
  value: number,
  opts?: { sign?: 'auto' | 'none'; withCurrency?: boolean; currency?: 'CNY' | 'USD' }
): string {
  const sign = opts?.sign === 'none' ? '' : value < 0 ? '−' : value > 0 ? '+' : '';
  const amountStr = amountNumberFormat.format(Math.abs(value));
  const symbol = opts?.currency === 'USD' ? '$' : '¥';
  return `${sign}${opts?.withCurrency === false ? '' : symbol}${amountStr}`;
}

export function formatPercent(value: number, digits: number = 1): string {
  if (!Number.isFinite(value)) return '--';
  return `${value.toFixed(digits)}%`;
}

export type AmountTone = 'expense' | 'income' | 'transfer' | 'repay';

export function resolveTone(type?: string | null): AmountTone {
  switch (type) {
    case 'income':
      return 'income';
    case 'transfer':
      return 'transfer';
    case 'repayment':
    case 'repay':
      return 'repay';
    default:
      return 'expense';
  }
}

/** ISO string → `YYYY-MM-DDTHH:mm` for datetime-local inputs */
export function toLocalInputValue(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}T${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

/** `YYYY-MM-DDTHH:mm` from a datetime-local input → ISO string (or '' when invalid) */
export function fromLocalInputValue(str: string): string {
  const d = new Date(str);
  if (Number.isNaN(d.getTime())) return '';
  return d.toISOString();
}
