import { useId, useState } from 'react';
import type { FC } from 'react';
import type { MonthlyTrend, NetWorthPoint } from '../lib/api';
import { formatMoney } from '../lib/format';
import { trendLabel } from '../pages/statsUtils';
import { MoneyText } from './primitives';

/** Compact axis tick formatter (e.g. ¥0, ¥3.5k, ¥12.6万) */
function formatAxisTick(value: number): string {
  const abs = Math.abs(value);
  const sign = value < 0 ? '−' : '';
  if (abs === 0) return '0';
  if (abs >= 10000) {
    const w = abs / 10000;
    return `${sign}${w >= 10 ? w.toFixed(0) : w.toFixed(1).replace(/\.0$/, '')}万`;
  }
  if (abs >= 1000) {
    const k = abs / 1000;
    return `${sign}${k >= 10 ? k.toFixed(0) : k.toFixed(1).replace(/\.0$/, '')}k`;
  }
  return `${sign}${Math.round(abs)}`;
}

/** Round scale ceiling nicely so Y-axis ticks are clean numbers */
function niceCeiling(rawMax: number): number {
  if (rawMax <= 0) return 100;
  const exp = Math.pow(10, Math.floor(Math.log10(rawMax)));
  const norm = rawMax / exp;
  const nice = norm <= 1.2 ? 1.2 : norm <= 2 ? 2 : norm <= 3 ? 3 : norm <= 5 ? 5 : norm <= 8 ? 8 : 10;
  return nice * exp;
}

/** Smooth monotonic-like cubic Bezier path through data points */
function buildSmoothSpline(pts: ReadonlyArray<{ x: number; y: number }>): string {
  if (pts.length === 0) return '';
  if (pts.length === 1) return `M ${pts[0].x.toFixed(1)} ${pts[0].y.toFixed(1)}`;
  const segs = [`M ${pts[0].x.toFixed(1)} ${pts[0].y.toFixed(1)}`];
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[Math.max(0, i - 1)];
    const p1 = pts[i];
    const p2 = pts[i + 1];
    const p3 = pts[Math.min(pts.length - 1, i + 2)];
    const dx = p2.x - p1.x;
    const m1 = ((p2.y - p0.y) / (p2.x - p0.x || 1)) * 0.25;
    const m2 = ((p3.y - p1.y) / (p3.x - p1.x || 1)) * 0.25;
    const cp1x = p1.x + dx / 3;
    const cp1y = p1.y + m1 * dx;
    const cp2x = p2.x - dx / 3;
    const cp2y = p2.y - m2 * dx;
    segs.push(
      `C ${cp1x.toFixed(1)} ${cp1y.toFixed(1)}, ${cp2x.toFixed(1)} ${cp2y.toFixed(1)}, ${p2.x.toFixed(1)} ${p2.y.toFixed(1)}`
    );
  }
  return segs.join(' ');
}

