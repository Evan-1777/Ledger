export interface PrecisionSliderProps {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  defaultValue?: number;
  origin?: number;
  displayValue: string;
  onChange: (value: number) => void;
  className?: string;
}

export function PrecisionSlider({
  label,
  value,
  min,
  max,
  step = 1,
  defaultValue,
  origin,
  displayValue,
  onChange,
  className = '',
}: PrecisionSliderProps) {
  const span = max - min || 1;
  const pct = Math.max(0, Math.min(100, ((value - min) / span) * 100));
  const originPct =
    origin !== undefined ? Math.max(0, Math.min(100, ((origin - min) / span) * 100)) : 0;
  const detentPct =
    defaultValue !== undefined
      ? Math.max(0, Math.min(100, ((defaultValue - min) / span) * 100))
      : null;

  const isBipolar = origin !== undefined;
  const fillLeftPct = isBipolar ? Math.min(originPct, pct) : 0;
  const fillWidthPct = isBipolar ? Math.abs(pct - originPct) : pct;
  const isModified = defaultValue !== undefined && Math.abs(value - defaultValue) >= step / 2;

  return (
    <div className={`ui-slider ${className}`.trim()} data-modified={isModified ? 'true' : undefined}>
      <div className="ui-slider__meta">
        <span className="ui-slider__label">{label}</span>
        <button
          type="button"
          className="ui-slider__value"
          aria-label={`重置${label}`}
          onClick={() => {
            if (defaultValue !== undefined) onChange(defaultValue);
          }}
        >
          {displayValue}
        </button>
      </div>
      <div className="ui-slider__control">
        <input
          type="range"
          min={min}
          max={max}
          step={step}
          value={value}
          aria-label={label}
          aria-valuetext={displayValue}
          className="ui-slider__input"
          onChange={(event) => onChange(Number(event.target.value))}
          onDoubleClick={() => {
            if (defaultValue !== undefined) onChange(defaultValue);
          }}
        />
        <div className="ui-slider__track" aria-hidden="true">
          <div className="ui-slider__inner">
            <span
              className="ui-slider__fill"
              style={
                isBipolar && fillWidthPct < 1
                  ? {
                      left: `clamp(0px, calc(${originPct}% - 3px), calc(100% - 6px))`,
                      width: 'var(--ui-slider-fill-min-width)',
                    }
                  : { left: `${fillLeftPct}%`, width: `max(var(--ui-slider-fill-min-width), ${fillWidthPct}%)` }
              }
            />
            {(isBipolar ? originPct : detentPct) !== null &&
              (isBipolar ? originPct : detentPct!) > 2 &&
              (isBipolar ? originPct : detentPct!) < 98 && (
                <span
                  className="ui-slider__detent"
                  data-origin={isBipolar ? 'true' : undefined}
                  style={{ left: `${isBipolar ? originPct : detentPct}%` }}
                />
              )}
          </div>
        </div>
      </div>
    </div>
  );
}
