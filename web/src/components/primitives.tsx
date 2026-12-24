import {
  createContext,
  forwardRef,
  useCallback,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import type { ButtonHTMLAttributes, FC, ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Button as RadixButton, Select as RadixSelect, Tooltip as RadixTooltip } from '@radix-ui/themes';
import { formatAmount, resolveTone } from '../lib/format';
import type { AmountTone } from '../lib/format';
import { lifecycle } from '../native/lifecycle';
import { AlertIcon, CheckIcon, CloseIcon, MoreIcon } from './Icons';
import { useOverlayRegistration } from './OverlayStack';

/* ── Tooltip Provider readiness flag (avoids crashing unit tests without <Theme>) ── */

const TooltipReadyContext = createContext(false);

export const TooltipReadyProvider: FC<{ children: ReactNode }> = ({ children }) => (
  <TooltipReadyContext.Provider value={true}>{children}</TooltipReadyContext.Provider>
);

/* ── Optional Mobile Header Slot (populated by AppShell on < 840px) ── */

export interface MobileHeaderSlotAPI {
  isMobile: boolean;
  setTitle: (title: string) => void;
}

export const MobileHeaderSlotContext = createContext<MobileHeaderSlotAPI | null>(null);

/* ── Shared focus & scroll helpers ─────────────────────────── */

function focusFirstElement(container: HTMLElement | null) {
  if (!container) return;
  const focusable = container.querySelector<HTMLElement>(
    'input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), button:not([disabled]), [tabindex]:not([tabindex="-1"])'
  );
  (focusable ?? container).focus({ preventScroll: true });
}

function trapFocusKeyDown(e: React.KeyboardEvent<HTMLElement>, container: HTMLElement | null) {
  if (e.key !== 'Tab' || !container) return;
  const items = Array.from(
    container.querySelectorAll<HTMLElement>(
      'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
    )
  ).filter((el) => {
    if (el.hidden || el.getAttribute('aria-hidden') === 'true') return false;
    const cs = window.getComputedStyle(el);
    return cs.display !== 'none' && cs.visibility !== 'hidden';
  });
  if (items.length === 0) {
    e.preventDefault();
    container.focus({ preventScroll: true });
    return;
  }
  const first = items[0];
  const last = items[items.length - 1];
  const active = document.activeElement;
  if (e.shiftKey) {
    if (!active || active === first || active === container || !container.contains(active)) {
      e.preventDefault();
      last.focus({ preventScroll: true });
    }
  } else if (!active || active === last || !container.contains(active)) {
    e.preventDefault();
    first.focus({ preventScroll: true });
  }
}

let activeScrollLocks = 0;
let savedHtmlOverflow = '';
let savedBodyOverflow = '';

function lockBodyScroll(): () => void {
  if (typeof document === 'undefined') return () => {};
  if (activeScrollLocks === 0) {
    savedHtmlOverflow = document.documentElement.style.overflow;
    savedBodyOverflow = document.body.style.overflow;
    document.documentElement.style.overflow = 'hidden';
    document.body.style.overflow = 'hidden';
  }
  activeScrollLocks += 1;
  return () => {
    activeScrollLocks = Math.max(0, activeScrollLocks - 1);
    if (activeScrollLocks === 0) {
      document.documentElement.style.overflow = savedHtmlOverflow;
      document.body.style.overflow = savedBodyOverflow;
    }
  };
}

function getToneColor(tone: AmountTone): string {
  switch (tone) {
    case 'income':
      return 'var(--fin-income)';
    case 'transfer':
      return 'var(--fin-transfer)';
    case 'repay':
      return 'var(--fin-repay)';
    default:
      return 'var(--fin-expense)';
  }
}

/* ── PageHeader (pure title/context; zero buttons in top bar) ── */

export interface PageHeaderProps {
  title: string;
  subtitle?: string;
}

export const PageHeader: FC<PageHeaderProps> = ({ title, subtitle }) => {
  const mobileSlot = useContext(MobileHeaderSlotContext);
  const useMobileSlot = Boolean(mobileSlot?.isMobile);

  useLayoutEffect(() => {
    if (!mobileSlot?.isMobile) return;
    mobileSlot.setTitle(title);
  }, [mobileSlot, title]);

  if (useMobileSlot && mobileSlot) {
    return subtitle ? (
      <p className="-mt-2 text-[13px] leading-snug text-[var(--ui-text-muted)]">{subtitle}</p>
    ) : null;
  }

  return (
    <header className="min-w-0">
      <h1 className="truncate text-[20px] font-semibold leading-[1.35] tracking-[-0.02em] text-[var(--ui-text-primary)]">
        {title}
      </h1>
      {subtitle ? (
        <p className="mt-0.5 text-[13px] leading-snug text-[var(--ui-text-muted)]">{subtitle}</p>
      ) : null}
    </header>
  );
};

/* ── HeroBand ──────────────────────────────────────────────── */

export interface HeroMetric {
  label: string;
  value: ReactNode;
  sub?: ReactNode;
  tone?: 'default' | 'expense' | 'income' | 'muted';
}

export interface HeroBandProps {
  eyebrow: ReactNode;
  primary: ReactNode;
  primaryNote?: ReactNode;
  action?: ReactNode;
  metrics?: HeroMetric[];
  footer?: ReactNode;
}

export const HeroBand: FC<HeroBandProps> = ({
  eyebrow,
  primary,
  primaryNote,
  action,
  metrics,
  footer,
}) => (
  <section className="warm-card p-5 min-[840px]:p-6">
    <div className="flex items-start justify-between gap-4">
      <div className="min-w-0 flex-1">
        <div className="text-[12px] font-medium tracking-[0.01em] text-[var(--ui-text-muted)]">
          {eyebrow}
        </div>
        <div className="hero-amount mt-1.5 break-all">
          {primary}
        </div>
        {primaryNote ? (
          <div className="mt-1.5 text-[13px] text-[var(--ui-text-secondary)]">{primaryNote}</div>
        ) : null}
      </div>
      {action ? <div className="shrink-0">{action}</div> : null}
    </div>

    {metrics && metrics.length > 0 ? (
      <div
        className="mt-5 flex flex-wrap items-start justify-between gap-x-4 gap-y-3 border-t border-[var(--ui-border-subtle)]/70 pt-4 min-[600px]:grid min-[600px]:gap-5"
        style={{
          gridTemplateColumns: `repeat(${Math.min(metrics.length, 3)}, minmax(0, 1fr))`,
        }}
      >
        {metrics.map((m, idx) => (
          <div key={idx} className="min-w-0">
            <div className="text-[12px] text-[var(--ui-text-muted)]">{m.label}</div>
            <div
              className="num mt-1 whitespace-nowrap text-[14.5px] font-semibold leading-snug min-[600px]:truncate min-[600px]:text-[16px] min-[840px]:text-[18px]"
              style={{
                color:
                  m.tone === 'expense'
                    ? 'var(--fin-expense)'
                    : m.tone === 'income'
                      ? 'var(--fin-income)'
                      : m.tone === 'muted'
                        ? 'var(--ui-text-secondary)'
                        : 'var(--ui-text-primary)',
              }}
            >
              {m.value}
            </div>
            {m.sub ? (
              <div className="mt-0.5 truncate text-[12px] text-[var(--ui-text-muted)]">{m.sub}</div>
            ) : null}
          </div>
        ))}
      </div>
    ) : null}

    {footer ? <div className="mt-4">{footer}</div> : null}
  </section>
);

/* ── GroupedCard (low-border tonal container) ──────────────── */

export interface GroupedCardProps {
  title?: ReactNode;
  trailing?: ReactNode;
  children: ReactNode;
  className?: string;
  padded?: boolean;
  subtle?: boolean;
}

export const GroupedCard: FC<GroupedCardProps> = ({
  title,
  trailing,
  children,
  className = '',
  padded = false,
  subtle = false,
}) => (
  <section className={`${subtle ? 'warm-panel' : 'warm-card'} ${className}`}>
    {title || trailing ? (
      <div className="flex items-center justify-between gap-3 px-4 pt-3.5 pb-2.5">
        <div className="min-w-0 text-[13px] font-semibold text-[var(--ui-text-primary)]">{title}</div>
        {trailing ? <div className="flex shrink-0 items-center gap-2">{trailing}</div> : null}
      </div>
    ) : null}
    <div className={padded ? (title || trailing ? 'px-4 pb-4 pt-1' : 'p-4') : ''}>{children}</div>
  </section>
);

/* ── Button (built on Radix Themes + .ui-design v0.4.0 01 §8, 03 §1) ─ */

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'accent' | 'secondary' | 'ghost' | 'danger';
  size?: 'sm' | 'md' | 'lg';
  loading?: boolean;
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(({
  variant = 'secondary',
  size = 'md',
  loading = false,
  disabled,
  className = '',
  children,
  type = 'button',
  ...rest
}, ref) => {
  const isSolidAccent = variant === 'primary' || variant === 'accent';
  const isDanger = variant === 'danger';
  const radixVariant = isSolidAccent
    ? 'solid'
    : variant === 'ghost'
      ? 'ghost'
      : 'soft';

  const sizeClasses =
    size === 'sm'
      ? '!h-7 !px-3 text-[13px] touch-target'
      : size === 'lg'
        ? '!h-11 !px-5 text-[14px]'
        : '!h-8 !px-3 text-[14px] max-[599px]:!h-11';

  const variantClasses = isSolidAccent
    ? 'ui-btn-solid'
    : isDanger
      ? 'ui-btn-danger'
      : variant === 'ghost'
        ? 'ui-btn-ghost !m-0'
        : 'ui-btn-secondary';

  return (
    <RadixButton
      ref={ref}
      type={type}
      variant={radixVariant}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      className={`!inline-flex !items-center !justify-center !gap-2 !rounded-[var(--ui-radius-ctrl)] !font-medium !whitespace-nowrap !cursor-pointer !transition-colors !duration-150 !shadow-none ${sizeClasses} ${variantClasses} ${loading ? 'ui-btn-loading' : ''} ${className}`}
      {...(rest as Record<string, unknown>)}
    >
      {loading ? (
        <span
          aria-hidden="true"
          className="inline-block h-3.5 w-3.5 shrink-0 animate-spin rounded-full border-2 border-current border-t-transparent"
        />
      ) : null}
      {children}
    </RadixButton>
  );
});
Button.displayName = 'Button';

/* ── IconButton (icon-first + 44px touch target + Radix Tooltip 350ms) ── */

export interface IconButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  label: string;
  size?: number;
  active?: boolean;
  tone?: 'default' | 'danger' | 'accent';
  showTooltip?: boolean;
}

