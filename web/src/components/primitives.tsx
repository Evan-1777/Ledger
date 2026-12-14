import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { FC, ReactNode } from 'react';
import {
  AlertIcon,
  CheckIcon,
  CloseIcon,
  MoreHorizontalIcon,
} from './Icons';
import { useOverlayRegistration } from './OverlayStack';
import { resolveTone } from '../lib/format.ts';
import type { AmountTone } from '../lib/format.ts';
import { lifecycle } from '../native/lifecycle';

/* ============================== Body scroll lock refcount ============================== */

let scrollLockCount = 0;
let savedBodyOverflow = '';
let savedHtmlOverflow = '';

function lockBodyScroll(): () => void {
  if (typeof document === 'undefined') return () => {};
  if (scrollLockCount === 0) {
    savedBodyOverflow = document.body.style.overflow;
    savedHtmlOverflow = document.documentElement.style.overflow;
    document.body.style.overflow = 'hidden';
    document.documentElement.style.overflow = 'hidden';
  }
  scrollLockCount += 1;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    scrollLockCount = Math.max(0, scrollLockCount - 1);
    if (scrollLockCount === 0) {
      document.body.style.overflow = savedBodyOverflow;
      document.documentElement.style.overflow = savedHtmlOverflow;
    }
  };
}

function focusFirstElement(container: HTMLElement | null) {
  if (!container) return;
  const focusable = container.querySelector<HTMLElement>(
    'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
  );
  if (focusable) {
    focusable.focus({ preventScroll: true });
  } else {
    container.focus({ preventScroll: true });
  }
}

function scrollTargetIntoSheetBody(body: HTMLElement | null, target: HTMLElement | null) {
  if (!body || !target || !body.contains(target)) return;
  const bodyRect = body.getBoundingClientRect();
  const targetRect = target.getBoundingClientRect();
  const pad = 12;
  let delta = 0;
  if (targetRect.top < bodyRect.top + pad) {
    delta = targetRect.top - (bodyRect.top + pad);
  } else if (targetRect.bottom > bodyRect.bottom - pad) {
    delta = targetRect.bottom - (bodyRect.bottom - pad);
  }
  if (delta !== 0) {
    if (typeof body.scrollBy === 'function') {
      body.scrollBy({ top: delta, behavior: 'smooth' });
    } else {
      body.scrollTop += delta;
    }
  }
}

/* ============================== GroupedCard (+ Panel alias) ============================== */

export interface GroupedCardProps {
  variant?: 'plain' | 'hero' | 'grouped';
  className?: string;
  children: ReactNode;
}

export const GroupedCard: FC<GroupedCardProps> = ({
  variant = 'grouped',
  className = '',
  children,
}) => {
  const base =
    variant === 'grouped'
      ? 'bg-[var(--bg-surface)] shadow-[var(--shadow-card)] rounded-[var(--r-lg)]'
      : variant === 'hero'
        ? 'bg-[var(--bg-surface)] shadow-[var(--shadow-card)] rounded-[var(--r-lg)]'
        : 'bg-[var(--bg-surface)] shadow-[var(--shadow-card)] rounded-[var(--r-lg)]';
  return <div className={`${base} ${className}`}>{children}</div>;
};

export const Panel = GroupedCard;

export const PAGE_WIDTH = 'mx-auto w-full px-[16px] md:max-w-[720px] lg:max-w-[1120px] lg:px-[28px]';

export function PageHeader({ title, actions }: { title: string; actions?: ReactNode }) {
  return (
    <header className={`${PAGE_WIDTH} flex flex-wrap items-center justify-between gap-x-3 gap-y-2.5 pb-4`}>
      <h1 className="m-0 text-[26px] font-bold tracking-[-0.02em] text-[var(--fg-primary)]">{title}</h1>
      {actions}
    </header>
  );
}

export function HeroBand({ primary, metrics, footer }: {
  primary: ReactNode;
  metrics?: ReactNode;
  footer?: ReactNode;
}) {
  return (
    <section className="rounded-[var(--r-lg)] bg-[var(--bg-surface)] shadow-[var(--shadow-card)] p-4 sm:p-5 lg:p-6">
      <div className="grid items-start gap-4 sm:gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
        <div className="min-w-0">{primary}</div>
        {metrics && (
          <dl className="grid min-w-0 grid-cols-[repeat(auto-fit,minmax(min(100%,100px),1fr))] items-start gap-3 sm:gap-5">
            {metrics}
          </dl>
        )}
      </div>
      {footer && <div className="mt-4 sm:mt-5">{footer}</div>}
    </section>
  );
}

export function HeroMetric({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-[13px] font-medium text-[var(--label-secondary)]">{label}</dt>
      <dd className="mt-1 break-words text-[17px] font-semibold tabular-nums">{children}</dd>
    </div>
  );
}

type PillItem<T extends string> = { key: T; label: string; icon?: ReactNode };

