import { useId, useMemo, useState } from 'react';
import type { FC } from 'react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip as RechartsTooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { CategoryStat, MonthlyTrend, NetWorthPoint } from '../lib/api';
import { formatMoney, formatPercent } from '../lib/format';
import { trendLabel } from '../pages/statsUtils';
import { donutColor } from '../lib/palette';
import { ChevronRightIcon } from './Icons';

export { donutColor };

export interface DonutChartProps {
  data: CategoryStat[];
  total: number;
  mode?: 'expense' | 'income';
  onSelectCategory?: (categoryId: number, tagId?: number) => void;
}

export const DonutChart: FC<DonutChartProps> = ({
  data,
  total,
  mode = 'expense',
  onSelectCategory,
}) => {
  const [selectedId, setSelectedId] = useState<number | null>(null);

  const selectedCategory = useMemo(
    () => data.find((c) => c.id === selectedId) ?? null,
    [data, selectedId]
  );

  if (!data || data.length === 0 || total <= 0) {
    return (
      <div className="flex h-[204px] items-center justify-center text-[13px] text-[var(--ui-text-muted)]">
        当前区间暂无{mode === 'income' ? '收入' : '支出'}构成
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-1 items-center gap-4 min-[600px]:grid-cols-[140px_minmax(0,1fr)]">
        <div className="relative mx-auto h-[140px] w-[140px] shrink-0">
          <ResponsiveContainer width="100%" height="100%" minWidth={132} minHeight={132}>
            <PieChart>
              <Pie
                data={data}
                dataKey="amount"
                nameKey="name"
                cx="50%"
                cy="50%"
                innerRadius={45}
                outerRadius={64}
                paddingAngle={2}
                cornerRadius={3}
                stroke="none"
                isAnimationActive={false}
                onClick={(entry) => {
                  const id = (entry as unknown as CategoryStat)?.id;
                  if (typeof id === 'number') {
                    setSelectedId((prev) => (prev === id ? null : id));
                  }
                }}
              >
                {data.map((entry, idx) => {
                  const dimmed = selectedId !== null && selectedId !== entry.id;
                  return (
                    <Cell
                      key={entry.id}
                      fill={donutColor(idx, mode)}
                      fillOpacity={dimmed ? 0.24 : 1}
                      style={{ cursor: 'pointer' }}
                    />
                  );
                })}
              </Pie>
            </PieChart>
          </ResponsiveContainer>
          <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center px-2 text-center">
            <span className="max-w-[78px] truncate text-[11px] text-[var(--ui-text-muted)]">
              {selectedCategory ? selectedCategory.name : mode === 'income' ? '总收入' : '总支出'}
            </span>
            <span className="num mt-0.5 text-[13px] font-medium text-[var(--ui-text-primary)]">
              {formatMoney(selectedCategory ? selectedCategory.amount : total, {
                sign: 'none',
                withCurrency: false,
              })}
            </span>
            {selectedCategory ? (
              <span className="num text-[11px] text-[var(--ui-text-muted)]">
                {formatPercent(selectedCategory.percentage)}
              </span>
            ) : null}
          </div>
        </div>

        <ul className="flex min-w-0 flex-col gap-0.5">
          {data.map((cat, idx) => {
            const active = selectedId === cat.id;
            return (
              <li key={cat.id}>
                <button
                  type="button"
                  onClick={() => setSelectedId((prev) => (prev === cat.id ? null : cat.id))}
                  className={`flex w-full items-center justify-between gap-2 rounded-[var(--ui-radius-ctrl)] px-2 py-1.5 text-left transition-colors cursor-pointer ${
                    active
                      ? 'bg-[var(--ui-accent-soft)]'
                      : 'hover:bg-[var(--ui-surface-interactive-hover)]'
                  }`}
                >
                  <div className="flex min-w-0 items-center gap-2">
                    <span
                      aria-hidden="true"
                      className="h-2 w-2 shrink-0 rounded-full"
                      style={{ backgroundColor: donutColor(idx, mode) }}
                    />
                    <span className="truncate text-[13px] text-[var(--ui-text-primary)]">
                      {cat.name}
                    </span>
                  </div>
                  <div className="flex shrink-0 items-center gap-2.5">
                    <span className="num text-[12.5px] font-medium text-[var(--ui-text-primary)]">
                      ¥{formatMoney(cat.amount, { sign: 'none', withCurrency: false })}
                    </span>
                    <span className="num w-[40px] text-right text-[11.5px] text-[var(--ui-text-muted)]">
                      {formatPercent(cat.percentage)}
                    </span>
                    <ChevronRightIcon
                      size={12}
                      className={`shrink-0 transition-opacity ${
                        active
                          ? 'text-[var(--ui-text-primary)] opacity-100'
                          : 'text-[var(--ui-text-muted)] opacity-40'
                      }`}
                    />
                  </div>
                </button>
              </li>
            );
          })}
        </ul>
      </div>

      {selectedCategory ? (
        <div className="rounded-[var(--ui-radius-ctrl)] bg-[var(--ui-surface-subtle)] p-3">
          <div className="mb-1.5 flex items-center justify-between gap-2">
            <span className="text-[12px] font-medium text-[var(--ui-text-primary)]">
              {selectedCategory.name} · 细分标签
            </span>
            {onSelectCategory ? (
              <button
                type="button"
                onClick={() => onSelectCategory(selectedCategory.id)}
                className="inline-flex items-center gap-0.5 text-[12px] font-medium text-[var(--ui-text-secondary)] hover:text-[var(--ui-text-primary)] cursor-pointer"
              >
                查看流水
                <ChevronRightIcon size={12} />
              </button>
            ) : null}
          </div>
          <div className="flex flex-col gap-0.5">
            {selectedCategory.tags.map((tag) => (
              <div
                key={tag.id}
                className="flex items-center justify-between gap-2 rounded-[6px] px-2 py-1 text-[13px] hover:bg-[var(--ui-surface-interactive-hover)]"
              >
                {onSelectCategory ? (
                  <button
                    type="button"
                    onClick={() => onSelectCategory(selectedCategory.id, tag.id)}
                    className="min-w-0 flex-1 truncate text-left text-[var(--ui-text-secondary)] hover:text-[var(--ui-text-primary)] cursor-pointer"
                  >
                    {tag.name}
                  </button>
                ) : (
                  <span className="min-w-0 flex-1 truncate text-[var(--ui-text-secondary)]">
                    {tag.name}
                  </span>
                )}
                <div className="flex shrink-0 items-center gap-2.5">
                  <span className="num text-[12.5px] font-medium text-[var(--ui-text-primary)]">
                    {formatMoney(tag.amount, { sign: 'none', withCurrency: false })}
                  </span>
                  <span className="num w-[42px] text-right text-[11.5px] text-[var(--ui-text-muted)]">
                    {formatPercent(tag.percentage)}
                  </span>
                </div>
              </div>
            ))}
          </div>
        </div>
      ) : null}
    </div>
  );
};

export interface TrendChartProps {
  data: MonthlyTrend[];
}

export const TrendChart: FC<TrendChartProps> = ({ data }) => {
  const uid = useId().replace(/:/g, '');
  const incomeGradId = `trend-income-${uid}`;
  const expenseGradId = `trend-expense-${uid}`;
  const chartData = useMemo(
    () =>
      data.map((item) => ({
        ...item,
        label: trendLabel(item.month),
      })),
    [data]
  );

  if (!data || data.length === 0 || data.every((item) => item.expense === 0 && item.income === 0)) {
    return (
      <div className="flex h-[204px] items-center justify-center text-[13px] text-[var(--ui-text-muted)]">
        暂无趋势数据
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-2.5">
      <div className="flex items-center justify-end gap-4 text-[12px] text-[var(--ui-text-muted)]">
        <span className="inline-flex items-center gap-1.5">
          <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: 'var(--fin-expense)' }} />
          支出
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: 'var(--fin-income)' }} />
          收入
        </span>
      </div>

      <div className="h-[200px] w-full">
        <ResponsiveContainer width="100%" height="100%" minWidth={200} minHeight={170}>
          <AreaChart data={chartData} margin={{ top: 6, right: 8, left: 0, bottom: 0 }}>
            <defs>
              <linearGradient id={incomeGradId} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="var(--fin-income)" stopOpacity={0.14} />
                <stop offset="100%" stopColor="var(--fin-income)" stopOpacity={0.01} />
              </linearGradient>
              <linearGradient id={expenseGradId} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="var(--fin-expense)" stopOpacity={0.14} />
                <stop offset="100%" stopColor="var(--fin-expense)" stopOpacity={0.01} />
              </linearGradient>
            </defs>
            <CartesianGrid strokeDasharray="2 4" stroke="var(--ui-border-subtle)" strokeOpacity={0.9} vertical={false} />
            <XAxis
              dataKey="label"
              tick={{ fill: 'var(--ui-text-muted)', fontSize: 11.5 }}
              axisLine={false}
              tickLine={false}
            />
            <YAxis
              tick={{ fill: 'var(--ui-text-muted)', fontSize: 11 }}
              axisLine={false}
              tickLine={false}
              tickCount={4}
              allowDecimals={false}
              width={44}
              tickFormatter={(v: number) =>
                v >= 1000 ? `${Number((v / 1000).toFixed(v % 1000 === 0 ? 0 : 1))}k` : String(Math.round(v))
              }
            />
            <RechartsTooltip
              content={({ active, payload, label }) => {
                if (!active || !payload || payload.length === 0) return null;
                const expense = Number(payload.find((p) => p.dataKey === 'expense')?.value ?? 0);
                const income = Number(payload.find((p) => p.dataKey === 'income')?.value ?? 0);
                return (
                  <div className="mono-popover rounded-[var(--ui-radius-ctrl)] px-3 py-2 text-[12px]">
                    <div className="mb-1 font-medium text-[var(--ui-text-primary)]">{label}</div>
                    <div className="flex items-center justify-between gap-4">
                      <span className="text-[var(--ui-text-muted)]">支出</span>
                      <span className="num font-medium" style={{ color: 'var(--fin-expense)' }}>
                        ¥{formatMoney(expense, { sign: 'none', withCurrency: false })}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-4">
                      <span className="text-[var(--ui-text-muted)]">收入</span>
                      <span className="num font-medium" style={{ color: 'var(--fin-income)' }}>
                        ¥{formatMoney(income, { sign: 'none', withCurrency: false })}
                      </span>
                    </div>
                  </div>
                );
              }}
            />
            <Area
              type="monotone"
              dataKey="income"
              name="收入"
              stroke="var(--fin-income)"
              strokeWidth={1.6}
              fill={`url(#${incomeGradId})`}
              activeDot={{ r: 3.2, strokeWidth: 2, stroke: 'var(--ui-surface-elevated)', fill: 'var(--fin-income)' }}
              isAnimationActive={false}
            />
            <Area
              type="monotone"
              dataKey="expense"
              name="支出"
              stroke="var(--fin-expense)"
              strokeWidth={1.6}
              fill={`url(#${expenseGradId})`}
              activeDot={{ r: 3.2, strokeWidth: 2, stroke: 'var(--ui-surface-elevated)', fill: 'var(--fin-expense)' }}
              isAnimationActive={false}
            />
          </AreaChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
};