export const IconButton = forwardRef<HTMLButtonElement, IconButtonProps>(({
  label,
  size = 32,
  active = false,
  tone = 'default',
  showTooltip = false,
  className = '',
  children,
  type = 'button',
  ...rest
}, ref) => {
  const tooltipReady = useContext(TooltipReadyContext);
  const toneClass =
    tone === 'danger'
      ? 'text-[var(--ui-status-danger-fg)] hover:bg-[var(--ui-status-danger-bg)] active:shadow-[inset_0_0_0_1px_var(--ui-status-danger-fg)]'
      : tone === 'accent' || active
        ? 'text-[var(--ui-accent-text)] bg-[var(--ui-accent-soft)]'
        : 'text-[var(--ui-text-secondary)] hover:bg-[var(--ui-surface-interactive-hover)] hover:text-[var(--ui-text-primary)] active:bg-[var(--ui-surface-interactive-active)]';

  const buttonNode = (
    <button
      ref={ref}
      type={type}
      aria-label={label}
      title={showTooltip && !tooltipReady ? label : undefined}
      style={{ width: size, height: size }}
      className={`touch-target inline-flex shrink-0 items-center justify-center rounded-[var(--ui-radius-ctrl)] transition-colors duration-150 cursor-pointer disabled:bg-transparent disabled:text-[var(--ui-text-muted)] disabled:cursor-not-allowed ${toneClass} ${className}`}
      {...rest}
    >
      {children}
    </button>
  );

  if (showTooltip && tooltipReady && !rest.disabled) {
    return (
      <RadixTooltip content={label} delayDuration={350}>
        {buttonNode}
      </RadixTooltip>
    );
  }
  return buttonNode;
});
IconButton.displayName = 'IconButton';

