import { MoneyText } from '../primitives';
import { formatMoney } from '../../lib/format';

export const money = (cents: number) => formatMoney(cents / 100, { sign: 'none' });
export const monthName = (month: string) => month.slice(0, 4) + ' 年 ' + Number(month.slice(5)) + ' 月';

export function Figure({ cents }: { cents: number }) {
  const value = (cents < 0 ? '−' : '') + money(cents);
  return (
    <MoneyText
      size="hero"
      value={value}
      className="ld-figure"
      style={{ fontSize: `min(48px, ${155 / value.length}cqw)` }}
    />
  );
}

export function DailySpendPlot({
  daily,
  day,
  last,
  onSelectDay,
}: {
  daily: number[];
  day: number | null;
  last: number;
  onSelectDay: (nextDay: number) => void;
}) {
  const count = daily.length;
  const max = Math.max(0, ...daily);
  const scale = Math.max(10000, Math.ceil(max / 10000) * 10000);
  const activeDay = Math.min(count, Math.max(1, day ?? last));
  const formatTick = (cents: number) => {
    const yuan = cents / 100;
    if (yuan === 0) return '0';
    if (yuan >= 10000) return `${(yuan / 10000).toFixed(yuan >= 100000 ? 0 : 1).replace(/\.0$/, '')}万`;
    return String(Math.round(yuan));
  };

  return (
    <div className="ld-plot">
      <div className="ld-scale" aria-hidden="true">
        <span>{formatTick(scale)}</span>
        <span>{formatTick(scale / 2)}</span>
        <span>0</span>
      </div>
      <div className="ld-bars" aria-hidden="true">
        {daily.map((value, i) => (
          <div key={i} data-active={i + 1 === activeDay}>
            <i style={{ height: `${scale > 0 ? (value / scale) * 100 : 0}%` }} />
            {([1, 5, 10, 15, 20, 25, 30].includes(i + 1) || day === i + 1) && (
              <small hidden={day !== null && Math.abs(day - i - 1) < 2 && day !== i + 1}>
                {i + 1}
              </small>
            )}
          </div>
        ))}
      </div>
      <input
        type="range"
        min={1}
        max={count}
        value={activeDay}
        aria-label="按日期查看支出"
        aria-valuetext={`${activeDay} 日，支出 ${money(daily[activeDay - 1] ?? 0)}`}
        onChange={(e) => onSelectDay(Number(e.target.value))}
        onClick={(e) => onSelectDay(Number(e.currentTarget.value))}
      />
    </div>
  );
}
