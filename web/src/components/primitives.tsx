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
import { Select as RadixSelect } from 'radix-ui';
import { Popover as UiPopover, Tooltip as UiTooltip } from '../ui';
import { formatAmount, resolveTone } from '../lib/format';
import type { AmountTone } from '../lib/format';
import { lifecycle } from '../native/lifecycle';
import { AlertIcon, CheckIcon, ChevronDownIcon, CloseIcon, MoreIcon } from './Icons';
import { useOverlayRegistration } from './OverlayStack';

/* ── Tooltip Provider readiness flag ───────────────────────── */

const TooltipReadyContext = createContext(false);

export const TooltipReadyProvider: FC<{ children: ReactNode }> = ({ children }) => (
  <TooltipReadyContext.Provider value={true}>{children}</TooltipReadyContext.Provider>
);

/* ── Optional Mobile Header Slot (populated by AppShell on < 840px) ── */

export interface MobileHeaderSlotAPI {
  isMobile: boolean;
  setTitle: (title: string) => void;
  actionHost: HTMLDivElement | null;
}

export const MobileHeaderSlotContext = createContext<MobileHeaderSlotAPI | null>(null);

/* ── BrandMark (pure geometric SVG — zero letter/Chinese icon) ─ */

export const BrandMark: FC<{ size?: number; className?: string }> = ({
  size = 24,
  className = '',
}) => (
  <span
    aria-hidden="true"
    style={{ width: size, height: size }}
    className={`inline-flex shrink-0 items-center justify-center rounded-[7px] bg-[var(--ui-accent-solid)] text-[var(--ui-accent-contrast)] ${className}`}
  >
    <svg
      width={Math.round(size * 0.62)}
      height={Math.round(size * 0.62)}
      viewBox="0 0 16 16"
      fill="none"
    >
      <rect x="2" y="2.5" width="2.6" height="11" rx="1.3" fill="currentColor" />
      <rect x="6.7" y="5.5" width="2.6" height="8" rx="1.3" fill="currentColor" fillOpacity="0.72" />
      <rect x="11.4" y="8.5" width="2.6" height="5" rx="1.3" fill="currentColor" fillOpacity="0.45" />
    </svg>
  </span>
);

/* ── Compact Circular Progress Ring (bounded indicators per 01 §4) ── */

export interface CircularProgressRingProps {
  ratio: number; // 0..100
  size?: number;
  strokeWidth?: number;
  color?: string;
  ariaLabel?: string;
}

export const CircularProgressRing: FC<CircularProgressRingProps> = ({
  ratio,
  size = 18,
  strokeWidth = 2,
  color = 'var(--ui-accent-solid)',
  ariaLabel,
}) => {
  const clamped = Math.max(0, Math.min(100, Number.isFinite(ratio) ? ratio : 0));
  const r = (size - strokeWidth) / 2;
  const c = 2 * Math.PI * r;
  const offset = c - (clamped / 100) * c;

  return (
    <svg
      width={size}
      height={size}
      viewBox={`0 0 ${size} ${size}`}
      role={ariaLabel ? 'progressbar' : undefined}
      aria-label={ariaLabel}
      aria-valuenow={ariaLabel ? Math.round(clamped) : undefined}
      aria-valuemin={ariaLabel ? 0 : undefined}
      aria-valuemax={ariaLabel ? 100 : undefined}
      className="shrink-0 -rotate-90"
    >
      <circle
        cx={size / 2}
        cy={size / 2}
        r={r}
        fill="none"
        stroke="var(--ui-control-track)"
        strokeWidth={strokeWidth}
      />
      <circle
        cx={size / 2}
        cy={size / 2}
        r={r}
        fill="none"
        stroke={color}
        strokeWidth={strokeWidth}
        strokeDasharray={c}
        strokeDashoffset={offset}
        strokeLinecap="round"
      />
    </svg>
  );
};

/* ── PopoverPanel (wraps .ui-design Popover for progressive disclosure) ── */

