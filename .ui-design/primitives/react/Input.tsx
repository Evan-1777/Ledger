import { forwardRef, type InputHTMLAttributes, type ReactNode } from 'react';
import { X } from 'lucide-react';

export type InputSize = 'sm' | 'md';

export interface InputProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'size'> {
  size?: InputSize;
  leadingIcon?: ReactNode;
  clearable?: boolean;
  onClear?: () => void;
  invalid?: boolean;
  containerClassName?: string;
}

export const Input = forwardRef<HTMLInputElement, InputProps>(function Input(
  {
    size = 'md',
    leadingIcon,
    clearable = false,
    onClear,
    invalid = false,
    disabled = false,
    value,
    className = '',
    containerClassName = '',
    ...rest
  },
  ref,
) {
  const showClear = clearable && Boolean(value) && !disabled && Boolean(onClear);

  return (
    <div
      data-size={size}
      data-invalid={invalid ? 'true' : undefined}
      data-disabled={disabled ? 'true' : undefined}
      className={`ui-input-wrap ${containerClassName}`.trim()}
    >
      {leadingIcon && (
        <span className="ui-input__icon" aria-hidden="true">
          {leadingIcon}
        </span>
      )}
      <input
        ref={ref}
        value={value}
        disabled={disabled}
        aria-invalid={invalid || undefined}
        className={`ui-input__field ${className}`.trim()}
        {...rest}
      />
      {showClear && (
        <button
          type="button"
          className="ui-input__clear"
          aria-label="清空输入"
          onClick={(event) => {
            event.currentTarget.parentElement?.querySelector('input')?.focus();
            onClear?.();
          }}
        >
          <X size={12} strokeWidth={1.5} />
        </button>
      )}
    </div>
  );
});
