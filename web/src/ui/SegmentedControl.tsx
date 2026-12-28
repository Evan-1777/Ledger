import { useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { Tooltip } from './Tooltip';

export interface SegmentedOption<T extends string> {
  id: T;
  label?: string;
  count?: number;
  icon?: ReactNode;
  ariaLabel?: string;
  tooltip?: string;
}

export interface SegmentedControlProps<T extends string> {
  options: readonly SegmentedOption<T>[];
  value: T;
  onValueChange: (value: T) => void;
  ariaLabel: string;
  size?: 'xs' | 'sm';
  shape?: 'rect' | 'pill';
  pageLevel?: boolean;
  className?: string;
  testId?: string;
}

function formatOptionName(option: SegmentedOption<string>) {
  const name = option.ariaLabel ?? option.label ?? option.id;
  return option.count === undefined ? name : `${name} ${option.count}`;
}

export function SegmentedControl<T extends string>({
  options,
  value,
  onValueChange,
  ariaLabel,
  size = 'sm',
  shape = 'rect',
  pageLevel = false,
  className = '',
  testId,
}: SegmentedControlProps<T>) {
  const count = options.length;
  const isPageGroup = pageLevel && count >= 3 && count <= 5;
  const optionsSignature = options
    .map((o) => `${o.id}:${o.label ?? ''}:${o.count ?? ''}:${o.icon ? 1 : 0}`)
    .join('|');
  const railRef = useRef<HTMLDivElement>(null);
  const restoreFocusRef = useRef(false);
  const [compact, setCompact] = useState(false);
  const [thumb, setThumb] = useState<{ left: number; width: number; visible: boolean }>({
    left: 0,
    width: 0,
    visible: false,
  });
  const [ready, setReady] = useState(false);

  // Measure actual active button box so unequal-width labels and icons align to subpixel precision.
  useLayoutEffect(() => {
    const rail = railRef.current;
    if (!rail) return;
    let cancelled = false;
    let readyFrame = 0;

    if (restoreFocusRef.current) {
      rail.querySelector<HTMLElement>(compact ? 'select' : '[aria-selected="true"]')?.focus();
      restoreFocusRef.current = false;
    }

    const buttons = Array.from(rail.querySelectorAll<HTMLButtonElement>('button.ui-segmented__item'));

    const syncGeometry = () => {
      if (cancelled) return;
      const style = getComputedStyle(rail);
      const padX = (parseFloat(style.paddingLeft) || 0) + (parseFloat(style.paddingRight) || 0);
      const available = rail.clientWidth - padX;
      // Equal-width cells can clip a long label even when the row itself fits.
      const required = buttons.reduce((sum, btn) => sum + btn.scrollWidth, 0);
      const nextCompact = available > 0 && (style.display === 'grid'
        ? buttons.some((btn) => btn.scrollWidth > btn.clientWidth + 1 || btn.offsetWidth > available / count + 1)
        : required > available + 2);
      if (nextCompact !== compact) {
        restoreFocusRef.current = rail.contains(document.activeElement);
        setCompact(nextCompact);
        return;
      }

      if (nextCompact) {
        setThumb((prev) => (prev.visible ? { ...prev, visible: false } : prev));
        return;
      }

      const activeBtn = buttons.find((btn) => btn.dataset.active === 'true') ?? buttons[0];
      if (!activeBtn) return;
      const nextLeft = activeBtn.offsetLeft;
      const nextWidth = activeBtn.offsetWidth;
      if (nextWidth > 0) {
        setThumb((prev) =>
          prev.visible && Math.abs(prev.left - nextLeft) < 0.5 && Math.abs(prev.width - nextWidth) < 0.5
            ? prev
            : { left: nextLeft, width: nextWidth, visible: true },
        );
        if (!ready) {
          readyFrame = requestAnimationFrame(() => {
            if (!cancelled) setReady(true);
          });
        }
      }
    };

    syncGeometry();
    const observer = new ResizeObserver(syncGeometry);
    observer.observe(rail);
    buttons.forEach((btn) => observer.observe(btn));
    document.fonts?.ready.then(syncGeometry).catch(() => {});

    return () => {
      cancelled = true;
      cancelAnimationFrame(readyFrame);
      observer.disconnect();
    };
  }, [compact, count, optionsSignature, ready, value, isPageGroup, size, shape]);

  const handleTabKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    if (count <= 1) return;
    let nextIndex: number | null = null;
    if (event.key === 'ArrowRight') nextIndex = (index + 1) % count;
    else if (event.key === 'ArrowLeft') nextIndex = (index - 1 + count) % count;
    else if (event.key === 'Home') nextIndex = 0;
    else if (event.key === 'End') nextIndex = count - 1;
    if (nextIndex === null) return;
    event.preventDefault();
    const nextOption = options[nextIndex];
    if (!nextOption) return;
    onValueChange(nextOption.id);
    const buttons = railRef.current?.querySelectorAll<HTMLButtonElement>('button.ui-segmented__item');
    buttons?.[nextIndex]?.focus();
  };

  return (
    <div
      ref={railRef}
      role={compact ? undefined : 'tablist'}
      aria-label={compact ? undefined : ariaLabel}
      data-size={size}
      data-shape={shape}
      data-page-group={isPageGroup ? 'true' : undefined}
      data-cols={isPageGroup ? String(count) : undefined}
      data-compact={compact ? 'true' : undefined}
      data-ready={ready ? 'true' : undefined}
      data-testid={testId}
      className={`ui-segmented ${className}`.trim()}
    >
      <span
        aria-hidden="true"
        className="ui-segmented__thumb"
        style={{
          width: `${thumb.width}px`,
          transform: `translate3d(${thumb.left}px, 0, 0)`,
          opacity: thumb.visible ? 1 : 0,
        }}
      />
      {options.map((option, index) => {
        const active = option.id === value;
        const iconOnly = Boolean(option.icon && !option.label && option.count === undefined);
        const button = (
          <button
            key={option.id}
            type="button"
            role="tab"
            tabIndex={active ? 0 : -1}
            aria-selected={active}
            aria-label={formatOptionName(option)}
            data-icon-only={iconOnly ? 'true' : undefined}
            data-active={active ? 'true' : 'false'}
            className="ui-segmented__item"
            onClick={() => onValueChange(option.id)}
            onKeyDown={(event) => handleTabKeyDown(event, index)}
          >
            {option.icon && (
              <span className="ui-segmented__icon" aria-hidden="true">
                {option.icon}
              </span>
            )}
            {(option.label !== undefined || option.count !== undefined) && (
              <span className="ui-segmented__label">
                {option.label}
                {option.count !== undefined && (
                  <span className="ui-segmented__count">{option.count}</span>
                )}
              </span>
            )}
          </button>
        );
        if (option.tooltip) {
          return (
            <Tooltip key={option.id} content={option.tooltip}>
              {button}
            </Tooltip>
          );
        }
        return button;
      })}
      {compact && (
        <select
          className="ui-segmented__select"
          aria-label={ariaLabel}
          value={value}
          onChange={(event) => onValueChange(event.target.value as T)}
        >
          {options.map((option) => (
            <option key={option.id} value={option.id}>
              {formatOptionName(option)}
            </option>
          ))}
        </select>
      )}
    </div>
  );
}