export interface PopoverPanelProps {
  trigger: ReactNode;
  children: ReactNode;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  align?: 'start' | 'center' | 'end';
  side?: 'top' | 'bottom' | 'left' | 'right';
  className?: string;
}

export const PopoverPanel: FC<PopoverPanelProps> = ({
  trigger,
  children,
  open,
  onOpenChange,
  align = 'end',
  side = 'bottom',
  className = '',
}) => (
  <UiPopover
    trigger={trigger}
    open={open}
    onOpenChange={onOpenChange}
    align={align}
    side={side}
    className={className}
  >
    {children}
  </UiPopover>
);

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

/* ── PageHeader (desktop 44px co-linear bar; mobile feeds single-title header) ── */

export interface PageHeaderProps {
  title: string;
  count?: number;
  subtitle?: string;
  center?: ReactNode;
  actions?: ReactNode;
  mobileAction?: ReactNode;
}

export const PageHeader: FC<PageHeaderProps> = ({
  title,
  count,
  subtitle,
  center,
  actions,
  mobileAction,
}) => {
  const mobileSlot = useContext(MobileHeaderSlotContext);
  const useMobileSlot = Boolean(mobileSlot?.isMobile);

  useLayoutEffect(() => {
    if (!mobileSlot?.isMobile) return;
    mobileSlot.setTitle(title);
  }, [mobileSlot, title]);

  if (useMobileSlot && mobileSlot) {
    return (
      <>
        {mobileAction && mobileSlot.actionHost
          ? createPortal(mobileAction, mobileSlot.actionHost)
          : null}
        {subtitle ? (
          <p className="-mt-1 text-[12px] leading-snug text-[var(--ui-text-muted)]">{subtitle}</p>
        ) : null}
      </>
    );
  }

  return (
    <header className="flex min-h-[44px] items-center justify-between gap-3">
      <div className="flex min-w-0 items-baseline gap-2">
        <h1 className="truncate text-[15px] font-medium leading-[20px] tracking-[-0.01em] text-[var(--ui-text-primary)]">
          {title}
        </h1>
        {count !== undefined ? (
          <span className="num text-[12px] text-[var(--ui-text-muted)]">{count}</span>
        ) : null}
        {subtitle ? (
          <span className="hidden truncate text-[12px] text-[var(--ui-text-muted)] min-[1024px]:inline">
            {subtitle}
          </span>
        ) : null}
      </div>
      {center ? <div className="flex min-w-0 items-center gap-2">{center}</div> : null}
      {actions ? <div className="flex shrink-0 items-center gap-1.5">{actions}</div> : null}
    </header>
  );
};

/* ── HeroBand (restrained mono metric band, 0.5px hairline) ── */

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
  <section className="mono-card p-4 min-[840px]:p-5">
    <div className="flex items-start justify-between gap-4">
      <div className="min-w-0 flex-1">
        <div className="text-[12px] font-medium text-[var(--ui-text-muted)]">{eyebrow}</div>
        <div className="hero-amount mt-1 break-all">{primary}</div>
        {primaryNote ? (
          <div className="mt-1.5 text-[12.5px] text-[var(--ui-text-secondary)]">{primaryNote}</div>
        ) : null}
      </div>
      {action ? <div className="shrink-0">{action}</div> : null}
    </div>

    {metrics && metrics.length > 0 ? (
      <div
        className="mt-4 flex flex-wrap items-start justify-between gap-x-4 gap-y-3 border-t border-[var(--ui-border-hairline)] pt-3.5 min-[600px]:grid min-[600px]:gap-5"
        style={{
          gridTemplateColumns: `repeat(${Math.min(metrics.length, 3)}, minmax(0, 1fr))`,
        }}
      >
        {metrics.map((m, idx) => (
          <div key={idx} className="min-w-0">
            <div className="text-[12px] text-[var(--ui-text-muted)]">{m.label}</div>
            <div
              className="num mt-0.5 whitespace-nowrap text-[14.5px] font-medium leading-snug min-[600px]:truncate min-[600px]:text-[15.5px]"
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
              <div className="mt-0.5 truncate text-[11.5px] text-[var(--ui-text-muted)]">
                {m.sub}
              </div>
            ) : null}
          </div>
        ))}
      </div>
    ) : null}

    {footer ? <div className="mt-3.5">{footer}</div> : null}
  </section>
);

