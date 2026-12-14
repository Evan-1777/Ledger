import { useId, useState } from 'react';
import type { FC } from 'react';
import type { CategoryStat, MonthlyTrend } from '../lib/api';
import { formatMoney, formatPercent } from '../lib/format.ts';

const money = (v: number) => formatMoney(v, { sign: 'none', withCurrency: false });

const EXPENSE_SCALE = [
  'var(--chart-1)',
  'var(--chart-2)',
  'var(--chart-3)',
  'var(--chart-4)',
  'var(--chart-5)',
  'var(--chart-6)',
];

const INCOME_SCALE = [
  'var(--tone-income)',
  'var(--chart-5)',
  'var(--chart-1)',
  'var(--chart-2)',
  'var(--chart-3)',
  'var(--chart-6)',
];

export const chartColor = (index: number, perspective: 'expense' | 'income' = 'expense'): string => {
  const scale = perspective === 'income' ? INCOME_SCALE : EXPENSE_SCALE;
  return scale[Math.abs(index) % scale.length];
};

export const donutColor = (index: number): string => chartColor(index, 'expense');

/* ============================== DonutChart ============================== */

export interface DonutChartProps {
  /** Primary items list (falls back to legacy `data` prop during Phase 3 transition) */
  items?: CategoryStat[];
  data?: CategoryStat[];
  title?: string;
  emptyLabel?: string;
  total?: number;
  perspective?: 'expense' | 'income';
  selectedCategoryId?: number | null;
  onSelectCategory?: (id: number | null) => void;
  onViewStream?: (category: CategoryStat) => void;
  ariaLabel?: string;
}

