import type { FC } from 'react';
import { Check } from 'lucide-react';
import { lifecycle } from '../../native/lifecycle';
import type { ThemeMode } from '../../state/PreferencesContext';

const OPTIONS: ReadonlyArray<readonly [ThemeMode, string]> = [
  ['system', '跟随系统'],
  ['light', '浅色'],
  ['dark', '深色'],
];

export const AppearancePicker: FC<{
  value: ThemeMode;
  onChange: (mode: ThemeMode) => void;
}> = ({ value, onChange }) => (
  <fieldset className="ld-appearance">
    <legend>外观</legend>
    {OPTIONS.map(([mode, label]) => (
      <label key={mode}>
        <input
          type="radio"
          name="appearance"
          value={mode}
          checked={value === mode}
          onChange={() => {
            lifecycle.impactLight();
            onChange(mode);
          }}
        />
        <span className="ld-swatch" aria-hidden="true">
          {(mode === 'system' ? (['light', 'dark'] as const) : ([mode] as const)).map((tone) => (
            <span key={tone} data-theme="mono" data-appearance={tone}>
              <svg viewBox="0 0 92 88" fill="currentColor">
                <rect x="12" y="13" width="24" height="4" rx="2" opacity=".4" />
                <rect x="12" y="24" width="42" height="8" rx="2" />
                {[12, 22, 16, 30, 8, 18, 26, 14, 34].map((h, i) => (
                  <rect
                    key={i}
                    x={12 + i * 8}
                    y={74 - h}
                    width="4"
                    height={h}
                    rx="1"
                    fill={i === 8 ? 'var(--ui-status-success-fg)' : 'currentColor'}
                  />
                ))}
              </svg>
            </span>
          ))}
        </span>
        <span className="ld-choice">
          {label}
          <Check aria-hidden="true" />
        </span>
      </label>
    ))}
  </fieldset>
);