/* ── GroupedCard (0.5px hairline surface) ──────────────────── */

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
  <section className={`${subtle ? 'mono-subtle-card' : 'mono-card'} ${className}`}>
    {title || trailing ? (
      <div className="flex items-center justify-between gap-3 px-4 pt-3.5 pb-2">
        <div className="min-w-0 text-[13px] font-medium text-[var(--ui-text-primary)]">{title}</div>
        {trailing ? <div className="flex shrink-0 items-center gap-2">{trailing}</div> : null}
      </div>
    ) : null}
    <div className={padded ? (title || trailing ? 'px-4 pb-4 pt-1' : 'p-4') : ''}>{children}</div>
  </section>
);

/* ── Button (built directly on .ui-btn primitives from .ui-design v2.0.0) ─ */

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'accent' | 'secondary' | 'ghost' | 'danger';
  size?: 'xs' | 'sm' | 'md' | 'lg';
  loading?: boolean;
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(
  (
    {
      variant = 'secondary',
      size = 'md',
      loading = false,
      disabled,
      className = '',
      children,
      type = 'button',
      ...rest
    },
    ref
  ) => {
    const uiVariant =
      variant === 'primary' || variant === 'accent'
        ? 'solid'
        : variant === 'danger'
          ? 'danger'
          : variant === 'ghost'
            ? 'ghost'
            : 'subtle';
    const uiSize = size === 'xs' ? 'xs' : size === 'sm' ? 'sm' : 'md';
    const extraSize =
      size === 'lg'
        ? '!h-10 !px-5'
        : size === 'sm'
          ? 'touch-target'
          : 'max-[599px]:!h-11';

    return (
      <button
        ref={ref}
        type={type}
        data-variant={uiVariant}
        data-size={uiSize}
        data-loading={loading ? 'true' : undefined}
        disabled={disabled || loading}
        aria-busy={loading || undefined}
        className={`ui-btn ${extraSize} ${className}`.trim()}
        {...rest}
      >
        {loading ? (
          <span
            aria-hidden="true"
            className="inline-block h-3.5 w-3.5 shrink-0 animate-spin rounded-full border-[1.5px] border-current border-t-transparent"
          />
        ) : null}
        {children}
      </button>
    );
  }
);
Button.displayName = 'Button';

/* ── IconButton (quiet ghost icon + strict touch target + optional Tooltip) ── */

export interface IconButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  label: string;
  size?: number;
  active?: boolean;
  tone?: 'default' | 'danger' | 'accent';
  showTooltip?: boolean;
}

export const IconButton = forwardRef<HTMLButtonElement, IconButtonProps>(
  (
    {
      label,
      size = 28,
      active = false,
      tone = 'default',
      showTooltip = false,
      className = '',
      children,
      type = 'button',
      ...rest
    },
    ref
  ) => {
    const tooltipReady = useContext(TooltipReadyContext);
    const toneClass =
      tone === 'danger'
        ? 'text-[var(--ui-status-danger-fg)] hover:bg-[var(--ui-status-danger-bg)]'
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
      return <UiTooltip content={label}>{buttonNode}</UiTooltip>;
    }
    return buttonNode;
  }
);
IconButton.displayName = 'IconButton';

/* ── CapsuleTabs / SegmentedControl (DOM-measured, concentric 8px/6px) ── */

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
  pageLevel?: boolean;
  scrollable?: boolean;
  disabled?: boolean;
  className?: string;
}