export const DonutChart: FC<DonutChartProps> = ({
  items,
  data,
  title,
  emptyLabel = '暂无分类统计',
  total: totalOverride,
  perspective = 'expense',
  selectedCategoryId,
  onSelectCategory,
  onViewStream,
  ariaLabel,
}) => {
  const list = items ?? data ?? [];
  const [internalSelectedId, setInternalSelectedId] = useState<number | null>(null);
  const activeId = selectedCategoryId !== undefined ? selectedCategoryId : internalSelectedId;

  const setActiveId = (nextId: number | null) => {
    if (onSelectCategory) {
      onSelectCategory(nextId);
    }
    if (selectedCategoryId === undefined) {
      setInternalSelectedId(nextId);
    }
  };

  const selected = activeId !== null ? list.find((d) => d.id === activeId) ?? null : null;
  const computedTotal =
    totalOverride !== undefined
      ? totalOverride
      : list.reduce((sum, item) => sum + (Number.isFinite(item.amount) ? Math.max(0, item.amount) : 0), 0);
  const safeTotal = Number.isFinite(computedTotal) && computedTotal > 0 ? computedTotal : 0;

  const R = 56;
  const CIRC = 2 * Math.PI * R;

  let offset = 0;
  const segments =
    safeTotal > 0
      ? list
          .filter((item) => Number.isFinite(item.amount) && item.amount > 0)
          .map((item, idx) => {
            const ratio = Math.min(1, item.amount / safeTotal);
            const len = ratio * CIRC;
            const inset = ratio === 1 ? 0 : Math.min(6.5, len / 2);
            const dash = Math.max(0, len - 2 * inset);
            const seg = {
              item,
              color: chartColor(idx, perspective),
              dasharray: `${dash.toFixed(3)} ${(CIRC - dash).toFixed(3)}`,
              dashoffset: -(offset + inset),
            };
            offset += len;
            return seg;
          })
      : [];

  const centerTitle = selected
    ? selected.name
    : title ?? (perspective === 'income' ? '收入合计' : '支出合计');
  const centerValue = money(selected ? selected.amount : safeTotal);
  const centerFontSize =
    centerValue.length >= 13 ? 11.5 : centerValue.length >= 10 ? 13.5 : 16.5;

  const toggleCategory = (id: number) => {
    setActiveId(activeId === id ? null : id);
  };

  if (list.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center py-8 text-center">
        <svg
          width={120}
          height={120}
          viewBox="0 0 148 148"
          role="img"
          aria-label={ariaLabel ?? emptyLabel}
        >
          <circle
            cx="74"
            cy="74"
            r={R}
            fill="none"
            stroke="var(--bg-fill)"
            strokeWidth="11"
          />
          <text
            x="74"
            y="78"
            textAnchor="middle"
            fontSize="13"
            fontWeight="600"
            fill="var(--label-tertiary)"
          >
            0.00
          </text>
        </svg>
        <p className="m-0 mt-2 text-[13px] text-[var(--label-secondary)]">{emptyLabel}</p>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-3.5">
      <div className="flex items-center gap-3 flex-wrap">
        <svg
          width={136}
          height={136}
          viewBox="0 0 148 148"
          role="img"
          aria-label={ariaLabel ?? (perspective === 'income' ? '收入构成环形图' : '支出构成环形图')}
          className="flex-shrink-0 mx-auto sm:mx-0"
        >
          <g transform="rotate(-90 74 74)" fill="none" strokeWidth="11" strokeLinecap="round">
            <circle cx="74" cy="74" r={R} stroke="var(--bg-fill)" />
            {segments.map((seg) => {
              const dimmed = selected !== null && selected.id !== seg.item.id;
              return (
                <circle
                  key={seg.item.id}
                  cx="74"
                  cy="74"
                  r={R}
                  stroke={seg.color}
                  strokeDasharray={seg.dasharray}
                  strokeDashoffset={seg.dashoffset}
                  opacity={dimmed ? 0.3 : 1}
                  className="cursor-pointer transition-opacity duration-150"
                  onClick={() => toggleCategory(seg.item.id)}
                />
              );
            })}
          </g>
          <text
            x="74"
            y="67"
            textAnchor="middle"
            fontSize="11"
            fill="var(--label-secondary)"
          >
            {centerTitle.length > 7 ? `${centerTitle.slice(0, 7)}…` : centerTitle}
          </text>
          <text
            x="74"
            y="88"
            textAnchor="middle"
            fontSize={centerFontSize}
            fontWeight="700"
            fill="var(--label-primary)"
            style={{ fontVariantNumeric: 'tabular-nums' }}
          >
            {centerValue}
          </text>
        </svg>

        {/* Interactive Legend */}
        <div className="min-w-0 basis-[190px] grow flex flex-col gap-0.5">
          {list.map((d, i) => {
            const pressed = selected?.id === d.id;
            return (
              <button
                key={d.id}
                type="button"
                aria-pressed={pressed}
                onClick={() => toggleCategory(d.id)}
                className={`flex items-center gap-2 px-2 py-2 rounded-xl text-left cursor-pointer transition-colors duration-150 ${
                  pressed
                    ? 'bg-[var(--accent-soft)]'
                    : 'hover:bg-[var(--bg-fill)]'
                }`}
              >
                <span
                  aria-hidden="true"
                  className="w-2.5 h-2.5 rounded-full flex-shrink-0"
                  style={{ background: chartColor(i, perspective) }}
                />
                <span className="min-w-0 flex-1 break-words text-[13.5px] font-medium text-[var(--label-primary)]">
                  {d.name}
                </span>
                <span className="tabular-nums text-[13.5px] font-semibold text-[var(--label-primary)]">
                  {money(d.amount)}
                </span>
                <span className="tabular-nums text-[12px] text-[var(--label-secondary)] min-w-[38px] text-right shrink-0">
                  {formatPercent(d.percentage)}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* In-place tag drill-down */}
      {selected && (
        <div className="p-3.5 rounded-[16px] bg-[var(--bg-panel)] animate-fade-in">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <div className="flex items-center gap-2 min-w-0">
              <span className="text-[13.5px] font-semibold text-[var(--label-primary)] truncate">
                {selected.name} · 细分标签
              </span>
              <span className="tabular-nums text-[12.5px] text-[var(--label-secondary)]">
                {money(selected.amount)}
              </span>
            </div>
            <div className="flex items-center gap-2">
              {onViewStream && (
                <button
                  type="button"
                  onClick={() => onViewStream(selected)}
                  className="px-2.5 py-1 rounded-lg bg-[var(--accent-soft)] text-[var(--accent-text)] text-[12px] font-semibold cursor-pointer hover:brightness-95 transition"
                >
                  查看流水
                </button>
              )}
              <button
                type="button"
                onClick={() => setActiveId(null)}
                className="px-2.5 py-1 rounded-lg bg-[var(--bg-fill)] text-[var(--label-secondary)] text-[12px] font-semibold cursor-pointer hover:text-[var(--label-primary)] transition"
              >
                返回全部
              </button>
            </div>
          </div>

          {selected.tags.length === 0 ? (
            <p className="m-0 mt-2.5 text-[12.5px] text-[var(--label-tertiary)]">
              该分类下暂无细分标签记录
            </p>
          ) : (
            <div className="flex flex-wrap gap-1.5 mt-2.5">
              {selected.tags.map((tg) => (
                <span
                  key={tg.id}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-[var(--bg-fill)] text-[12.5px]"
                >
                  <span className="font-medium text-[var(--label-primary)]">{tg.name}</span>
                  <span className="tabular-nums text-[var(--label-secondary)]">{money(tg.amount)}</span>
                  <span className="tabular-nums text-[11.5px] text-[var(--label-tertiary)]">
                    {formatPercent(tg.percentage)}
                  </span>
                </span>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
};

/* ============================== TrendChart ============================== */

export interface TrendChartProps {
  data: MonthlyTrend[];
  ariaLabel?: string;
}

export const TrendChart: FC<TrendChartProps> = ({ data, ariaLabel = '近六个月收支趋势' }) => {
  const trendGradId = useId();
  const [activeIdx, setActiveIdx] = useState<number | null>(null);

  const W = 360;
  const H = 172;
  const LEFT = 36;
  const RIGHT = W - 18;
  const TOP = 26;
  const BOTTOM = 128;

  if (data.length === 0) {
    return (
      <div className="py-8 text-center text-[13px] text-[var(--label-secondary)]">
        暂无月度趋势数据
      </div>
    );
  }

  const peak = Math.max(
    ...data.map((t) => Math.max(Number.isFinite(t.expense) ? t.expense : 0, Number.isFinite(t.income) ? t.income : 0)),
    1
  );
  const target = Math.max(2000, peak / 4);
  const magnitude = 10 ** Math.floor(Math.log10(target));
  const tickStep = ([2, 5, 10].find((n) => n * magnitude >= target) ?? 10) * magnitude;
  const tickCount = Math.ceil(peak / tickStep);
  const maxY = Math.max(2, tickCount) * tickStep;
  const ticks = Array.from({ length: maxY / tickStep + 1 }, (_, i) => i * tickStep);
  const step = data.length > 1 ? (RIGHT - LEFT) / (data.length - 1) : 0;
  const xAt = (i: number) => (data.length > 1 ? LEFT + i * step : W / 2);
  const yAt = (v: number) => {
    const safe = Number.isFinite(v) && v > 0 ? v : 0;
    return Number((BOTTOM - (safe / maxY) * (BOTTOM - TOP)).toFixed(2));
  };

  const linePath = (pick: (t: MonthlyTrend) => number) =>
    data.map((t, i) => `${i === 0 ? 'M' : 'L'}${xAt(i).toFixed(2)} ${yAt(pick(t))}`).join(' ');

  const incomeAreaPath =
    data.length > 1
      ? `${linePath((t) => t.income)} L${xAt(data.length - 1).toFixed(2)} ${BOTTOM} L${xAt(0).toFixed(2)} ${BOTTOM} Z`
      : '';

  const focusIdx = activeIdx !== null && activeIdx < data.length ? activeIdx : data.length - 1;
  const focusPoint = data[focusIdx];

  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center justify-between flex-wrap gap-x-3 gap-y-1 text-[12px] text-[var(--label-secondary)]">
        <div className="flex items-center gap-3">
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-full bg-[var(--tone-expense)]" />
            支出
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-full bg-[var(--tone-income)]" />
            收入
          </span>
        </div>
        {focusPoint && (
          <div className="tabular-nums flex items-center gap-2.5 text-[12px]">
            <span className="font-medium text-[var(--label-primary)]">{focusPoint.month}</span>
            <span className="text-[var(--tone-expense)]">支 {money(focusPoint.expense)}</span>
            <span className="text-[var(--tone-income)]">收 {money(focusPoint.income)}</span>
          </div>
        )}
      </div>

      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="w-full h-auto"
        role="img"
        aria-label={ariaLabel}
        onMouseLeave={() => setActiveIdx(null)}
      >
        <defs>
          <linearGradient id={trendGradId} x1="0%" y1="0%" x2="0%" y2="100%">
            <stop offset="0%" stopColor="var(--tone-income)" stopOpacity="0.11" />
            <stop offset="100%" stopColor="var(--tone-income)" stopOpacity="0" />
          </linearGradient>
        </defs>

        {ticks.map((tick) => (
          <g key={tick}>
            <line x1={LEFT} y1={yAt(tick)} x2={RIGHT} y2={yAt(tick)} stroke="currentColor" opacity=".055" />
            <text x={LEFT - 7} y={yAt(tick) + 3} textAnchor="end" fontSize="10" fill="var(--label-secondary)">
              {tick ? `${tick / 1000}k` : '0'}
            </text>
          </g>
        ))}

        {data.length > 1 && <path d={incomeAreaPath} fill={`url(#${trendGradId})`} />}
        {data.length > 1 && (
          <path
            d={linePath((t) => t.expense)}
            fill="none"
            stroke="var(--tone-expense)"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        )}
        {data.length > 1 && (
          <path
            d={linePath((t) => t.income)}
            fill="none"
            stroke="var(--tone-income)"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        )}

        {data.map((t, i) => {
          const x = xAt(i);
          const isFocused = i === focusIdx;
          const monthNum = t.month.includes('-') ? t.month.split('-')[1] : t.month;
          return (
            <g
              key={t.month}
              className="cursor-pointer"
              tabIndex={0}
              onFocus={() => setActiveIdx(i)}
              onMouseEnter={() => setActiveIdx(i)}
              onClick={() => setActiveIdx(i)}
            >
              <rect
                x={Math.max(0, x - 24)}
                y={TOP - 10}
                width={48}
                height={BOTTOM - TOP + 34}
                fill="transparent"
              />
              {isFocused && (
                <line
                  x1={x}
                  y1={TOP}
                  x2={x}
                  y2={BOTTOM}
                  stroke="var(--separator)"
                  strokeWidth="1"
                  strokeDasharray="3 3"
                />
              )}
              {isFocused && <>
              <circle
                cx={x}
                cy={yAt(t.expense)}
                r={4.5}
                fill="var(--bg-panel)"
                stroke="var(--tone-expense)"
                strokeWidth="2"
              />
              <circle
                cx={x}
                cy={yAt(t.income)}
                r={4.5}
                fill="var(--bg-panel)"
                stroke="var(--tone-income)"
                strokeWidth="2"
              />
              </>}
              <text
                x={x}
                y={148}
                textAnchor="middle"
                fontSize="11"
                fontWeight={isFocused ? '600' : '400'}
                fill={isFocused ? 'var(--label-primary)' : 'var(--label-secondary)'}
              >
                {Number(monthNum)}月
              </text>
            </g>
          );
        })}
      </svg>
    </div>
  );
};
