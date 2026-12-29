import { useState } from 'react';
import type { FC } from 'react';
import type { MonthlyTrend, NetWorthPoint } from '../lib/api';
import { formatMoney } from '../lib/format';
import { trendLabel } from '../pages/statsUtils';

export const MonthlyTrendChart: FC<{
  data: MonthlyTrend[];
  mode: 'expense' | 'income';
}> = ({ data, mode }) => {
  const [selectedIdx, setSelectedIdx] = useState<number>(() => Math.max(0, data.length - 1));

  if (data.length === 0) return null;

  const activeIndex = Math.min(selectedIdx, data.length - 1);
  const activePoint = data[activeIndex];
  const values = data.map((d) => (mode === 'income' ? d.income : d.expense));
  const maxVal = Math.max(...values, 1);

  const barColor = mode === 'income' ? 'var(--fin-income)' : 'var(--ui-accent-solid)';

  return (
    <div className="surface-panel p-4">
      <div className="flex items-baseline justify-between gap-2 pb-3">
        <div className="flex items-baseline gap-2 min-w-0">
          <span className="text-[12px] font-medium text-[var(--ui-text-muted)]">
            {activePoint.month}
          </span>
          <span className="text-[16px] font-medium tabular-nums text-[var(--ui-text-primary)]">
            {formatMoney(mode === 'income' ? activePoint.income : activePoint.expense, {
              sign: 'none',
            })}
          </span>
        </div>
        <span className="text-[11px] tabular-nums text-[var(--ui-text-muted)]">
          结余 {formatMoney(activePoint.income - activePoint.expense)}
        </span>
      </div>

      <div
        className="grid items-end gap-2 pt-1"
        style={{
          gridTemplateColumns: `repeat(${data.length}, minmax(0, 1fr))`,
          height: 112,
        }}
        role="group"
        aria-label="近 6 个月趋势"
      >
        {data.map((item, idx) => {
          const val = mode === 'income' ? item.income : item.expense;
          const pct = val <= 0 ? 4 : Math.max(8, Math.round((val / maxVal) * 100));
          const isActive = idx === activeIndex;
          return (
            <button
              key={item.month}
              type="button"
              onClick={() => setSelectedIdx(idx)}
              aria-pressed={isActive}
              aria-label={`${item.month} ${formatMoney(val, { sign: 'none' })}`}
              className="flex h-full flex-col items-center justify-end gap-1.5 rounded-[8px] pt-2 pb-0.5 transition-opacity focus-visible:outline-2 focus-visible:outline-[var(--ui-border-focus)]"
            >
              <div className="flex w-full flex-1 items-end justify-center px-1">
                <span
                  className="w-full max-w-[26px] rounded-[5px] transition-all duration-150"
                  style={{
                    height: `${pct}%`,
                    background: val <= 0 ? 'var(--ui-surface-panel)' : barColor,
                    opacity: val <= 0 ? 1 : isActive ? 1 : 0.32,
                  }}
                />
              </div>
              <span
                className="text-[11px] leading-3 tabular-nums"
                style={{
                  color: isActive ? 'var(--ui-text-primary)' : 'var(--ui-text-muted)',
                  fontWeight: isActive ? 500 : 400,
                }}
              >
                {trendLabel(item.month)}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
};

export const NetWorthTrendChart: FC<{
  data: NetWorthPoint[];
  hidden?: boolean;
}> = ({ data, hidden = false }) => {
  const [selectedIdx, setSelectedIdx] = useState<number>(() => Math.max(0, data.length - 1));

  if (data.length === 0) return null;

  const activeIndex = Math.min(selectedIdx, data.length - 1);
  const active = data[activeIndex];
  const values = data.map((d) => d.net_assets);
  const minVal = Math.min(...values);
  const maxVal = Math.max(...values);
  const span = Math.max(maxVal - minVal, 1);

  const width = 320;
  const height = 84;
  const padX = 12;
  const padY = 10;
  const usableW = width - padX * 2;
  const usableH = height - padY * 2;

  const points = data.map((d, i) => {
    const x =
      data.length === 1 ? width / 2 : padX + (i / (data.length - 1)) * usableW;
    const y =
      maxVal === minVal
        ? height / 2
        : padY + (1 - (d.net_assets - minVal) / span) * usableH;
    return { x, y, item: d };
  });

  const linePath = points
    .map((p, idx) => `${idx === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`)
    .join(' ');
  const areaPath =
    points.length > 1
      ? `${linePath} L ${points[points.length - 1].x.toFixed(1)} ${height} L ${points[0].x.toFixed(1)} ${height} Z`
      : '';

  const firstNet = data[0]?.net_assets ?? 0;
  const lastNet = data[data.length - 1]?.net_assets ?? 0;
  const delta = lastNet - firstNet;

  return (
    <div className="surface-panel p-4">
      <div className="flex items-baseline justify-between gap-2 pb-2">
        <div className="flex items-baseline gap-2 min-w-0">
          <span className="text-[12px] font-medium text-[var(--ui-text-muted)]">
            {active.month}
          </span>
          <span className="text-[15px] font-medium tabular-nums text-[var(--ui-text-primary)]">
            {hidden ? '••••••' : formatMoney(active.net_assets, { sign: 'none' })}
          </span>
        </div>
        <span className="text-[11px] tabular-nums text-[var(--ui-text-muted)]">
          近 {data.length} 月 {hidden ? '••' : formatMoney(delta)}
        </span>
      </div>

      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="w-full overflow-visible"
        style={{ height: 84 }}
        role="img"
        aria-label="近 6 个月净资产走势"
      >
        {areaPath && (
          <path d={areaPath} fill="var(--ui-accent-solid)" fillOpacity="0.06" />
        )}
        <path
          d={linePath}
          fill="none"
          stroke="var(--ui-accent-solid)"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        {points.map((p, idx) => {
          const isActive = idx === activeIndex;
          return (
            <g key={p.item.month}>
              <circle
                cx={p.x}
                cy={p.y}
                r={isActive ? 4.5 : 2.5}
                fill={isActive ? 'var(--ui-accent-solid)' : 'var(--ui-surface-canvas)'}
                stroke="var(--ui-accent-solid)"
                strokeWidth="1.75"
              />
            </g>
          );
        })}
      </svg>

      <div
        className="mt-1.5 grid gap-1"
        style={{ gridTemplateColumns: `repeat(${data.length}, minmax(0, 1fr))` }}
      >
        {data.map((item, idx) => {
          const isActive = idx === activeIndex;
          return (
            <button
              key={item.month}
              type="button"
              onClick={() => setSelectedIdx(idx)}
              className="rounded-[6px] py-1 text-center text-[11px] tabular-nums transition-colors"
              style={{
                background: isActive ? 'var(--ui-surface-interactive-active)' : 'transparent',
                color: isActive ? 'var(--ui-text-primary)' : 'var(--ui-text-muted)',
                fontWeight: isActive ? 500 : 400,
              }}
            >
              {trendLabel(item.month)}
            </button>
          );
        })}
      </div>
    </div>
  );
};