/* ── CapsuleTabs / SegmentedControl (.ui-design v0.4.0 01 §7, 02 §5) ──────── */

export interface SegmentOption<T extends string> {
  value: T;
  label: string;
  icon?: ReactNode;
  count?: number;
  iconOnly?: boolean;
  disabled?: boolean;
}

export interface SegmentedControlProps<T extends string> {
  value: T;
  onChange: (value: T) => void;
  options: SegmentOption<T>[];
  ariaLabel: string;
  fullWidth?: boolean;
  disabled?: boolean;
  className?: string;
}

export function CapsuleTabs<T extends string>({
  value,
  onChange,
  options,
  ariaLabel,
  fullWidth = false,
  disabled = false,
  className = '',
}: SegmentedControlProps<T>) {
  const railRef = useRef<HTMLDivElement | null>(null);
  const itemRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const [indicator, setIndicator] = useState<{ left: number; width: number } | null>(null);

  const measure = useCallback(() => {
    const idx = options.findIndex((o) => o.value === value);
    const el = idx >= 0 ? itemRefs.current[idx] : null;
    if (!el) return;
    setIndicator({ left: el.offsetLeft, width: el.offsetWidth });
  }, [options, value]);

  useLayoutEffect(() => {
    measure();
  }, [measure]);

  useEffect(() => {
    const rail = railRef.current;
    if (!rail || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => measure());
    ro.observe(rail);
    return () => ro.disconnect();
  }, [measure]);

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (disabled) return;
    const enabledIndices = options
      .map((opt, idx) => (opt.disabled ? -1 : idx))
      .filter((idx) => idx >= 0);
    if (enabledIndices.length === 0) return;

    const currentIdx = options.findIndex((o) => o.value === value);
    const pos = enabledIndices.indexOf(currentIdx);
    let nextIdx: number | null = null;

    if (e.key === 'ArrowRight') {
      nextIdx = enabledIndices[(pos + 1) % enabledIndices.length];
    } else if (e.key === 'ArrowLeft') {
      nextIdx = enabledIndices[(pos - 1 + enabledIndices.length) % enabledIndices.length];
    } else if (e.key === 'Home') {
      nextIdx = enabledIndices[0];
    } else if (e.key === 'End') {
      nextIdx = enabledIndices[enabledIndices.length - 1];
    }

    if (nextIdx !== null) {
      e.preventDefault();
      const target = options[nextIdx];
      itemRefs.current[nextIdx]?.focus();
      if (target && target.value !== value) {
        void lifecycle.impactLight();
        onChange(target.value);
      }
    }
  };

  return (
    <div
      ref={railRef}
      role="tablist"
      aria-label={ariaLabel}
      onKeyDown={handleKeyDown}
      className={`capsule-rail ${fullWidth ? 'flex w-full' : 'inline-flex'} ${className}`}
    >
      {indicator && indicator.width > 0 ? (
        <span
          aria-hidden="true"
          className="capsule-indicator"
          style={{
            width: `${indicator.width}px`,
            transform: `translateX(${indicator.left}px)`,
          }}
        />
      ) : null}
      {options.map((opt, idx) => {
        const active = opt.value === value;
        const isDisabled = disabled || opt.disabled;
        return (
          <button
            key={opt.value}
            ref={(node) => {
              itemRefs.current[idx] = node;
            }}
            type="button"
            role="tab"
            aria-label={opt.iconOnly ? opt.label : undefined}
            aria-selected={active}
            tabIndex={active ? 0 : -1}
            data-active={active ? 'true' : 'false'}
            disabled={isDisabled}
            onClick={() => {
              if (!isDisabled && opt.value !== value) {
                void lifecycle.impactLight();
                onChange(opt.value);
              }
            }}
            className={`capsule-item capsule-item-touch touch-target ${opt.iconOnly ? 'capsule-item-icon' : ''} ${fullWidth ? 'flex-1' : ''}`}
          >
            {opt.icon}
            {!opt.iconOnly ? <span>{opt.label}</span> : null}
            {!opt.iconOnly && opt.count !== undefined ? (
              <span className="capsule-count">{opt.count}</span>
            ) : null}
          </button>
        );
      })}
    </div>
  );
}