export function PillTabs<T extends string>({ items, value, onChange, ariaLabel }: {
  items: readonly PillItem<T>[];
  value: T;
  onChange: (value: T) => void;
  ariaLabel: string;
}) {
  return (
    <div role="group" aria-label={ariaLabel} className="flex flex-wrap items-center gap-1">
      {items.map(({ key, label, icon }) => (
        <button
          key={key}
          type="button"
          aria-pressed={key === value}
          onClick={() => onChange(key)}
          className={`inline-flex min-h-[44px] lg:min-h-[36px] items-center gap-1 rounded-full px-2.5 text-[13px] font-semibold whitespace-nowrap sm:px-3.5 ${
            key === value
              ? 'bg-[var(--action-primary)] text-[var(--action-primary-fg)]'
              : 'text-[var(--label-secondary)] hover:bg-[var(--bg-panel)] hover:text-[var(--label-primary)]'
          }`}
        >
          {icon}{label}
        </button>
      ))}
    </div>
  );
}

/* ============================== IconButton ============================== */

export interface IconButtonProps {
  label: string;
  tone?: 'neutral' | 'danger' | 'accent';
  size?: number;
  onClick?: (e: React.MouseEvent<HTMLButtonElement>) => void;
  disabled?: boolean;
  pressed?: boolean;
  className?: string;
  ref?: React.Ref<HTMLButtonElement>;
  children: ReactNode;
}

export const IconButton: FC<IconButtonProps> = ({
  label,
  tone = 'neutral',
  size,
  onClick,
  disabled,
  pressed,
  className = '',
  ref,
  children,
}) => {
  const toneClass =
    tone === 'danger'
      ? 'text-[var(--label-secondary)] hover:text-[var(--tone-expense)] hover:bg-[var(--tone-expense-soft)]'
      : tone === 'accent'
        ? 'text-[var(--accent-text)] hover:bg-[var(--accent-soft)]'
        : 'text-[var(--label-secondary)] hover:text-[var(--label-primary)] hover:bg-[var(--bg-fill)]';

  return (
    <button
      ref={ref}
      type="button"
      aria-label={label}
      aria-pressed={pressed}
      title={label}
      disabled={disabled}
      onClick={onClick}
      style={size ? { width: size, height: size } : undefined}
      className={`${
        size ? '' : 'min-w-[44px] min-h-[44px] lg:min-w-[32px] lg:min-h-[32px]'
      } rounded-xl inline-flex items-center justify-center cursor-pointer transition-colors duration-150 disabled:opacity-35 disabled:cursor-not-allowed active:scale-[0.95] ${toneClass} ${className}`}
    >
      {children}
    </button>
  );
};

/* ============================== Button ============================== */

export type ButtonVariant =
  | 'primary'
  | 'accent'
  | 'secondary'
  | 'tinted'
  | 'ghost'
  | 'destructive'
  | 'subtle'
  | 'danger';
export type ButtonSize = 'sm' | 'md' | 'lg';

export interface ButtonProps {
  variant?: ButtonVariant;
  size?: ButtonSize;
  type?: 'button' | 'submit';
  form?: string;
  fullWidth?: boolean;
  disabled?: boolean;
  loading?: boolean;
  onClick?: (e: React.MouseEvent<HTMLButtonElement>) => void;
  className?: string;
  ref?: React.Ref<HTMLButtonElement>;
  children: ReactNode;
}

const BUTTON_VARIANT: Record<ButtonVariant, string> = {
  primary: 'bg-[var(--action-primary)] text-[var(--action-primary-fg)] hover:bg-[var(--action-primary-hover)]',
  accent: 'bg-[var(--accent)] text-[var(--fg-on-accent)] hover:brightness-105 shadow-[var(--accent-shadow)]',
  secondary:
    'bg-[var(--bg-panel)] text-[var(--label-primary)] hover:bg-[var(--bg-fill-hover)]',
  subtle:
    'bg-[var(--bg-fill)] text-[var(--label-primary)] hover:bg-[var(--bg-fill-hover)]',
  tinted:
    'bg-[var(--accent-soft)] text-[var(--accent-text)] hover:brightness-95',
  ghost: 'bg-transparent text-[var(--label-secondary)] hover:text-[var(--label-primary)] hover:bg-[var(--bg-fill)]',
  destructive: 'bg-[var(--tone-expense)] text-[var(--on-expense)] hover:brightness-105',
  danger: 'bg-[var(--tone-expense)] text-[var(--on-expense)] hover:brightness-105',
};

const BUTTON_SIZE: Record<ButtonSize, string> = {
  sm: 'min-h-[36px] lg:min-h-[32px] px-3 py-1.5 text-[13px] rounded-xl',
  md: 'min-h-[44px] lg:min-h-[36px] px-4 py-2 text-[14px] rounded-xl',
  lg: 'min-h-[48px] lg:min-h-[42px] px-5 py-2.5 text-[15px] rounded-[14px]',
};