export function CapsuleTabs<T extends string>({
  value,
  onChange,
  options,
  ariaLabel,
  fullWidth = false,
  pageLevel = false,
  scrollable = false,
  disabled = false,
  className = '',
}: SegmentedControlProps<T>) {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const railRef = useRef<HTMLDivElement | null>(null);
  const itemRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const optionsRef = useRef(options);
  optionsRef.current = options;
  const optionsKey = options
    .map((o) => `${o.value}:${o.label}:${o.count ?? ''}:${o.disabled ? '1' : '0'}`)
    .join('|');
  const [indicator, setIndicator] = useState<{ left: number; width: number } | null>(null);
  const [fade, setFade] = useState<{ left: boolean; right: boolean }>({
    left: false,
    right: false,
  });

  const updateFades = useCallback(() => {
    if (!scrollable) return;
    const scroller = scrollRef.current;
    if (!scroller) return;
    const left = scroller.scrollLeft > 2;
    const right = scroller.scrollLeft + scroller.clientWidth < scroller.scrollWidth - 2;
    setFade((prev) => (prev.left === left && prev.right === right ? prev : { left, right }));
  }, [scrollable]);

  const measure = useCallback(() => {
    const idx = optionsRef.current.findIndex((o) => o.value === value);
    const el = idx >= 0 ? itemRefs.current[idx] : null;
    if (el) {
      const nextLeft = el.offsetLeft;
      const nextWidth = el.offsetWidth;
      setIndicator((prev) =>
        prev && prev.left === nextLeft && prev.width === nextWidth
          ? prev
          : { left: nextLeft, width: nextWidth }
      );
    }
    updateFades();
  }, [value, updateFades]);

  useLayoutEffect(() => {
    measure();
  }, [measure, optionsKey]);

  useEffect(() => {
    const rail = railRef.current;
    const scroller = scrollRef.current;
    if (!rail || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => measure());
    ro.observe(rail);
    if (scrollable && scroller) {
      ro.observe(scroller);
    }
    return () => ro.disconnect();
  }, [measure, optionsKey, scrollable]);

  useEffect(() => {
    if (!scrollable) return;
    const scroller = scrollRef.current;
    if (!scroller) return;
    const onScroll = () => updateFades();
    scroller.addEventListener('scroll', onScroll, { passive: true });
    updateFades();
    return () => scroller.removeEventListener('scroll', onScroll);
  }, [scrollable, optionsKey, updateFades]);

  useEffect(() => {
    if (!scrollable) return;
    const idx = optionsRef.current.findIndex((o) => o.value === value);
    const el = idx >= 0 ? itemRefs.current[idx] : null;
    if (!el || typeof el.scrollIntoView !== 'function') return;
    const prefersReduced =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    el.scrollIntoView({
      behavior: prefersReduced ? 'auto' : 'smooth',
      inline: 'nearest',
      block: 'nearest',
    });
  }, [value, scrollable]);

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

  const trackContent = (
    <>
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
            className={`capsule-item touch-target ${opt.iconOnly ? 'capsule-item-icon' : ''} ${
              scrollable ? 'shrink-0' : ''
            } ${fullWidth ? 'flex-1' : ''}`}
          >
            {opt.icon}
            {!opt.iconOnly ? <span>{opt.label}</span> : null}
            {!opt.iconOnly && opt.count !== undefined ? (
              <span className="capsule-count">{opt.count}</span>
            ) : null}
          </button>
        );
      })}
    </>
  );

  if (scrollable) {
    return (
      <div
        className={`capsule-rail capsule-rail-scroll ${pageLevel ? 'capsule-rail-page' : ''} w-full ${className}`}
      >
        <div
          ref={scrollRef}
          data-fade-left={fade.left ? 'true' : 'false'}
          data-fade-right={fade.right ? 'true' : 'false'}
          className="capsule-scroll no-scrollbar"
        >
          <div
            ref={railRef}
            role="tablist"
            aria-label={ariaLabel}
            onKeyDown={handleKeyDown}
            className="capsule-track"
          >
            {trackContent}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div
      ref={railRef}
      role="tablist"
      aria-label={ariaLabel}
      onKeyDown={handleKeyDown}
      className={`capsule-rail ${pageLevel ? 'capsule-rail-page' : ''} ${
        fullWidth ? 'flex w-full' : 'inline-flex'
      } ${className}`}
    >
      {trackContent}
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
    <div
      role="tablist"
      aria-label={ariaLabel}
      className={`flex flex-wrap items-center gap-1.5 ${className}`}
    >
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
            className={`inline-flex h-7 items-center gap-1.5 rounded-[var(--ui-radius-pill)] px-3 text-[12.5px] font-medium whitespace-nowrap transition-colors cursor-pointer ${
              active
                ? 'bg-[var(--ui-accent-soft)] text-[var(--ui-accent-text)]'
                : 'bg-[var(--ui-surface-subtle)] text-[var(--ui-text-secondary)] hover:bg-[var(--ui-surface-interactive-hover)] hover:text-[var(--ui-text-primary)]'
            }`}
          >
            <span>{opt.label}</span>
            {opt.count !== undefined ? (
              <span className="num text-[11px] opacity-70">{opt.count}</span>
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
    neutral: 'bg-[var(--ui-surface-panel)] text-[var(--ui-text-secondary)]',
    accent: 'bg-[var(--ui-accent-soft)] text-[var(--ui-accent-text)]',
    success: 'bg-[var(--ui-status-success-bg)] text-[var(--ui-status-success-fg)]',
    warning: 'bg-[var(--ui-status-warning-bg)] text-[var(--ui-status-warning-fg)]',
    danger: 'bg-[var(--ui-status-danger-bg)] text-[var(--ui-status-danger-fg)]',
    info: 'bg-[var(--ui-status-info-bg)] text-[var(--ui-status-info-fg)]',
  };
  return (
    <span
      className={`inline-flex h-5 items-center gap-1 rounded-[var(--ui-radius-pill)] px-2 text-[11px] font-medium leading-none whitespace-nowrap ${styles[tone]} ${className}`}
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
    className={`inline-flex h-7 items-center gap-1 rounded-[var(--ui-radius-pill)] px-2.5 text-[12px] font-medium whitespace-nowrap transition-colors ${
      active
        ? 'bg-[var(--ui-accent-soft)] text-[var(--ui-accent-text)]'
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
      className={`num font-medium whitespace-nowrap ${strikethrough ? 'line-through opacity-50' : ''} ${className}`}
      style={{ color: strikethrough ? 'var(--ui-text-muted)' : getToneColor(tone) }}
    >
      {formatted.formattedText}
    </span>
  );
};

/* ── ProgressRail (slim read-only indicator) ───────────────── */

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
  height = 4,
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
  <div aria-hidden="true" className={`mono-skeleton ${className}`} />
);

export interface EmptyStateProps {
  title: string;
  description?: string;
  action?: ReactNode;
  icon?: ReactNode;
}

export const EmptyState: FC<EmptyStateProps> = ({ title, description, action, icon }) => (
  <div className="flex flex-col items-center justify-center rounded-[var(--ui-radius-card)] bg-[var(--ui-surface-subtle)] px-6 py-12 text-center">
    {icon ? (
      <div className="mb-3 flex h-10 w-10 items-center justify-center rounded-full bg-[var(--ui-surface-panel)] text-[var(--ui-text-muted)]">
        {icon}
      </div>
    ) : null}
    <p className="text-[14px] font-medium text-[var(--ui-text-primary)]">{title}</p>
    {description ? (
      <p className="mt-1 max-w-[300px] text-[12.5px] text-[var(--ui-text-muted)]">{description}</p>
    ) : null}
    {action ? (
      <div className="mt-4 flex flex-wrap items-center justify-center gap-2">{action}</div>
    ) : null}
  </div>
);

export interface ErrorStateProps {
  message: string;
  onRetry?: () => void;
}

export const ErrorState: FC<ErrorStateProps> = ({ message, onRetry }) => (
  <div
    role="alert"
    className="flex flex-col items-center justify-center rounded-[var(--ui-radius-card)] bg-[var(--ui-status-danger-bg)] px-6 py-9 text-center"
  >
    <AlertIcon size={20} className="mb-2 text-[var(--ui-status-danger-fg)]" />
    <p className="text-[13.5px] font-medium text-[var(--ui-status-danger-fg)]">{message}</p>
    {onRetry ? (
      <div className="mt-3.5">
        <Button variant="secondary" size="sm" onClick={onRetry}>
          重试
        </Button>
      </div>
    ) : null}
  </div>
);

/* ── SheetDialog (FittedSheet on mobile + concentric modal/drawer on desktop) ── */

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
  maxWidthClass = 'min-[840px]:max-w-[480px]',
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
    previousFocusRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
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
        className="mono-scrim-enter fixed inset-0"
      />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        onKeyDown={(e) => trapFocusKeyDown(e, panelRef.current)}
        className={`mono-popover relative z-10 flex w-full flex-col overflow-hidden outline-none ${
          isDrawer
            ? 'mono-sheet-enter mono-drawer-enter max-h-[90%] rounded-t-[20px] min-[840px]:h-full min-[840px]:max-h-full min-[840px]:w-[388px] min-[840px]:rounded-none min-[840px]:rounded-l-[16px]'
            : `mono-sheet-enter mono-dialog-enter max-h-[92%] rounded-t-[20px] min-[840px]:max-h-[86%] min-[840px]:rounded-[16px] ${maxWidthClass}`
        }`}
      >
        {/* Mobile grab indicator */}
        <div
          aria-hidden="true"
          className="flex justify-center pt-2 pb-0.5 min-[840px]:hidden"
        >
          <span className="h-1 w-9 rounded-full bg-[var(--ui-border-default)]" />
        </div>

        <div className="flex items-center justify-between gap-3 px-4 pt-2.5 pb-2.5 min-[840px]:px-5 min-[840px]:pt-4 min-[840px]:pb-3">
          <div className="min-w-0">
            <h2
              id={titleId}
              className="truncate text-[15px] font-medium text-[var(--ui-text-primary)]"
            >
              {title}
            </h2>
            {subtitle ? (
              <p className="mt-0.5 truncate text-[12px] text-[var(--ui-text-muted)]">{subtitle}</p>
            ) : null}
          </div>
          <IconButton label="关闭" size={28} onClick={safeClose} disabled={busy}>
            <CloseIcon size={15} />
          </IconButton>
        </div>

        <div ref={bodyRef} className="no-scrollbar flex-1 overflow-y-auto px-4 py-3 min-[840px]:px-5">
          {children}
        </div>

        {footer ? (
          <div
            style={{ paddingBottom: 'var(--sheet-safe-bottom, 14px)' }}
            className="flex items-center justify-end gap-2 border-t border-[var(--ui-border-hairline)] bg-[var(--ui-surface-elevated)] px-4 pt-3 min-[840px]:px-5 min-[840px]:py-3.5"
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

/* ── ConfirmDialog (concentric 16px modal, default focus on Cancel) ── */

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
    previousFocusRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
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
        className="mono-scrim-enter fixed inset-0"
      />
      <div
        ref={dialogRef}
        role="alertdialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={bodyText ? descId : undefined}
        tabIndex={-1}
        onKeyDown={(e) => trapFocusKeyDown(e, dialogRef.current)}
        className="mono-popover mono-dialog-enter relative z-10 w-full max-w-[388px] rounded-[16px] p-5"
      >
        <h2 id={titleId} className="text-[15px] font-medium text-[var(--ui-text-primary)]">
          {title}
        </h2>
        {bodyText ? (
          <p id={descId} className="mt-2 text-[13.5px] leading-relaxed text-[var(--ui-text-secondary)]">
            {bodyText}
          </p>
        ) : null}
        <div className="mt-5 flex flex-wrap items-center justify-end gap-2">
          <Button ref={cancelRef} variant="ghost" size="sm" onClick={safeCancel} disabled={effectiveBusy}>
            {cancelLabel}
          </Button>
          <Button
            variant={destructive ? 'danger' : 'primary'}
            size="sm"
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

/* ── OverflowMenu (12px/8px concentric menu, 0.5px hairline, zero Tooltip wrap) ── */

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
  size = 28,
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
      const menuWidth = 172;
      const estimatedHeight = items.length * 34 + 8;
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
        title={label}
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
        <MoreIcon size={15} />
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
                minWidth: 164,
              }}
              className="mono-popover mono-dialog-enter fixed z-[400] rounded-[12px] p-1"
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
                  className={`flex min-h-[30px] w-full items-center gap-2 rounded-[8px] px-2.5 text-left text-[13px] transition-colors cursor-pointer max-[599px]:min-h-[44px] max-[599px]:px-3.5 disabled:text-[var(--ui-text-muted)] disabled:cursor-not-allowed ${
                    item.danger
                      ? 'text-[var(--ui-status-danger-fg)] hover:bg-[var(--ui-status-danger-bg)]'
                      : 'text-[var(--ui-text-primary)] hover:bg-[var(--ui-surface-interactive-hover)]'
                  }`}
                >
                  {hasAnyIcon ? (
                    <span className="inline-flex h-4 w-4 shrink-0 items-center justify-center opacity-80">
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
    <SheetDialog open={open} onClose={onClose} title={title} maxWidthClass="min-[840px]:max-w-[400px]">
      {options.length === 0 ? (
        <p className="py-8 text-center text-[13px] text-[var(--ui-text-muted)]">{emptyText}</p>
      ) : (
        <div role="listbox" aria-label={title} className="flex flex-col gap-0.5">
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
                className={`flex min-h-[42px] w-full items-center justify-between gap-3 rounded-[var(--ui-radius-ctrl)] px-3 py-2 text-left transition-colors cursor-pointer ${
                  selected
                    ? 'bg-[var(--ui-accent-soft)] text-[var(--ui-accent-text)]'
                    : 'text-[var(--ui-text-primary)] hover:bg-[var(--ui-surface-interactive-hover)]'
                }`}
              >
                <div className="min-w-0">
                  <div className="truncate text-[13.5px] font-medium">{opt.label}</div>
                  {opt.description ? (
                    <div className="mt-0.5 truncate text-[12px] text-[var(--ui-text-muted)]">
                      {opt.description}
                    </div>
                  ) : null}
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  {opt.badge ? <Badge>{opt.badge}</Badge> : null}
                  {selected ? <CheckIcon size={15} /> : null}
                </div>
              </button>
            );
          })}
        </div>
      )}
    </SheetDialog>
  );
}

/* ── SelectField (Headless Radix Select; native fallback outside provider) ── */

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
        className={`mono-input ${className}`}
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
        className={`mono-select-trigger ${className}`}
      >
        <RadixSelect.Value placeholder={placeholder} />
        <RadixSelect.Icon className="shrink-0 text-[var(--ui-text-muted)]">
          <ChevronDownIcon size={14} />
        </RadixSelect.Icon>
      </RadixSelect.Trigger>
      <RadixSelect.Portal>
        <RadixSelect.Content
          position="popper"
          sideOffset={4}
          className="mono-select-content"
        >
          <RadixSelect.Viewport>
            {options.map((opt) => (
              <RadixSelect.Item
                key={opt.value === '' ? EMPTY_SENTINEL : opt.value}
                value={opt.value === '' ? EMPTY_SENTINEL : opt.value}
                disabled={opt.disabled}
                className="mono-select-item"
              >
                <RadixSelect.ItemText>{opt.label}</RadixSelect.ItemText>
                <RadixSelect.ItemIndicator className="shrink-0 text-[var(--ui-accent-text)]">
                  <CheckIcon size={13} />
                </RadixSelect.ItemIndicator>
              </RadixSelect.Item>
            ))}
          </RadixSelect.Viewport>
        </RadixSelect.Content>
      </RadixSelect.Portal>
    </RadixSelect.Root>
  );
};