export const SegmentedControl = CapsuleTabs;

/* ── PillTabs ──────────────────────────────────────────────── */

export interface PillTabsProps<T extends string> {
  value: T;
  onChange: (value: T) => void;
  options: Array<{ value: T; label: string; count?: number }>;
  ariaLabel: string;
  className?: string;
}

export function PillTabs<T extends string>({
  value,
  onChange,
  options,
  ariaLabel,
  className = '',
}: PillTabsProps<T>) {
  return (
    <div role="tablist" aria-label={ariaLabel} className={`flex flex-wrap items-center gap-1.5 ${className}`}>
      {options.map((opt) => {
        const active = opt.value === value;
        return (
          <button
            key={opt.value}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => {
              if (opt.value !== value) {
                void lifecycle.impactLight();
                onChange(opt.value);
              }
            }}
            className={`inline-flex h-8 items-center gap-1.5 rounded-[var(--ui-radius-pill)] px-3 text-[13px] font-medium whitespace-nowrap transition-colors cursor-pointer ${
              active
                ? 'bg-[var(--ui-accent-soft)] text-[var(--ui-accent-text)] font-semibold'
                : 'bg-[var(--ui-surface-subtle)] text-[var(--ui-text-secondary)] hover:bg-[var(--ui-surface-interactive-hover)] hover:text-[var(--ui-text-primary)]'
            }`}
          >
            <span>{opt.label}</span>
            {opt.count !== undefined ? (
              <span className="num text-[11px] opacity-75">{opt.count}</span>
            ) : null}
          </button>
        );
      })}
    </div>
  );
}

/* ── Badge & FilterChip ────────────────────────────────────── */

export interface BadgeProps {
  children: ReactNode;
  tone?: 'neutral' | 'accent' | 'success' | 'warning' | 'danger' | 'info';
  className?: string;
}