export const Button: FC<ButtonProps> = ({
  variant = 'primary',
  size = 'md',
  type = 'button',
  form,
  fullWidth,
  disabled,
  loading,
  onClick,
  className = '',
  ref,
  children,
}) => (
  <button
    ref={ref}
    type={type}
    form={form}
    disabled={disabled || loading}
    aria-busy={loading || undefined}
    onClick={onClick}
    className={`inline-flex items-center justify-center gap-1.5 font-semibold whitespace-nowrap cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed active:scale-[0.95] transition-all duration-[140ms] ${fullWidth ? 'w-full min-w-0' : 'flex-shrink-0'} ${BUTTON_VARIANT[variant]} ${BUTTON_SIZE[size]} ${className}`}
  >
    {loading && (
      <span
        aria-hidden="true"
        className="w-3.5 h-3.5 rounded-full border-2 border-current border-t-transparent animate-spin flex-shrink-0"
      />
    )}
    {children}
  </button>
);

/* ============================== SegmentedControl ============================== */

export interface SegmentedItem {
  key: string;
  label: ReactNode;
  icon?: ReactNode;
}

export interface SegmentedControlProps {
  items: SegmentedItem[];
  value: string;
  onChange: (key: string) => void;
  ariaLabel?: string;
  compact?: boolean | 'xs';
  disabled?: boolean;
  className?: string;
}

export const SegmentedControl: FC<SegmentedControlProps> = ({
  items,
  value,
  onChange,
  ariaLabel,
  compact = false,
  disabled = false,
  className = '',
}) => {
  const activeIdx = Math.max(
    0,
    items.findIndex((i) => i.key === value)
  );
  const btnRefs = useRef<(HTMLButtonElement | null)[]>([]);

  const handleKeyDown = (e: React.KeyboardEvent, idx: number) => {
    if (disabled || items.length === 0) return;
    let nextIdx = -1;
    if (e.key === 'ArrowRight') nextIdx = (idx + 1) % items.length;
    else if (e.key === 'ArrowLeft') nextIdx = (idx - 1 + items.length) % items.length;
    else if (e.key === 'Home') nextIdx = 0;
    else if (e.key === 'End') nextIdx = items.length - 1;
    if (nextIdx >= 0) {
      e.preventDefault();
      onChange(items[nextIdx].key);
      btnRefs.current[nextIdx]?.focus();
    }
  };

  const labelVis =
    compact === 'xs'
      ? 'hidden min-[400px]:inline'
      : compact
        ? 'hidden sm:inline'
        : '';

  return (
    <div
      role="tablist"
      aria-label={ariaLabel}
      aria-disabled={disabled || undefined}
      className={`relative grid p-[3px] rounded-xl bg-[var(--bg-grouped)] select-none ${
        disabled ? 'opacity-60' : ''
      } ${className}`}
      style={{ gridTemplateColumns: `repeat(${Math.max(items.length, 1)}, minmax(0, 1fr))` }}
    >
      {items.length > 0 && (
        <span
          aria-hidden="true"
          className="pointer-events-none absolute top-[3px] bottom-[3px] left-[3px] rounded-[9px] bg-[var(--bg-segment-thumb)] shadow-[var(--shadow-segment)] transition-transform duration-[190ms] ease-[var(--ease-apple)]"
          style={{
            width: `calc((100% - 6px) / ${items.length})`,
            transform: `translateX(${activeIdx * 100}%)`,
          }}
        />
      )}
      {items.map((item, idx) => {
        const selected = item.key === value;
        return (
          <button
            key={item.key}
            ref={(el) => {
              btnRefs.current[idx] = el;
            }}
            type="button"
            role="tab"
            aria-selected={selected}
            aria-label={typeof item.label === 'string' ? item.label : undefined}
            tabIndex={selected ? 0 : -1}
            disabled={disabled}
            onClick={() => {
              if (disabled) return;
              lifecycle.impactLight();
              onChange(item.key);
            }}
            onKeyDown={(e) => handleKeyDown(e, idx)}
            className={`relative z-10 inline-flex items-center justify-center gap-1.5 min-h-[34px] px-2.5 py-1.5 rounded-[9px] text-[13px] font-semibold transition-colors duration-150 ${
              disabled ? 'cursor-not-allowed' : 'cursor-pointer'
            } ${
              selected
                ? 'text-[var(--label-primary)]'
                : 'text-[var(--label-secondary)] hover:text-[var(--label-primary)]'
            }`}
          >
            {item.icon}
            <span className={`truncate ${labelVis}`}>{item.label}</span>
          </button>
        );
      })}
    </div>
  );
};

/* ============================== Badge & Chip ============================== */

export type BadgeTone =
  | 'neutral'
  | 'brand'
  | 'accent'
  | 'expense'
  | 'income'
  | 'transfer'
  | 'repay'
  | 'warning';

export interface BadgeProps {
  tone?: BadgeTone;
  className?: string;
  children: ReactNode;
}

