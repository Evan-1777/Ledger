export function BudgetDial({
  percent,
  tone = 'normal',
}: {
  percent: number;
  tone?: 'normal' | 'warning' | 'exceeded';
}) {
  const safe = Number.isFinite(percent) ? Math.max(0, Math.round(percent)) : 0;
  const dialTone = tone === 'exceeded' ? 'danger' : tone === 'warning' ? 'warning' : undefined;
  return (
    <span className="ld-dial" data-tone={dialTone}>
      <svg viewBox="0 0 64 64" aria-hidden="true">
        <circle cx="32" cy="32" r="29" />
        <circle
          cx="32"
          cy="32"
          r="29"
          pathLength="100"
          strokeDasharray={`${Math.min(100, safe)} 100`}
        />
      </svg>
      {safe > 999 ? '>999' : safe}%
    </span>
  );
}