export const MonthlyTrendChart: FC<{
  data: MonthlyTrend[];
  mode: 'expense' | 'income';
}> = ({ data, mode }) => {
  const [selectedIdx, setSelectedIdx] = useState<number>(() => Math.max(0, data.length - 1));

  if (data.length === 0) return null;

  const activeIndex = Math.min(selectedIdx, data.length - 1);
  const activePoint = data[activeIndex];
  const values = data.map((d) => (mode === 'income' ? d.income : d.expense));
  const ceiling = niceCeiling(Math.max(...values, 0));

  const primaryColor = mode === 'income' ? 'var(--fin-income)' : 'var(--ui-identity-copper)';
  const secondaryColor = 'var(--ui-identity-lagoon)';
  const activeVal = mode === 'income' ? activePoint.income : activePoint.expense;
  const activeOther = mode === 'income' ? activePoint.expense : activePoint.income;

  // Dual series paired bars when both income & expense exist in dataset
  const hasSecondary = data.some((d) => (mode === 'income' ? d.expense : d.income) > 0);
  const dualMax = hasSecondary
    ? niceCeiling(Math.max(...data.flatMap((d) => [d.expense, d.income]), 0))
    : ceiling;
  const yTicks = [dualMax, dualMax / 2, 0];

  return (
    <div className="pt-1 pb-2">
      {/* Interactive readout bar */}
      <div className="flex items-baseline justify-between gap-2 pb-3">
        <div className="flex items-baseline gap-2 min-w-0">
          <span className="text-[12px] font-medium tabular-nums text-[var(--ui-text-muted)]">
            {activePoint.month}
          </span>
          <MoneyText
            value={formatMoney(activeVal, { sign: 'none' })}
            size="md"
            className="text-[16px]"
            style={{ color: mode === 'income' ? 'var(--fin-income)' : 'var(--ui-text-primary)' }}
          />
        </div>
        <div className="flex items-center gap-3 text-[11px] tabular-nums text-[var(--ui-text-muted)]">
          <span className="inline-flex items-center gap-1">
            <span
              className="h-2 w-2 rounded-full"
              style={{ background: primaryColor }}
              aria-hidden="true"
            />
            {mode === 'income' ? '收入' : '支出'}
          </span>
          {hasSecondary && (
            <span className="inline-flex items-center gap-1">
              <span
                className="h-2 w-2 rounded-full"
                style={{ background: secondaryColor }}
                aria-hidden="true"
              />
              {mode === 'income' ? '支出' : '收入'} {formatMoney(activeOther, { sign: 'none' })}
            </span>
          )}
        </div>
      </div>

      {/* Plot with Y-axis reference ticks & crisp paired bars */}
      <div className="relative flex gap-2.5">
        {/* Left Y-axis labels */}
        <div
          className="flex flex-col justify-between pb-6 text-right text-[10.5px] leading-none tabular-nums text-[var(--ui-text-quaternary)] select-none"
          style={{ width: 32, height: 146 }}
          aria-hidden="true"
        >
          {yTicks.map((tick, idx) => (
            <span key={idx}>{formatAxisTick(tick)}</span>
          ))}
        </div>

        {/* Chart area */}
        <div className="relative flex-1 min-w-0">
          {/* Dashed horizontal gridlines */}
          <div
            className="pointer-events-none absolute inset-x-0 top-0 bottom-6 flex flex-col justify-between"
            aria-hidden="true"
          >
            {yTicks.map((_, idx) => (
              <div
                key={idx}
                className="w-full"
                style={{
                  borderBottom:
                    idx === yTicks.length - 1
                      ? '0.5px solid var(--ui-border-default)'
                      : '0.5px dashed var(--ui-border-hairline)',
                }}
              />
            ))}
          </div>

          {/* Interactive month columns */}
          <div
            className="relative grid gap-1.5"
            style={{
              gridTemplateColumns: `repeat(${data.length}, minmax(0, 1fr))`,
              height: 146,
            }}
            role="group"
            aria-label="近 6 个月趋势"
          >
            {data.map((item, idx) => {
              const primary = mode === 'income' ? item.income : item.expense;
              const secondary = mode === 'income' ? item.expense : item.income;
              const pPct = primary <= 0 ? 0 : Math.max(4, Math.round((primary / dualMax) * 100));
              const sPct = secondary <= 0 ? 0 : Math.max(4, Math.round((secondary / dualMax) * 100));
              const isActive = idx === activeIndex;

              return (
                <button
                  key={item.month}
                  type="button"
                  onClick={() => setSelectedIdx(idx)}
                  aria-pressed={isActive}
                  aria-label={`${item.month} ${formatMoney(primary, { sign: 'none' })}`}
                  className="flex h-full flex-col items-center justify-end gap-2 focus-visible:outline-2 focus-visible:outline-[var(--ui-border-focus)] rounded-[6px]"
                >
                  <div className="flex w-full flex-1 items-end justify-center gap-[3px] px-0.5">
                    {/* Primary series bar */}
                    <span
                      className="rounded-t-[4px] rounded-b-[1px] transition-all duration-150"
                      style={{
                        width: hasSecondary ? 10 : 16,
                        height: pPct > 0 ? `${pPct}%` : '3px',
                        background: pPct > 0 ? primaryColor : 'var(--ui-border-default)',
                        opacity: pPct > 0 ? (isActive ? 1 : 0.42) : 0.65,
                      }}
                    />
                    {/* Optional companion bar */}
                    {hasSecondary && (
                      <span
                        className="rounded-t-[4px] rounded-b-[1px] transition-all duration-150"
                        style={{
                          width: 10,
                          height: sPct > 0 ? `${sPct}%` : '3px',
                          background: sPct > 0 ? secondaryColor : 'var(--ui-border-default)',
                          opacity: sPct > 0 ? (isActive ? 0.9 : 0.28) : 0.45,
                        }}
                      />
                    )}
                  </div>
                  <span
                    className="rounded-full px-1.5 py-0.5 text-[11px] leading-none tabular-nums transition-colors"
                    style={{
                      background: isActive ? 'var(--ui-surface-panel)' : 'transparent',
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
      </div>
    </div>
  );
};

export const NetWorthTrendChart: FC<{
  data: NetWorthPoint[];
  hidden?: boolean;
}> = ({ data, hidden = false }) => {
  const gradId = useId();
  const [selectedIdx, setSelectedIdx] = useState<number>(() => Math.max(0, data.length - 1));

  if (data.length === 0) return null;

  const activeIndex = Math.min(selectedIdx, data.length - 1);
  const active = data[activeIndex];
  const values = data.map((d) => d.net_assets);
  const rawMin = Math.min(...values);
  const rawMax = Math.max(...values);
  const rawSpan = rawMax - rawMin;
  const padDomain = rawSpan === 0 ? Math.max(Math.abs(rawMax) * 0.15, 100) : rawSpan * 0.16;
  const minVal = rawMin - padDomain;
  const maxVal = rawMax + padDomain;
  const span = Math.max(maxVal - minVal, 1);

  const width = 300;
  const height = 108;
  const padX = 10;
  const padY = 10;
  const usableW = width - padX * 2;
  const usableH = height - padY * 2;

  const points = data.map((d, i) => {
    const x = data.length === 1 ? width / 2 : padX + (i / (data.length - 1)) * usableW;
    const y = padY + (1 - (d.net_assets - minVal) / span) * usableH;
    return { x, y, item: d };
  });

  const linePath = buildSmoothSpline(points);
  const areaPath =
    points.length > 1
      ? `${linePath} L ${points[points.length - 1].x.toFixed(1)} ${height - padY} L ${points[0].x.toFixed(1)} ${height - padY} Z`
      : '';

  const activePt = points[activeIndex];
  const firstNet = data[0]?.net_assets ?? 0;
  const lastNet = data[data.length - 1]?.net_assets ?? 0;
  const delta = lastNet - firstNet;
  const strokeTone = delta >= 0 ? 'var(--ui-identity-lagoon)' : 'var(--ui-identity-copper)';
  const yTicks = [rawMax, (rawMax + rawMin) / 2, rawMin];

  return (
    <div className="pt-1 pb-2">
      <div className="flex items-baseline justify-between gap-2 pb-3">
        <div className="flex items-baseline gap-2 min-w-0">
          <span className="text-[12px] font-medium tabular-nums text-[var(--ui-text-muted)]">
            {active.month}
          </span>
          {hidden ? (
            <span className="text-[16px] font-medium tabular-nums text-[var(--ui-text-primary)]">
              ••••••
            </span>
          ) : (
            <MoneyText
              value={formatMoney(active.net_assets, { sign: active.net_assets < 0 ? 'auto' : 'none' })}
              size="md"
              className="text-[16px] text-[var(--ui-text-primary)]"
            />
          )}
        </div>
        <span
          className="text-[11.5px] font-medium tabular-nums"
          style={{ color: hidden ? 'var(--ui-text-muted)' : strokeTone }}
        >
          近 {data.length} 月 {hidden ? '••' : formatMoney(delta)}
        </span>
      </div>

      <div className="flex gap-2.5">
        <div
          className="flex flex-col justify-between py-2 text-right text-[10.5px] leading-none tabular-nums text-[var(--ui-text-quaternary)] select-none"
          style={{ width: 34, height }}
          aria-hidden="true"
        >
          {yTicks.map((t, i) => (
            <span key={i}>{hidden ? '••' : formatAxisTick(t)}</span>
          ))}
        </div>

        <div className="flex-1 min-w-0">
          <svg
            viewBox={`0 0 ${width} ${height}`}
            className="w-full overflow-visible"
            style={{ height }}
            role="img"
            aria-label="近 6 个月净资产走势"
          >
            <defs>
              <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor={strokeTone} stopOpacity="0.22" />
                <stop offset="100%" stopColor={strokeTone} stopOpacity="0.0" />
              </linearGradient>
            </defs>

            {/* Horizontal dashed reference lines */}
            {[padY, height / 2, height - padY].map((y, idx) => (
              <line
                key={idx}
                x1={padX}
                x2={width - padX}
                y1={y}
                y2={y}
                stroke="var(--ui-border-hairline)"
                strokeWidth="0.75"
                strokeDasharray={idx === 2 ? undefined : '3 3'}
              />
            ))}

            {/* Vertical guide line at selected point */}
            {activePt && (
              <line
                x1={activePt.x}
                x2={activePt.x}
                y1={activePt.y}
                y2={height - padY}
                stroke={strokeTone}
                strokeOpacity="0.35"
                strokeWidth="1"
                strokeDasharray="2 2"
              />
            )}

            {areaPath && <path d={areaPath} fill={`url(#${gradId})`} />}

            <path
              d={linePath}
              fill="none"
              stroke={strokeTone}
              strokeWidth="2.25"
              strokeLinecap="round"
              strokeLinejoin="round"
            />

            {points.map((p, idx) => {
              const isActive = idx === activeIndex;
              return (
                <g key={p.item.month}>
                  {isActive && (
                    <circle
                      cx={p.x}
                      cy={p.y}
                      r={8}
                      fill={strokeTone}
                      fillOpacity="0.16"
                    />
                  )}
                  <circle
                    cx={p.x}
                    cy={p.y}
                    r={isActive ? 4 : 2.2}
                    fill={isActive ? strokeTone : 'var(--ui-surface-canvas)'}
                    stroke={strokeTone}
                    strokeWidth="1.75"
                  />
                </g>
              );
            })}
          </svg>

          <div
            className="mt-1 grid gap-1"
            style={{ gridTemplateColumns: `repeat(${data.length}, minmax(0, 1fr))` }}
          >
            {data.map((item, idx) => {
              const isActive = idx === activeIndex;
              return (
                <button
                  key={item.month}
                  type="button"
                  onClick={() => setSelectedIdx(idx)}
                  className="rounded-full py-1 text-center text-[11px] tabular-nums transition-colors"
                  style={{
                    background: isActive ? 'var(--ui-surface-panel)' : 'transparent',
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
      </div>
    </div>
  );
};
