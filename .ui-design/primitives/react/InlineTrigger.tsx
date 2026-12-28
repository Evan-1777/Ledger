import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from 'react';
import { ChevronDown } from 'lucide-react';

export type InlineTriggerTone = 'neutral' | 'accent' | 'danger' | 'warning' | 'success';
export type InlineTriggerSurface = 'ghost' | 'tinted';

export interface InlineTriggerProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  icon?: ReactNode;
  label: ReactNode;
  tone?: InlineTriggerTone;
  surface?: InlineTriggerSurface;
  chevron?: boolean;
}

export const InlineTrigger = forwardRef<HTMLButtonElement, InlineTriggerProps>(
  function InlineTrigger(
    {
      icon,
      label,
      tone = 'neutral',
      surface = 'ghost',
      chevron = false,
      type = 'button',
      className = '',
      ...rest
    },
    ref,
  ) {
    return (
      <button
        ref={ref}
        type={type}
        data-tone={tone}
        data-surface={surface}
        className={`ui-trigger ${className}`.trim()}
        {...rest}
      >
        {icon && <span className="ui-trigger__icon" aria-hidden="true">{icon}</span>}
        <span>{label}</span>
        {chevron && (
          <span className="ui-trigger__chevron" aria-hidden="true">
            <ChevronDown size={13} strokeWidth={1.5} />
          </span>
        )}
      </button>
    );
  },
);
