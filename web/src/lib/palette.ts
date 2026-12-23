const EXPENSE_PALETTE = [
  'var(--chart-1)',
  'var(--chart-2)',
  'var(--chart-3)',
  'var(--chart-4)',
  'var(--chart-5)',
  'var(--chart-6)',
];

const INCOME_PALETTE = [
  'var(--chart-income-1)',
  'var(--chart-income-2)',
  'var(--chart-income-3)',
  'var(--chart-income-4)',
  'var(--chart-income-5)',
];

export function donutColor(index: number, mode: 'expense' | 'income' = 'expense'): string {
  const palette = mode === 'income' ? INCOME_PALETTE : EXPENSE_PALETTE;
  return palette[index % palette.length];
}