export const Badge: FC<BadgeProps> = ({ children, tone = 'neutral', className = '' }) => {
  const styles: Record<NonNullable<BadgeProps['tone']>, string> = {
    neutral: 'bg-[var(--ui-surface-subtle)] text-[var(--ui-text-secondary)]',
    accent: 'bg-[var(--ui-accent-soft)] text-[var(--ui-accent-text)]',
    success: 'bg-[var(--ui-status-success-bg)] text-[var(--ui-status-success-fg)]',
    warning: 'bg-[var(--ui-status-warning-bg)] text-[var(--ui-status-warning-fg)]',
    danger: 'bg-[var(--ui-status-danger-bg)] text-[var(--ui-status-danger-fg)]',
    info: 'bg-[var(--ui-status-info-bg)] text-[var(--ui-status-info-fg)]',
  };
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-[var(--ui-radius-pill)] px-2 py-0.5 text-[11px] font-medium leading-tight whitespace-nowrap ${styles[tone]} ${className}`}
    >
      {children}
    </span>
  );
};

export interface FilterChipProps {
  label: string;
  active?: boolean;
  onClick?: () => void;
  onRemove?: () => void;
  className?: string;
}

export const FilterChip: FC<FilterChipProps> = ({
  label,
  active = false,
  onClick,
  onRemove,
  className = '',
}) => (
  <span
    className={`inline-flex h-8 items-center gap-1 rounded-[var(--ui-radius-pill)] px-3 text-[12px] font-medium whitespace-nowrap transition-colors ${
      active
        ? 'bg-[var(--ui-accent-soft)] text-[var(--ui-accent-text)] shadow-[inset_0_0_0_1px_var(--ui-accent-solid)]'
        : 'bg-[var(--ui-surface-subtle)] text-[var(--ui-text-secondary)] hover:bg-[var(--ui-surface-interactive-hover)] hover:text-[var(--ui-text-primary)]'
    } ${className}`}
  >
    {onClick ? (
      <button type="button" onClick={onClick} className="cursor-pointer whitespace-nowrap">
        {label}
      </button>
    ) : (
      <span>{label}</span>
    )}
    {onRemove ? (
      <button
        type="button"
        onClick={onRemove}
        aria-label={`移除筛选 ${label}`}
        className="ml-0.5 inline-flex h-4 w-4 items-center justify-center rounded-full hover:bg-[var(--ui-surface-interactive-active)] cursor-pointer"
      >
        <CloseIcon size={11} />
      </button>
    ) : null}
  </span>
);

/* ── AmountText ────────────────────────────────────────────── */

export interface AmountTextProps {
  amount: number;
  type?: string | null;
  amountCents?: number | null;
  strikethrough?: boolean;
  className?: string;
}

export const AmountText: FC<AmountTextProps> = ({
  amount,
  type,
  amountCents,
  strikethrough = false,
  className = '',
}) => {
  const formatted = formatAmount(amount, type, amountCents);
  const tone = resolveTone(type);
  return (
    <span
      className={`num font-semibold whitespace-nowrap ${strikethrough ? 'line-through opacity-55' : ''} ${className}`}
      style={{ color: strikethrough ? 'var(--ui-text-muted)' : getToneColor(tone) }}
    >
      {formatted.formattedText}
    </span>
  );
};

/* ── ProgressRail (read-only indicator, no drag handle) ────── */

export interface ProgressRailProps {
  ratio: number; // 0..100
  color?: string;
  secondaryColor?: string;
  height?: number;
  ariaLabel?: string;
}

export const ProgressRail: FC<ProgressRailProps> = ({
  ratio,
  color = 'var(--ui-accent-solid)',
  secondaryColor,
  height = 6,
  ariaLabel,
}) => {
  const clamped = Math.max(0, Math.min(100, Number.isFinite(ratio) ? ratio : 0));
  return (
    <div
      role={ariaLabel ? 'progressbar' : undefined}
      aria-label={ariaLabel}
      aria-valuenow={ariaLabel ? Math.round(clamped) : undefined}
      aria-valuemin={ariaLabel ? 0 : undefined}
      aria-valuemax={ariaLabel ? 100 : undefined}
      style={{
        height,
        backgroundColor: secondaryColor ?? 'var(--ui-control-track)',
      }}
      className="w-full overflow-hidden rounded-[var(--ui-radius-pill)]"
    >
      <div
        style={{
          width: `${clamped}%`,
          backgroundColor: color,
        }}
        className="h-full rounded-[var(--ui-radius-pill)] transition-[width] duration-200 ease-out"
      />
    </div>
  );
};

/* ── Skeleton / EmptyState / ErrorState ────────────────────── */

export const Skeleton: FC<{ className?: string }> = ({ className = 'h-4 w-full' }) => (
  <div aria-hidden="true" className={`warm-skeleton ${className}`} />
);

export interface EmptyStateProps {
  title: string;
  description?: string;
  action?: ReactNode;
  icon?: ReactNode;
}

export const EmptyState: FC<EmptyStateProps> = ({ title, description, action, icon }) => (
  <div className="warm-card flex flex-col items-center justify-center px-6 py-12 text-center">
    {icon ? (
      <div className="mb-3 flex h-11 w-11 items-center justify-center rounded-full bg-[var(--ui-surface-subtle)] text-[var(--ui-text-muted)]">
        {icon}
      </div>
    ) : null}
    <p className="text-[15px] font-medium text-[var(--ui-text-primary)]">{title}</p>
    {description ? (
      <p className="mt-1 max-w-[320px] text-[13px] text-[var(--ui-text-muted)]">{description}</p>
    ) : null}
    {action ? <div className="mt-4 flex flex-wrap items-center justify-center gap-2">{action}</div> : null}
  </div>
);

export interface ErrorStateProps {
  message: string;
  onRetry?: () => void;
}

export const ErrorState: FC<ErrorStateProps> = ({ message, onRetry }) => (
  <div
    role="alert"
    className="flex flex-col items-center justify-center rounded-[var(--ui-radius-card)] border border-[var(--ui-status-danger-border)] bg-[var(--ui-status-danger-bg)] px-6 py-10 text-center"
  >
    <AlertIcon size={22} className="mb-2 text-[var(--ui-status-danger-fg)]" />
    <p className="text-[14px] font-medium text-[var(--ui-status-danger-fg)]">{message}</p>
    {onRetry ? (
      <div className="mt-4">
        <Button variant="secondary" size="sm" onClick={onRetry}>
          重试
        </Button>
      </div>
    ) : null}
  </div>
);

/* ── SheetDialog (12px top radius, 16px mobile padding, LIFO stack) ── */

export interface SheetDialogProps {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  children: ReactNode;
  footer?: ReactNode;
  maxWidthClass?: string;
  variant?: 'modal' | 'drawer';
  busy?: boolean;
  initialFocus?: boolean;
}

export const SheetDialog: FC<SheetDialogProps> = ({
  open,
  onClose,
  title,
  subtitle,
  children,
  footer,
  maxWidthClass = 'min-[840px]:max-w-[520px]',
  variant = 'modal',
  busy = false,
  initialFocus = true,
}) => {
  const titleId = useId();
  const panelRef = useRef<HTMLDivElement | null>(null);
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);

  const safeClose = useCallback(() => {
    if (!busy) onClose();
  }, [busy, onClose]);

  useOverlayRegistration({
    id: `sheet-${titleId}`,
    active: open,
    locked: busy,
    onDismiss: safeClose,
  });

  useEffect(() => {
    if (!open) return;
    previousFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const unlock = lockBodyScroll();
    const timer = initialFocus
      ? setTimeout(() => {
          const panel = panelRef.current;
          if (!panel) return;
          if (document.activeElement && panel.contains(document.activeElement)) return;
          focusFirstElement(panel);
        }, 40)
      : null;

    return () => {
      if (timer) clearTimeout(timer);
      unlock();
      if (previousFocusRef.current?.isConnected) {
        previousFocusRef.current.focus({ preventScroll: true });
      }
    };
  }, [open, initialFocus]);

  // Keep focused input inside sheet scroll container on mobile keyboard resize
  useEffect(() => {
    if (!open) return;
    const container = bodyRef.current;
    if (!container) return;
    const handleFocusIn = (e: FocusEvent) => {
      const target = e.target;
      if (!(target instanceof HTMLElement)) return;
      if (!target.matches('input, textarea, select')) return;
      setTimeout(() => {
        if (!container.contains(target)) return;
        const cRect = container.getBoundingClientRect();
        const tRect = target.getBoundingClientRect();
        if (tRect.bottom > cRect.bottom - 12) {
          container.scrollTop += tRect.bottom - cRect.bottom + 20;
        } else if (tRect.top < cRect.top + 12) {
          container.scrollTop -= cRect.top - tRect.top + 20;
        }
      }, 120);
    };
    container.addEventListener('focusin', handleFocusIn);
    return () => container.removeEventListener('focusin', handleFocusIn);
  }, [open]);

  if (!open) return null;

  const isDrawer = variant === 'drawer';

  const content = (
    <div
      style={{
        top: 'var(--kb-top, 0px)',
        bottom: 'var(--kb-inset, 0px)',
      }}
      className={`fixed inset-x-0 z-[300] flex ${
        isDrawer
          ? 'items-end justify-center min-[840px]:items-stretch min-[840px]:justify-end'
          : 'items-end justify-center min-[840px]:items-center min-[840px]:p-6'
      }`}
    >
      <div
        aria-hidden="true"
        onClick={safeClose}
        style={{ backgroundColor: 'var(--scrim)' }}
        className="warm-scrim-enter fixed inset-0"
      />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        onKeyDown={(e) => trapFocusKeyDown(e, panelRef.current)}
        className={`sheet-surface relative z-10 flex w-full flex-col overflow-hidden outline-none ${
          isDrawer
            ? 'warm-sheet-enter warm-drawer-enter max-h-[90%] rounded-t-[var(--ui-radius-card)] min-[840px]:h-full min-[840px]:max-h-full min-[840px]:w-[400px] min-[840px]:rounded-none min-[840px]:rounded-l-[var(--ui-radius-card)]'
            : `warm-sheet-enter warm-dialog-enter max-h-[92%] rounded-t-[var(--ui-radius-card)] min-[840px]:max-h-[86%] min-[840px]:rounded-[var(--ui-radius-card)] ${maxWidthClass}`
        }`}
      >
        <div className="flex items-center justify-between gap-3 border-b border-[var(--ui-border-subtle)]/80 px-4 py-3.5 min-[840px]:px-5 min-[840px]:py-4">
          <div className="min-w-0">
            <h2 id={titleId} className="truncate text-[16px] font-semibold text-[var(--ui-text-primary)]">
              {title}
            </h2>
            {subtitle ? (
              <p className="mt-0.5 truncate text-[12px] text-[var(--ui-text-muted)]">{subtitle}</p>
            ) : null}
          </div>
          <IconButton label="关闭" size={32} onClick={safeClose} disabled={busy}>
            <CloseIcon size={16} />
          </IconButton>
        </div>

        <div ref={bodyRef} className="flex-1 overflow-y-auto px-4 py-4 min-[840px]:px-5">
          {children}
        </div>

        {footer ? (
          <div
            style={{ paddingBottom: 'var(--sheet-safe-bottom, 16px)' }}
            className="flex items-center justify-end gap-2 border-t border-[var(--ui-border-subtle)]/80 bg-[var(--ui-surface-elevated)] px-4 pt-3 min-[840px]:px-5 min-[840px]:pt-3.5"
          >
            {footer}
          </div>
        ) : (
          <div style={{ height: 'var(--safe-bottom, 0px)' }} />
        )}
      </div>
    </div>
  );

  if (typeof document === 'undefined') return content;
  return createPortal(content, document.body);
};

/* ── ConfirmDialog (400px / 24px desktop, 16px mobile inset per 01 §8) ── */

export interface ConfirmDialogProps {
  open: boolean;
  title: string;
  message?: string;
  description?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  destructive?: boolean;
  busy?: boolean;
  loading?: boolean;
  onConfirm: () => void | Promise<void>;
  onCancel: () => void;
}

export const ConfirmDialog: FC<ConfirmDialogProps> = ({
  open,
  title,
  message,
  description,
  confirmLabel = '确认',
  cancelLabel = '取消',
  destructive = false,
  busy = false,
  loading = false,
  onConfirm,
  onCancel,
}) => {
  const effectiveBusy = busy || loading;
  const bodyText = message ?? description ?? '';
  const titleId = useId();
  const descId = useId();
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const cancelRef = useRef<HTMLButtonElement | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);

  const safeCancel = useCallback(() => {
    if (!effectiveBusy) onCancel();
  }, [effectiveBusy, onCancel]);

  useOverlayRegistration({
    id: `confirm-${titleId}`,
    active: open,
    locked: effectiveBusy,
    onDismiss: safeCancel,
  });

  useEffect(() => {
    if (!open) return;
    previousFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const unlock = lockBodyScroll();
    const timer = setTimeout(() => cancelRef.current?.focus({ preventScroll: true }), 20);
    return () => {
      clearTimeout(timer);
      unlock();
      if (previousFocusRef.current?.isConnected) {
        previousFocusRef.current.focus({ preventScroll: true });
      }
    };
  }, [open]);

  if (!open) return null;

  const content = (
    <div className="fixed inset-0 z-[400] flex items-center justify-center px-4">
      <div
        aria-hidden="true"
        onClick={safeCancel}
        style={{ backgroundColor: 'var(--scrim)' }}
        className="warm-scrim-enter fixed inset-0"
      />
      <div
        ref={dialogRef}
        role="alertdialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={bodyText ? descId : undefined}
        tabIndex={-1}
        onKeyDown={(e) => trapFocusKeyDown(e, dialogRef.current)}
        className="sheet-surface warm-dialog-enter relative z-10 w-full max-w-[400px] rounded-[var(--ui-radius-card)] p-4 min-[840px]:p-6"
      >
        <h2 id={titleId} className="text-[16px] font-semibold text-[var(--ui-text-primary)]">
          {title}
        </h2>
        {bodyText ? (
          <p id={descId} className="mt-2 text-[14px] leading-relaxed text-[var(--ui-text-secondary)]">
            {bodyText}
          </p>
        ) : null}
        <div className="mt-5 flex flex-wrap items-center justify-end gap-2">
          <Button ref={cancelRef} variant="secondary" onClick={safeCancel} disabled={effectiveBusy}>
            {cancelLabel}
          </Button>
          <Button
            variant={destructive ? 'danger' : 'primary'}
            loading={effectiveBusy}
            onClick={() => void onConfirm()}
          >
            {confirmLabel}
          </Button>
        </div>
      </div>
    </div>
  );

  if (typeof document === 'undefined') return content;
  return createPortal(content, document.body);
};

/* ── OverflowMenu (01 §8: p-1 container, 32px desktop / 44px touch rows, shared icon column) ── */

export interface OverflowMenuItem {
  label: string;
  icon?: ReactNode;
  danger?: boolean;
  disabled?: boolean;
  onSelect: () => void;
}

export interface OverflowMenuProps {
  label?: string;
  items: OverflowMenuItem[];
  size?: number;
}

export const OverflowMenu: FC<OverflowMenuProps> = ({
  label = '更多操作',
  items,
  size = 32,
}) => {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);

  const hasAnyIcon = items.some((item) => Boolean(item.icon));

  const menuId = useId();
  const close = useCallback(() => {
    setOpen(false);
    triggerRef.current?.focus({ preventScroll: true });
  }, []);
  useOverlayRegistration({
    id: `menu-${menuId}`,
    active: open,
    onDismiss: close,
  });

  const openMenu = () => {
    const rect = triggerRef.current?.getBoundingClientRect();
    if (rect) {
      const menuWidth = 176;
      const estimatedHeight = items.length * 36 + 8;
      const left = Math.max(8, Math.min(window.innerWidth - menuWidth - 8, rect.right - menuWidth));
      const spaceBelow = window.innerHeight - rect.bottom;
      const top =
        spaceBelow < estimatedHeight && rect.top > estimatedHeight
          ? Math.max(8, rect.top - estimatedHeight - 4)
          : rect.bottom + 4;
      setPos({ top, left });
    }
    setOpen((prev) => !prev);
  };

  useEffect(() => {
    if (!open) return;
    const raf = window.requestAnimationFrame(() => {
      const first = menuRef.current?.querySelector<HTMLButtonElement>(
        '[role="menuitem"]:not([disabled])'
      );
      first?.focus({ preventScroll: true });
    });
    const onPointerDown = (e: MouseEvent) => {
      const target = e.target as Node | null;
      if (
        target &&
        !menuRef.current?.contains(target) &&
        !triggerRef.current?.contains(target)
      ) {
        setOpen(false);
      }
    };
    const onScroll = () => setOpen(false);
    document.addEventListener('mousedown', onPointerDown);
    window.addEventListener('scroll', onScroll, true);
    return () => {
      window.cancelAnimationFrame(raf);
      document.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('scroll', onScroll, true);
    };
  }, [open]);

  const handleMenuKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const buttons = Array.from(
      menuRef.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not([disabled])') ?? []
    );
    if (buttons.length === 0) return;
    const current = buttons.indexOf(document.activeElement as HTMLButtonElement);
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      buttons[(current + 1) % buttons.length].focus();
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      buttons[(current - 1 + buttons.length) % buttons.length].focus();
    } else if (e.key === 'Home') {
      e.preventDefault();
      buttons[0].focus();
    } else if (e.key === 'End') {
      e.preventDefault();
      buttons[buttons.length - 1].focus();
    }
  };

  return (
    <>
      <IconButton
        ref={triggerRef}
        label={label}
        size={size}
        active={open}
        aria-haspopup="menu"
        aria-expanded={open}
        className={open ? '' : 'text-[var(--ui-text-muted)] hover:text-[var(--ui-text-primary)]'}
        onClick={(e) => {
          e.stopPropagation();
          openMenu();
        }}
      >
        <MoreIcon size={16} />
      </IconButton>

      {open && typeof document !== 'undefined'
        ? createPortal(
            <div
              ref={menuRef}
              role="menu"
              onKeyDown={handleMenuKeyDown}
              style={{
                top: pos?.top ?? 64,
                left: pos?.left ?? 16,
                minWidth: 168,
              }}
              className="warm-float warm-dialog-enter fixed z-[400] rounded-[var(--ui-radius-card)] p-1"
            >
              {items.map((item, idx) => (
                <button
                  key={idx}
                  type="button"
                  role="menuitem"
                  disabled={item.disabled}
                  onClick={(e) => {
                    e.stopPropagation();
                    setOpen(false);
                    item.onSelect();
                  }}
                  className={`flex min-h-[32px] w-full items-center gap-2 rounded-[var(--ui-radius-ctrl)] px-2 text-left text-[13px] font-medium transition-colors cursor-pointer max-[599px]:min-h-[44px] max-[599px]:px-4 disabled:text-[var(--ui-text-muted)] disabled:cursor-not-allowed ${
                    item.danger
                      ? 'text-[var(--ui-status-danger-fg)] hover:bg-[var(--ui-status-danger-bg)]'
                      : 'text-[var(--ui-text-primary)] hover:bg-[var(--ui-surface-interactive-hover)]'
                  }`}
                >
                  {hasAnyIcon ? (
                    <span className="inline-flex h-4 w-4 shrink-0 items-center justify-center">
                      {item.icon}
                    </span>
                  ) : null}
                  <span className="truncate">{item.label}</span>
                </button>
              ))}
            </div>,
            document.body
          )
        : null}
    </>
  );
};

/* ── PickerSheet ───────────────────────────────────────────── */

export interface PickerOption<T extends string | number> {
  value: T;
  label: string;
  description?: string;
  badge?: string;
}

export interface PickerSheetProps<T extends string | number> {
  open: boolean;
  onClose: () => void;
  title: string;
  options: PickerOption<T>[];
  value: T | null | undefined;
  onSelect: (value: T) => void;
  emptyText?: string;
}

export function PickerSheet<T extends string | number>({
  open,
  onClose,
  title,
  options,
  value,
  onSelect,
  emptyText = '暂无可选项',
}: PickerSheetProps<T>) {
  return (
    <SheetDialog open={open} onClose={onClose} title={title} maxWidthClass="min-[840px]:max-w-[420px]">
      {options.length === 0 ? (
        <p className="py-8 text-center text-[13px] text-[var(--ui-text-muted)]">{emptyText}</p>
      ) : (
        <div role="listbox" aria-label={title} className="flex flex-col gap-1">
          {options.map((opt) => {
            const selected = opt.value === value;
            return (
              <button
                key={String(opt.value)}
                type="button"
                role="option"
                aria-selected={selected}
                onClick={() => {
                  void lifecycle.impactLight();
                  onSelect(opt.value);
                  onClose();
                }}
                className={`flex min-h-[44px] w-full items-center justify-between gap-3 rounded-[var(--ui-radius-ctrl)] px-3.5 py-2.5 text-left transition-colors cursor-pointer ${
                  selected
                    ? 'bg-[var(--ui-accent-soft)] text-[var(--ui-accent-text)]'
                    : 'text-[var(--ui-text-primary)] hover:bg-[var(--ui-surface-interactive-hover)]'
                }`}
              >
                <div className="min-w-0">
                  <div className="truncate text-[14px] font-medium">{opt.label}</div>
                  {opt.description ? (
                    <div className="mt-0.5 truncate text-[12px] text-[var(--ui-text-muted)]">
                      {opt.description}
                    </div>
                  ) : null}
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  {opt.badge ? <Badge>{opt.badge}</Badge> : null}
                  {selected ? <CheckIcon size={16} /> : null}
                </div>
              </button>
            );
          })}
        </div>
      )}
    </SheetDialog>
  );
}

/* ── SelectField (Radix Select styled to warm tokens; native fallback when outside <Theme>) ── */

export interface SelectOption {
  value: string;
  label: string;
  disabled?: boolean;
}

export interface SelectFieldProps {
  id?: string;
  ariaLabel?: string;
  value: string;
  onChange: (value: string) => void;
  options: SelectOption[];
  placeholder?: string;
  disabled?: boolean;
  className?: string;
}

const EMPTY_SENTINEL = '__ui_empty__';

export const SelectField: FC<SelectFieldProps> = ({
  id,
  ariaLabel,
  value,
  onChange,
  options,
  placeholder,
  disabled = false,
  className = '',
}) => {
  const themeReady = useContext(TooltipReadyContext);
  const [open, setOpen] = useState(false);
  const selectId = useId();
  const close = useCallback(() => setOpen(false), []);

  useOverlayRegistration({
    id: `select-${selectId}`,
    active: themeReady && open,
    onDismiss: close,
  });

  if (!themeReady) {
    return (
      <select
        id={id}
        aria-label={ariaLabel}
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value)}
        className={`warm-input ${className}`}
      >
        {options.map((opt) => (
          <option key={opt.value} value={opt.value} disabled={opt.disabled}>
            {opt.label}
          </option>
        ))}
      </select>
    );
  }

  const mappedValue = value === '' ? EMPTY_SENTINEL : value;
  const hasEmptyOption = options.some((opt) => opt.value === '');

  return (
    <RadixSelect.Root
      open={open}
      onOpenChange={setOpen}
      value={hasEmptyOption || value !== '' ? mappedValue : undefined}
      onValueChange={(next) => onChange(next === EMPTY_SENTINEL ? '' : next)}
      disabled={disabled}
    >
      <RadixSelect.Trigger
        id={id}
        aria-label={ariaLabel}
        placeholder={placeholder}
        className={`warm-select-trigger ${className}`}
      />
      <RadixSelect.Content position="popper" sideOffset={4} className="warm-select-content">
        {options.map((opt) => (
          <RadixSelect.Item
            key={opt.value === '' ? EMPTY_SENTINEL : opt.value}
            value={opt.value === '' ? EMPTY_SENTINEL : opt.value}
            disabled={opt.disabled}
            className="warm-select-item"
          >
            {opt.label}
          </RadixSelect.Item>
        ))}
      </RadixSelect.Content>
    </RadixSelect.Root>
  );
};