const BADGE_TONE: Record<BadgeTone, string> = {
  neutral: 'bg-[var(--bg-fill)] text-[var(--label-secondary)]',
  brand: 'bg-[var(--accent-soft)] text-[var(--accent-text)]',
  accent: 'bg-[var(--accent-soft)] text-[var(--accent-text)]',
  expense: 'bg-[var(--tone-expense-soft)] text-[var(--tone-expense)]',
  income: 'bg-[var(--tone-income-soft)] text-[var(--tone-income)]',
  transfer: 'bg-[var(--tone-transfer-soft)] text-[var(--tone-transfer)]',
  repay: 'bg-[var(--tone-repay-soft)] text-[var(--tone-repay)]',
  warning: 'bg-[var(--tone-warning-soft)] text-[var(--tone-warning)]',
};

export const Badge: FC<BadgeProps> = ({ tone = 'neutral', className = '', children }) => (
  <span
    className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11.5px] font-semibold leading-4 whitespace-nowrap flex-shrink-0 ${BADGE_TONE[tone]} ${className}`}
  >
    {children}
  </span>
);

export const Chip = Badge;

/* ============================== FilterChip ============================== */

export interface FilterChipProps {
  label: string;
  active: boolean;
  onClick: () => void;
  className?: string;
}

export const FilterChip: FC<FilterChipProps> = ({
  label,
  active,
  onClick,
  className = '',
}) => (
  <button
    type="button"
    aria-pressed={active}
    onClick={onClick}
    className={`inline-flex items-center gap-1.5 min-h-[44px] lg:min-h-[36px] px-3 py-1.5 rounded-[10px] text-[13px] font-medium whitespace-nowrap transition-colors cursor-pointer ${
      active ? label === '全部'
        ? 'bg-[var(--action-primary)] text-[var(--action-primary-fg)]'
        : 'bg-[var(--accent-soft)] text-[var(--accent-text)]'
        : 'bg-[var(--bg-surface)] text-[var(--label-primary)] shadow-[var(--shadow-card)] hover:bg-[var(--bg-fill-hover)]'
    } ${className}`}
  >
    {active && label !== '全部' && <CheckIcon size={13} />}
    {label}
  </button>
);

/* ============================== AmountText (+ Amount alias) ============================== */

export type AmountSize = 'hero' | 'lg' | 'md' | 'sm';

const AMOUNT_SIZE: Record<AmountSize, string> = {
  hero: 'text-[34px] sm:text-[40px] font-bold tracking-[-0.03em] leading-none',
  lg: 'text-[20px] font-semibold tracking-[-0.02em]',
  md: 'text-[15px] font-semibold tracking-[-0.01em]',
  sm: 'text-[13px] font-semibold',
};

const AMOUNT_TONE: Record<AmountTone | 'neutral', string> = {
  expense: 'text-[var(--tone-expense)]',
  income: 'text-[var(--tone-income)]',
  transfer: 'text-[var(--tone-transfer)]',
  repay: 'text-[var(--tone-repay)]',
  neutral: 'text-[var(--label-primary)]',
};

export interface AmountTextProps {
  value: string;
  tone?: AmountTone | 'neutral';
  size?: AmountSize;
  type?: string | null;
  strikethrough?: boolean;
  masked?: boolean;
  className?: string;
}

export const AmountText: FC<AmountTextProps> = ({
  value,
  tone,
  size = 'md',
  type,
  strikethrough = false,
  masked = false,
  className = '',
}) => {
  const resolvedTone = tone ?? resolveTone(type);
  return (
    <span
      className={`tabular-nums ${AMOUNT_SIZE[size]} ${
        strikethrough
          ? 'line-through text-[var(--label-tertiary)]'
          : AMOUNT_TONE[resolvedTone]
      } ${className}`}
    >
      {masked ? '••••' : value}
    </span>
  );
};

export const Amount = AmountText;

/* ============================== ProgressRail (+ Rail alias) ============================== */

export interface ProgressRailProps {
  value: number;
  color: string;
  secondaryColor?: string;
  className?: string;
}

export const ProgressRail: FC<ProgressRailProps> = ({
  value,
  color,
  secondaryColor,
  className = '',
}) => {
  const pct = Math.min(Math.max(value, 0), 100);
  const showSecondary = Boolean(secondaryColor) && pct < 100;
  return (
    <div
      aria-hidden="true"
      className={`h-1.5 rounded-full bg-[var(--bg-fill)] overflow-hidden flex ${
        pct > 0 && showSecondary ? 'gap-[2px]' : ''
      } ${className}`}
    >
      {pct > 0 && (
        <div
          className="h-full rounded-full transition-[width] duration-300"
          style={{ width: `${pct}%`, background: color }}
        />
      )}
      {showSecondary && (
        <div
          className="h-full flex-1 rounded-full transition-all duration-300"
          style={{ background: secondaryColor }}
        />
      )}
    </div>
  );
};

export const Rail = ProgressRail;

/* ============================== Skeleton & SkeletonList ============================== */

export const Skeleton: FC<{ className?: string }> = ({ className = '' }) => (
  <div
    aria-hidden="true"
    className={`animate-pulse bg-[var(--bg-fill)] rounded-lg ${className}`}
  />
);

export const SkeletonList: FC<{ groups?: number }> = ({ groups = 2 }) => (
  <div aria-hidden="true" className="flex flex-col gap-4">
    {Array.from({ length: groups }).map((_, g) => (
      <GroupedCard key={g} className="overflow-hidden">
        <div className="flex items-center justify-between px-4 py-2.5">
          <Skeleton className="h-3.5 w-24" />
          <Skeleton className="h-3 w-28" />
        </div>
        <div>
          {Array.from({ length: 3 }).map((_, r) => (
            <div key={r} className="flex items-center gap-3 px-4 py-3">
              <div className="flex-1 flex flex-col gap-1.5">
                <Skeleton className="h-3.5 w-2/5" />
                <Skeleton className="h-3 w-3/5" />
              </div>
              <Skeleton className="h-4 w-20" />
            </div>
          ))}
        </div>
      </GroupedCard>
    ))}
  </div>
);

/* ============================== EmptyState & ErrorState ============================== */

export interface EmptyStateProps {
  icon?: ReactNode;
  title: string;
  subtitle?: string;
  action?: { label: string; onClick: () => void };
}

export const EmptyState: FC<EmptyStateProps> = ({ icon, title, subtitle, action }) => (
  <div className="flex flex-col items-center text-center gap-1.5 px-4 py-14">
    {icon && (
      <div className="w-12 h-12 rounded-full bg-[var(--bg-fill)] text-[var(--label-tertiary)] flex items-center justify-center mb-1.5">
        {icon}
      </div>
    )}
    <p className="m-0 text-[15px] font-semibold text-[var(--label-primary)]">{title}</p>
    {subtitle && <p className="m-0 text-[13px] text-[var(--label-secondary)]">{subtitle}</p>}
    {action && (
      <div className="mt-3">
        <Button variant="primary" size="md" onClick={action.onClick}>
          {action.label}
        </Button>
      </div>
    )}
  </div>
);

export interface ErrorStateProps {
  title?: string;
  message: string;
  onRetry?: () => void;
  retryLabel?: string;
}

export const ErrorState: FC<ErrorStateProps> = ({
  title = '加载失败',
  message,
  onRetry,
  retryLabel = '重试',
}) => (
  <div role="alert" className="flex flex-col items-center text-center gap-1.5 px-4 py-14">
    <div className="w-12 h-12 rounded-full bg-[var(--tone-expense-soft)] text-[var(--tone-expense)] flex items-center justify-center mb-1.5">
      <AlertIcon size={22} />
    </div>
    <p className="m-0 text-[15px] font-semibold text-[var(--label-primary)]">{title}</p>
    <p className="m-0 text-[13px] text-[var(--label-secondary)] max-w-xs">{message}</p>
    {onRetry && (
      <div className="mt-3">
        <Button variant="tinted" size="md" onClick={onRetry}>
          {retryLabel}
        </Button>
      </div>
    )}
  </div>
);

/* ============================== SheetDialog ============================== */

export interface SheetDialogProps {
  open: boolean;
  onClose: () => void;
  title?: string;
  variant?: 'dialog' | 'drawer';
  locked?: boolean;
  headerRight?: ReactNode;
  footer?: ReactNode;
  className?: string;
  ariaLabel?: string;
  children: ReactNode;
}

export const SheetDialog: FC<SheetDialogProps> = ({
  open,
  onClose,
  title,
  variant = 'dialog',
  locked = false,
  headerRight,
  footer,
  className = '',
  ariaLabel,
  children,
}) => {
  const id = useId();
  const titleId = `${id}-title`;
  const panelRef = useRef<HTMLDivElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<{ start: number; offset: number; pointer: number; handle: HTMLElement } | null>(null);
  const focusTimerRef = useRef<number | null>(null);
  const [dragOffsetY, setDragOffsetY] = useState(0);

  useOverlayRegistration({
    id: `sheet-${id}`,
    active: open,
    locked,
    onDismiss: onClose,
  });

  const cancelFocusScroll = useCallback(() => {
    if (focusTimerRef.current !== null) window.clearTimeout(focusTimerRef.current);
    focusTimerRef.current = null;
  }, []);

  const resetDrag = useCallback(() => {
    const drag = dragRef.current;
    if (!drag) return;
    dragRef.current = null;
    if (drag.handle.hasPointerCapture?.(drag.pointer)) drag.handle.releasePointerCapture(drag.pointer);
    setDragOffsetY(0);
  }, []);

  const interrupt = useCallback(() => {
    cancelFocusScroll();
    resetDrag();
  }, [cancelFocusScroll, resetDrag]);

  useEffect(() => {
    if (!open) return;
    const prevActive = document.activeElement as HTMLElement | null;
    const unlock = lockBodyScroll();
    const raf = requestAnimationFrame(() => {
      if (!document.hidden) focusFirstElement(panelRef.current);
    });
    const stop = lifecycle.onInteractionInterrupted(() => {
      cancelAnimationFrame(raf);
      interrupt();
    });
    const onViewportResize = () => {
      const active = document.activeElement as HTMLElement | null;
      if (!document.hidden && active && ['INPUT', 'TEXTAREA', 'SELECT'].includes(active.tagName)) {
        scrollTargetIntoSheetBody(bodyRef.current, active);
      }
    };
    window.addEventListener('resize', onViewportResize);
    window.visualViewport?.addEventListener('resize', onViewportResize);
    return () => {
      stop();
      window.removeEventListener('resize', onViewportResize);
      window.visualViewport?.removeEventListener('resize', onViewportResize);
      cancelAnimationFrame(raf);
      interrupt();
      unlock();
      if (prevActive?.isConnected && !document.hidden) prevActive.focus({ preventScroll: true });
    };
  }, [open, interrupt]);

  if (!open) return null;

  const handleDragStart = (e: React.PointerEvent<HTMLDivElement>) => {
    if (locked || e.button !== 0 || dragRef.current) return;
    dragRef.current = { start: e.clientY, offset: 0, pointer: e.pointerId, handle: e.currentTarget };
    e.currentTarget.setPointerCapture?.(e.pointerId);
  };

  const handleDragMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointer !== e.pointerId || locked) return;
    drag.offset = Math.max(0, e.clientY - drag.start);
    setDragOffsetY(drag.offset);
  };

  const handleDragEnd = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointer !== e.pointerId) return;
    const shouldClose = drag.offset > 72 && !locked;
    resetDrag();
    if (shouldClose) onClose();
  };

  const isDrawer = variant === 'drawer';

  return createPortal(
    <div
      style={{ top: 'var(--kb-top, 0px)', bottom: 'var(--kb-inset)' }}
      className={`fixed inset-x-0 z-[60] flex ${
        isDrawer
          ? 'items-end lg:items-stretch lg:justify-end'
          : 'items-end lg:items-center lg:justify-center lg:p-6'
      }`}
    >
      <div
        aria-hidden="true"
        onClick={() => !locked && onClose()}
        className="fixed inset-0 bg-[var(--scrim)] animate-fade-in"
      />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={title ? titleId : undefined}
        aria-label={!title ? ariaLabel : undefined}
        tabIndex={-1}
        onFocusCapture={(e) => {
          const target = e.target as HTMLElement | null;
          if (document.hidden || !target || !['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)) return;
          cancelFocusScroll();
          focusTimerRef.current = window.setTimeout(() => {
            focusTimerRef.current = null;
            if (!document.hidden && document.activeElement === target) {
              scrollTargetIntoSheetBody(bodyRef.current, target);
            }
          }, 140);
        }}
        style={{
          transform: dragOffsetY > 0 ? `translateY(${dragOffsetY}px)` : undefined,
        }}
        className={`sheet-surface relative z-[61] w-full flex flex-col bg-[var(--bg-elevated)] shadow-[var(--shadow-elevated)] overflow-hidden outline-none ${
          isDrawer
            ? 'max-h-[calc(100%-max(var(--safe-top),16px))] rounded-t-[var(--r-sheet)] animate-slide-up lg:max-h-none lg:h-full lg:max-w-[400px] lg:rounded-none lg:rounded-l-[var(--r-sheet)] lg:animate-slide-right'
            : 'max-h-[calc(100%-max(var(--safe-top),16px))] rounded-t-[var(--r-sheet)] animate-slide-up lg:max-h-[90dvh] lg:max-w-[480px] lg:rounded-[22px] lg:animate-scale-in'
        } ${className}`}
      >
        {/* Mobile swipe grabber */}
        <div
          aria-hidden="true"
          onPointerDown={handleDragStart}
          onPointerMove={handleDragMove}
          onPointerUp={handleDragEnd}
          onPointerCancel={interrupt}
          onLostPointerCapture={resetDrag}
          className="lg:hidden flex justify-center pt-2.5 pb-1 touch-none cursor-grab active:cursor-grabbing flex-shrink-0"
        >
          <span className="w-9 h-1 rounded-full bg-[var(--separator-strong)]" />
        </div>

        {(title || headerRight) && (
          <div className="flex items-center justify-between gap-2 px-5 py-3 flex-shrink-0">
            <h2
              id={titleId}
              className="m-0 text-[17px] font-semibold text-[var(--label-primary)] truncate"
            >
              {title}
            </h2>
            <div className="flex items-center gap-1 flex-shrink-0">
              {headerRight}
              <IconButton
                label="关闭"
                disabled={locked}
                onClick={onClose}
                className="hover:bg-transparent"
              >
                <span className="w-8 h-8 rounded-full bg-[var(--bg-fill)] hover:bg-[var(--bg-fill-hover)] inline-flex items-center justify-center transition-colors">
                  <CloseIcon size={16} />
                </span>
              </IconButton>
            </div>
          </div>
        )}

        <div
          ref={bodyRef}
          className="flex-1 min-h-0 overflow-y-auto overscroll-contain"
          style={!footer ? { paddingBottom: 'var(--sheet-safe-bottom)' } : undefined}
        >
          {children}
        </div>

        {footer && (
          <div
            className="px-5 py-3 bg-[var(--bg-elevated)] flex-shrink-0"
            style={{ paddingBottom: 'calc(12px + var(--sheet-safe-bottom))' }}
          >
            {footer}
          </div>
        )}
      </div>
    </div>,
    document.body
  );
};

/* ============================== ConfirmDialog ============================== */

export interface ConfirmDialogProps {
  open: boolean;
  title: string;
  description?: string;
  detail?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: 'danger' | 'neutral';
  loading?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

export const ConfirmDialog: FC<ConfirmDialogProps> = ({
  open,
  title,
  description,
  detail,
  confirmLabel = '确认',
  cancelLabel = '取消',
  tone = 'danger',
  loading = false,
  onConfirm,
  onCancel,
}) => {
  const id = useId();
  const titleId = `${id}-title`;
  const descId = `${id}-desc`;
  const cancelRef = useRef<HTMLButtonElement>(null);

  useOverlayRegistration({
    id: `confirm-${id}`,
    active: open,
    locked: loading,
    onDismiss: onCancel,
  });

  useEffect(() => {
    if (!open) return;
    const prevActive = document.activeElement as HTMLElement | null;
    const unlock = lockBodyScroll();
    const raf = requestAnimationFrame(() => cancelRef.current?.focus());
    return () => {
      cancelAnimationFrame(raf);
      unlock();
      if (prevActive && prevActive.isConnected) {
        prevActive.focus();
      }
    };
  }, [open]);

  if (!open) return null;

  return createPortal(
    <div className="fixed inset-0 z-[70] flex items-center justify-center p-5">
      <div
        aria-hidden="true"
        onClick={() => !loading && onCancel()}
        className="fixed inset-0 bg-[var(--scrim)] animate-fade-in"
      />
      <div
        role="alertdialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={description || detail ? descId : undefined}
        className="relative z-[71] w-full max-w-[340px] rounded-[22px] bg-[var(--bg-elevated)] shadow-[var(--shadow-elevated)] p-5 animate-scale-in"
      >
        <h3 id={titleId} className="m-0 text-[17px] font-semibold text-[var(--label-primary)]">
          {title}
        </h3>
        {(description || detail) && (
          <div id={descId} className="mt-2 flex flex-col gap-1.5">
            {description && (
              <p className="m-0 text-[14px] text-[var(--label-secondary)] leading-relaxed">
                {description}
              </p>
            )}
            {detail && (
              <p className="m-0 px-3 py-2 rounded-xl bg-[var(--bg-surface-secondary)] text-[13px] text-[var(--label-primary)] break-all">
                {detail}
              </p>
            )}
          </div>
        )}
        <div className="mt-5 flex items-center justify-end gap-2.5">
          <Button
            ref={cancelRef}
            variant="secondary"
            size="md"
            disabled={loading}
            onClick={onCancel}
            className="flex-1"
          >
            {cancelLabel}
          </Button>
          <Button
            variant={tone === 'danger' ? 'destructive' : 'primary'}
            size="md"
            loading={loading}
            onClick={onConfirm}
            className="flex-1"
          >
            {confirmLabel}
          </Button>
        </div>
      </div>
    </div>,
    document.body
  );
};

/* ============================== OverflowMenu ============================== */

export type OverflowMenuItem =
  | {
      label: string;
      onSelect: () => void;
      disabled?: boolean;
      tone?: 'danger';
    }
  | 'divider';

export interface OverflowMenuProps {
  label: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  items: OverflowMenuItem[];
  size?: number;
  className?: string;
}

export const OverflowMenu: FC<OverflowMenuProps> = ({
  label,
  open,
  onOpenChange,
  items,
  size,
  className = '',
}) => {
  const id = useId();
  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const [openUpward, setOpenUpward] = useState(false);

  useOverlayRegistration({
    id: `menu-${id}`,
    active: open,
    locked: false,
    onDismiss: () => {
      onOpenChange(false);
      triggerRef.current?.focus();
    },
  });

  useEffect(() => {
    if (!open) return;
    if (triggerRef.current) {
      const rect = triggerRef.current.getBoundingClientRect();
      const estimatedHeight = items.length * 40 + 16;
      setOpenUpward(window.innerHeight - rect.bottom < estimatedHeight && rect.top > estimatedHeight);
    }
    const raf = requestAnimationFrame(() => {
      const first = menuRef.current?.querySelector<HTMLButtonElement>(
        'button[role="menuitem"]:not([disabled])'
      );
      first?.focus();
    });

    const handlePointerDown = (e: MouseEvent | TouchEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        onOpenChange(false);
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('touchstart', handlePointerDown);
    return () => {
      cancelAnimationFrame(raf);
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('touchstart', handlePointerDown);
    };
  }, [open, items.length, onOpenChange]);

  const handleMenuKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const buttons = Array.from(
      menuRef.current?.querySelectorAll<HTMLButtonElement>('button[role="menuitem"]:not([disabled])') ?? []
    );
    if (buttons.length === 0) return;
    const currentIdx = buttons.indexOf(document.activeElement as HTMLButtonElement);
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      buttons[(currentIdx + 1) % buttons.length].focus();
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      buttons[(currentIdx - 1 + buttons.length) % buttons.length].focus();
    } else if (e.key === 'Home') {
      e.preventDefault();
      buttons[0].focus();
    } else if (e.key === 'End') {
      e.preventDefault();
      buttons[buttons.length - 1].focus();
    }
  };

  return (
    <div ref={containerRef} className={`relative inline-flex ${className}`}>
      <IconButton
        ref={triggerRef}
        label={label}
        size={size}
        pressed={open}
        onClick={(e) => {
          e.stopPropagation();
          onOpenChange(!open);
        }}
      >
        <MoreHorizontalIcon size={18} />
      </IconButton>

      {open && (
        <div
          ref={menuRef}
          role="menu"
          aria-label={label}
          onKeyDown={handleMenuKeyDown}
          onClick={(e) => e.stopPropagation()}
          className={`absolute right-0 z-[50] min-w-[160px] p-1.5 rounded-2xl bg-[var(--bg-elevated)] shadow-[var(--shadow-elevated),inset_0_1px_0_var(--surface-highlight)] animate-scale-in ${
            openUpward ? 'bottom-full mb-1.5' : 'top-full mt-1.5'
          }`}
        >
          {items.map((item, idx) =>
            item === 'divider' ? (
              <div key={`div-${idx}`} role="separator" className="my-1 h-px bg-[var(--separator)]" />
            ) : (
              <button
                key={item.label}
                type="button"
                role="menuitem"
                disabled={item.disabled}
                onClick={() => {
                  onOpenChange(false);
                  item.onSelect();
                }}
                className={`w-full rounded-xl px-3 py-2 text-left text-[14px] font-medium flex items-center justify-between transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                  item.tone === 'danger'
                    ? 'text-[var(--tone-expense)] hover:bg-[var(--tone-expense-soft)]'
                    : 'text-[var(--label-primary)] hover:bg-[var(--bg-fill)]'
                }`}
              >
                {item.label}
              </button>
            )
          )}
        </div>
      )}
    </div>
  );
};

/* ============================== PickerSheet ============================== */

export interface PickerOption<T extends string | number = string | number> {
  value: T;
  label: string;
  subtitle?: string;
  disabled?: boolean;
}

export interface PickerSheetProps<T extends string | number = string | number> {
  open: boolean;
  onClose: () => void;
  title: string;
  options: PickerOption<T>[];
  value: T | null | undefined;
  onSelect: (value: T) => void;
  emptyLabel?: string;
  footer?: ReactNode;
}

export function PickerSheet<T extends string | number = string | number>({
  open,
  onClose,
  title,
  options,
  value,
  onSelect,
  emptyLabel = '暂无可选项',
  footer,
}: PickerSheetProps<T>) {
  return (
    <SheetDialog open={open} onClose={onClose} title={title} variant="dialog" footer={footer}>
      {options.length === 0 ? (
        <div className="px-5 py-10 text-center text-[14px] text-[var(--label-secondary)]">
          {emptyLabel}
        </div>
      ) : (
        <div role="listbox" aria-label={title} className="space-y-1">
          {options.map((opt) => {
            const selected = opt.value === value;
            return (
              <button
                key={String(opt.value)}
                type="button"
                role="option"
                aria-selected={selected}
                disabled={opt.disabled}
                onClick={() => {
                  onSelect(opt.value);
                  onClose();
                }}
                className={`w-full min-h-[48px] rounded-xl px-4 py-3 flex items-center justify-between gap-3 text-left transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                  selected ? 'bg-[var(--accent-soft)]' : 'hover:bg-[var(--bg-fill)]'
                }`}
              >
                <div className="min-w-0 flex-1">
                  <div
                    className={`text-[15px] truncate ${
                      selected
                        ? 'font-semibold text-[var(--accent-text)]'
                        : 'font-medium text-[var(--label-primary)]'
                    }`}
                  >
                    {opt.label}
                  </div>
                  {opt.subtitle && (
                    <div className="text-[12.5px] text-[var(--label-secondary)] truncate mt-0.5">
                      {opt.subtitle}
                    </div>
                  )}
                </div>
                {selected && (
                  <span className="text-[var(--accent-text)] flex-shrink-0">
                    <CheckIcon size={18} />
                  </span>
                )}
              </button>
            );
          })}
        </div>
      )}
    </SheetDialog>
  );
}