export interface NetWorthTrendChartProps {
  data: NetWorthPoint[];
  masked?: boolean;
}

export const NetWorthTrendChart: FC<NetWorthTrendChartProps> = ({ data, masked = false }) => {
  const uid = useId().replace(/:/g, '');
  const nwGradId = `nw-area-${uid}`;
  const chartData = useMemo(
    () =>
      data.map((item) => ({
        ...item,
        label: trendLabel(item.month),
      })),
    [data]
  );

  if (
    !data ||
    data.length === 0 ||
    data.every((item) => item.total_assets === 0 && item.total_liabilities === 0 && item.net_assets === 0)
  ) {
    return (
      <div className="flex h-[196px] items-center justify-center text-[13px] text-[var(--ui-text-muted)]">
        暂无净资产趋势数据
      </div>
    );
  }

  return (
    <div className="h-[196px] w-full">
      <ResponsiveContainer width="100%" height="100%" minWidth={200} minHeight={170}>
        <AreaChart data={chartData} margin={{ top: 6, right: 12, left: masked ? 16 : 0, bottom: 0 }}>
          <defs>
            <linearGradient id={nwGradId} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="var(--ui-identity-lake)" stopOpacity={0.16} />
              <stop offset="100%" stopColor="var(--ui-identity-lake)" stopOpacity={0.01} />
            </linearGradient>
          </defs>
          <CartesianGrid strokeDasharray="2 4" stroke="var(--ui-border-subtle)" strokeOpacity={0.9} vertical={false} />
          <XAxis
            dataKey="label"
            tick={{ fill: 'var(--ui-text-muted)', fontSize: 11.5 }}
            axisLine={false}
            tickLine={false}
          />
          <YAxis
            tick={masked ? false : { fill: 'var(--ui-text-muted)', fontSize: 11 }}
            axisLine={false}
            tickLine={false}
            tickCount={4}
            allowDecimals={false}
            width={masked ? 4 : 48}
            tickFormatter={(v: number) => {
              const abs = Math.abs(v);
              const sign = v < 0 ? '−' : '';
              return abs >= 1000
                ? `${sign}${Number((abs / 1000).toFixed(abs % 1000 === 0 ? 0 : 1))}k`
                : `${sign}${Math.round(abs)}`;
            }}
          />
          <RechartsTooltip
            content={({ active, payload, label }) => {
              if (!active || !payload || payload.length === 0) return null;
              const point = payload[0]?.payload as NetWorthPoint | undefined;
              if (!point) return null;
              return (
                <div className="mono-popover rounded-[var(--ui-radius-ctrl)] px-3 py-2 text-[12px]">
                  <div className="mb-1 font-medium text-[var(--ui-text-primary)]">{label}</div>
                  <div className="flex items-center justify-between gap-4">
                    <span className="text-[var(--ui-text-muted)]">净资产</span>
                    <span className="num font-medium text-[var(--ui-text-primary)]">
                      {masked ? '••••' : formatMoney(point.net_assets, { sign: 'auto' })}
                    </span>
                  </div>
                  <div className="mt-0.5 flex items-center justify-between gap-4">
                    <span className="text-[var(--ui-text-muted)]">资产</span>
                    <span className="num" style={{ color: 'var(--fin-income)' }}>
                      {masked
                        ? '••••'
                        : `¥${formatMoney(point.total_assets, { sign: 'none', withCurrency: false })}`}
                    </span>
                  </div>
                  <div className="mt-0.5 flex items-center justify-between gap-4">
                    <span className="text-[var(--ui-text-muted)]">负债</span>
                    <span className="num" style={{ color: 'var(--fin-expense)' }}>
                      {masked
                        ? '••••'
                        : `¥${formatMoney(point.total_liabilities, { sign: 'none', withCurrency: false })}`}
                    </span>
                  </div>
                </div>
              );
            }}
          />
          <Area
            type="monotone"
            dataKey="net_assets"
            name="净资产"
            stroke="var(--ui-identity-lake)"
            strokeWidth={1.6}
            fill={`url(#${nwGradId})`}
            activeDot={{ r: 3.2, strokeWidth: 2, stroke: 'var(--ui-surface-elevated)', fill: 'var(--ui-identity-lake)' }}
            isAnimationActive={false}
          />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
};
