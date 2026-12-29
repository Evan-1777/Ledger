import { useId } from 'react';
import type { FC, ReactNode } from 'react';
import {
  AlertCircle,
  ArrowDownLeft,
  ArrowDownUp,
  ArrowLeftRight,
  Banknote,
  BookOpen,
  Briefcase,
  Car,
  ChevronRight,
  Coffee,
  CreditCard,
  Film,
  Gamepad2,
  Gift,
  HeartPulse,
  Home,
  Plane,
  Receipt,
  ShoppingBag,
  Smartphone,
  Tag,
  Utensils,
  Zap,
} from 'lucide-react';
import { AlertDialog as RadixAlertDialog } from 'radix-ui';
import { Button, Menu, Sheet } from '../ui';
import type { MenuGroup } from '../ui';
import { useOverlayRegistration } from './OverlayStack';
import { lifecycle } from '../native/lifecycle';

/* ── BrandMark (pure geometric emblem, zero hardcoded hex) ───── */
export const BrandMark: FC<{ size?: number; className?: string }> = ({
  size = 28,
  className = '',
}) => (
  <span
    className={`inline-flex items-center justify-center rounded-[9px] bg-[var(--ui-accent-solid)] text-[var(--ui-accent-contrast)] shrink-0 ${className}`.trim()}
    style={{ width: size, height: size }}
    aria-hidden="true"
  >
    <svg
      width={Math.round(size * 0.6)}
      height={Math.round(size * 0.6)}
      viewBox="0 0 20 20"
      fill="none"
    >
      <rect x="2.5" y="3" width="3.2" height="14" rx="1.6" fill="currentColor" />
      <rect x="8.4" y="6.5" width="3.2" height="10.5" rx="1.6" fill="currentColor" fillOpacity="0.72" />
      <rect x="14.3" y="10.5" width="3.2" height="6.5" rx="1.6" fill="currentColor" fillOpacity="0.45" />
    </svg>
  </span>
);

/* ── Editorial Financial Figure (refined prefix & decimal scale) ── */
const MONEY_PARTS_RE = /^([+−-]?)([¥$€£]?)([\d,]+)(\.\d+)?$/;

export const MoneyText: FC<{
  value: string;
  size?: 'hero' | 'lg' | 'md' | 'sm';
  className?: string;
  style?: React.CSSProperties;
}> = ({ value, size = 'md', className = '', style }) => {
  const match = MONEY_PARTS_RE.exec(value.trim());
  const sizeClass =
    size === 'hero'
      ? 'money-hero text-[34px] leading-[40px]'
      : size === 'lg'
        ? 'money-hero text-[24px] leading-[30px]'
        : size === 'sm'
          ? 'text-[13px] leading-[18px] font-medium tabular-nums'
          : 'text-[15px] leading-[20px] font-medium tabular-nums';

  if (!match) {
    return (
      <span className={`${sizeClass} ${className}`.trim()} style={style}>
        {value}
      </span>
    );
  }

  const [, sign, symbol, integer, frac] = match;
  const isDisplay = size === 'hero' || size === 'lg';

  return (
    <span className={`${sizeClass} ${className}`.trim()} style={style}>
      {(sign || symbol) && (
        <span
          className="money-prefix"
          style={{
            fontSize: isDisplay ? '0.62em' : '0.9em',
            opacity: isDisplay ? 0.65 : 0.85,
            marginRight: isDisplay ? '1.5px' : undefined,
          }}
        >
          {sign}
          {symbol}
        </span>
      )}
      <span>{integer}</span>
      {frac && (
        <span
          className="money-frac"
          style={{
            fontSize: isDisplay ? '0.58em' : '0.86em',
            opacity: isDisplay ? 0.52 : 0.62,
          }}
        >
          {frac}
        </span>
      )}
    </span>
  );
};

/* ── Mobile Sticky Header ─────────────────────────────────────── */
export const MobileHeader: FC<{
  title: ReactNode;
  subtitle?: ReactNode;
  scrolled?: boolean;
  actions?: ReactNode;
  below?: ReactNode;
}> = ({ title, subtitle, scrolled = false, actions, below }) => (
  <header className="mobile-header" data-scrolled={scrolled ? 'true' : undefined}>
    <div className="mobile-header__inner">
      <div className="min-w-0 flex items-baseline gap-2">
        <h1 className="mobile-header__title truncate">{title}</h1>
        {subtitle && (
          <span className="text-[12.5px] font-normal text-[var(--ui-text-muted)] truncate">
            {subtitle}
          </span>
        )}
      </div>
      {actions && <div className="mobile-header__actions">{actions}</div>}
    </div>
    {below}
  </header>
);

/* ── Fitted Bottom Sheet with OverlayStack Back-Button Sync ──── */
export const FittedSheet: FC<{
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  description?: ReactNode;
  headerActions?: ReactNode;
  locked?: boolean;
  testId?: string;
  children: ReactNode;
}> = ({
  open,
  onClose,
  title,
  description,
  headerActions,
  locked = false,
  testId,
  children,
}) => {
  const overlayId = useId();
  useOverlayRegistration({
    id: `sheet-${overlayId}`,
    active: open,
    locked,
    onDismiss: onClose,
  });

  return (
    <Sheet
      open={open}
      onOpenChange={(next) => {
        if (!next && !locked) onClose();
      }}
      side="bottom"
      title={title}
      description={description}
      headerActions={headerActions}
      testId={testId}
    >
      {children}
    </Sheet>
  );
};

/* ── Destructive / Action Confirmation Dialog ─────────────────── */
export const ConfirmDialog: FC<{
  open: boolean;
  title: string;
  description: string;
  confirmLabel?: string;
  cancelLabel?: string;
  danger?: boolean;
  busy?: boolean;
  onConfirm: () => void;
  onClose: () => void;
}> = ({
  open,
  title,
  description,
  confirmLabel = '确认',
  cancelLabel = '取消',
  danger = false,
  busy = false,
  onConfirm,
  onClose,
}) => {
  const overlayId = useId();
  useOverlayRegistration({
    id: `confirm-${overlayId}`,
    active: open,
    locked: busy,
    onDismiss: onClose,
  });

  return (
    <RadixAlertDialog.Root
      open={open}
      onOpenChange={(next) => {
        if (!next && !busy) onClose();
      }}
    >
      <RadixAlertDialog.Portal>
        <RadixAlertDialog.Overlay className="ui-overlay" />
        <RadixAlertDialog.Content className="ui-dialog">
          <div className="ui-dialog__header">
            <div style={{ minWidth: 0 }}>
              <RadixAlertDialog.Title className="ui-dialog__title">
                {title}
              </RadixAlertDialog.Title>
              <RadixAlertDialog.Description className="ui-dialog__desc">
                {description}
              </RadixAlertDialog.Description>
            </div>
          </div>
          <div className="ui-dialog__footer">
            <div className="flex items-center justify-end gap-2 w-full">
              <RadixAlertDialog.Cancel asChild>
                <Button variant="subtle" size="md" disabled={busy}>
                  {cancelLabel}
                </Button>
              </RadixAlertDialog.Cancel>
              <Button
                variant={danger ? 'danger' : 'solid'}
                size="md"
                loading={busy}
                onClick={onConfirm}
              >
                {confirmLabel}
              </Button>
            </div>
          </div>
        </RadixAlertDialog.Content>
      </RadixAlertDialog.Portal>
    </RadixAlertDialog.Root>
  );
};

/* ── Overflow Menu Wrapper (safe trigger, zero shortcut text) ── */
export const OverflowMenu: FC<{
  trigger: ReactNode;
  groups: MenuGroup[];
  align?: 'start' | 'center' | 'end';
}> = ({ trigger, groups, align = 'end' }) => (
  <Menu trigger={trigger} groups={groups} align={align} />
);

/* ── Semantic Category Icon Badge (squircle, zero Chinese char icons) ── */
const IDENTITY_TONES = [
  'var(--ui-identity-lagoon)',
  'var(--ui-identity-lake)',
  'var(--ui-identity-copper)',
  'var(--ui-identity-iris)',
  'var(--ui-identity-berry)',
] as const;

function hashKey(key: string): number {
  let h = 0;
  for (let i = 0; i < key.length; i++) {
    h = (h * 31 + key.charCodeAt(i)) | 0;
  }
  return Math.abs(h);
}

export function getCategoryTone(name: string, type?: string): string {
  if (type === 'income') return 'var(--fin-income)';
  if (type === 'transfer') return 'var(--ui-text-secondary)';
  if (type === 'repayment') return 'var(--ui-identity-lake)';
  return IDENTITY_TONES[hashKey(name || 'default') % IDENTITY_TONES.length];
}

function pickCategoryGlyph(name: string, type?: string) {
  if (type === 'transfer') return ArrowLeftRight;
  if (type === 'repayment') return ArrowDownUp;
  if (type === 'income') {
    if (/工资|薪资|奖金/.test(name)) return Briefcase;
    if (/理财|利息|分红/.test(name)) return Banknote;
    if (/礼金|红包/.test(name)) return Gift;
    return ArrowDownLeft;
  }
  if (/餐|饭|食|外卖|吃|零食|水果/.test(name)) return Utensils;
  if (/咖啡|奶茶|饮/.test(name)) return Coffee;
  if (/交通|出行|打车|地铁|公交|油|车/.test(name)) return Car;
  if (/旅行|机票|酒店|旅游/.test(name)) return Plane;
  if (/购物|服饰|日用|超市|百货|数码/.test(name)) return ShoppingBag;
  if (/住|房|租|水电|物业|家居|居家/.test(name)) return Home;
  if (/话费|宽带|通讯|软件|订阅|会员/.test(name)) return Smartphone;
  if (/娱乐|游戏|影音|运动|休闲/.test(name)) return Gamepad2;
  if (/电影|演出/.test(name)) return Film;
  if (/医疗|药|健康|体检/.test(name)) return HeartPulse;
  if (/学习|教育|书|课程/.test(name)) return BookOpen;
  if (/账单|税|手续/.test(name)) return Receipt;
  if (/能源|电|燃气/.test(name)) return Zap;
  if (/礼|人情|红包/.test(name)) return Gift;
  if (/信用|卡|还款/.test(name)) return CreditCard;
  return Tag;
}

export const CategoryAvatar: FC<{
  name: string;
  type?: 'expense' | 'income' | 'transfer' | 'repayment' | string;
  size?: number;
  active?: boolean;
}> = ({ name, type = 'expense', size = 36, active = false }) => {
  const Icon = pickCategoryGlyph(name, type);
  const tone = getCategoryTone(name, type);
  const radius = Math.max(8, Math.round(size * 0.3));

  const bg = active
    ? 'var(--ui-accent-solid)'
    : type === 'transfer'
      ? 'var(--ui-surface-panel)'
      : `color-mix(in oklch, ${tone} 11%, transparent)`;
  const fg = active ? 'var(--ui-accent-contrast)' : tone;

  return (
    <span
      aria-hidden="true"
      className="inline-flex items-center justify-center shrink-0 transition-colors"
      style={{
        width: size,
        height: size,
        borderRadius: radius,
        background: bg,
        color: fg,
      }}
    >
      <Icon size={Math.round(size * 0.48)} strokeWidth={1.65} />
    </span>
  );
};

/* ── Native-Feel Mobile Switch Row ────────────────────────────── */
export const SwitchRow: FC<{
  label: string;
  description?: string;
  checked: boolean;
  disabled?: boolean;
  onCheckedChange: (checked: boolean) => void;
}> = ({ label, description, checked, disabled = false, onCheckedChange }) => (
  <button
    type="button"
    role="switch"
    aria-checked={checked}
    disabled={disabled}
    onClick={() => {
      lifecycle.impactLight();
      onCheckedChange(!checked);
    }}
    className="group-row-divider flex w-full items-center justify-between gap-3 px-4 py-3 text-left transition-colors active:bg-[var(--ui-surface-interactive-hover)] disabled:opacity-50"
  >
    <div className="min-w-0 flex-1">
      <div className="text-[14px] font-medium leading-5 text-[var(--ui-text-primary)]">{label}</div>
      {description && (
        <div className="mt-0.5 text-[12px] leading-4 text-[var(--ui-text-muted)]">{description}</div>
      )}
    </div>
    <span
      aria-hidden="true"
      className="relative inline-flex h-[26px] w-[44px] shrink-0 items-center rounded-full transition-colors"
      style={{
        background: checked ? 'var(--ui-accent-solid)' : 'var(--ui-control-track)',
      }}
    >
      <span
        data-checked={checked ? 'true' : 'false'}
        className="switch-thumb inline-block h-[20px] w-[20px] rounded-full transition-transform"
        style={{
          transform: checked ? 'translateX(21px)' : 'translateX(3px)',
        }}
      />
    </span>
  </button>
);

/* ── Grouped Setting Navigation Row ───────────────────────────── */
export const SettingRow: FC<{
  icon?: ReactNode;
  label: string;
  value?: ReactNode;
  danger?: boolean;
  onClick?: () => void;
  trailing?: ReactNode;
}> = ({ icon, label, value, danger = false, onClick, trailing }) => (
  <button
    type="button"
    onClick={onClick}
    className="group-row-divider flex w-full items-center gap-3 px-4 py-3 text-left transition-colors active:bg-[var(--ui-surface-interactive-hover)]"
  >
    {icon && (
      <span
        aria-hidden="true"
        className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-[8px]"
        style={{
          background: danger ? 'var(--ui-status-danger-bg)' : 'var(--ui-surface-panel)',
          color: danger ? 'var(--ui-status-danger-fg)' : 'var(--ui-text-secondary)',
        }}
      >
        {icon}
      </span>
    )}
    <span
      className="min-w-0 flex-1 truncate text-[14px] font-medium leading-5"
      style={{ color: danger ? 'var(--ui-status-danger-fg)' : 'var(--ui-text-primary)' }}
    >
      {label}
    </span>
    {value !== undefined && (
      <span className="shrink-0 text-[13px] text-[var(--ui-text-muted)] tabular-nums">{value}</span>
    )}
    {trailing ?? (
      <ChevronRight
        size={15}
        strokeWidth={1.6}
        className="shrink-0 text-[var(--ui-text-quaternary)]"
        aria-hidden="true"
      />
    )}
  </button>
);

/* ── Section Heading Label ────────────────────────────────────── */
export const SectionLabel: FC<{
  title: string;
  trailing?: ReactNode;
  className?: string;
}> = ({ title, trailing, className = '' }) => (
  <div className={`flex items-center justify-between gap-2 pb-2.5 ${className}`.trim()}>
    <h2 className="m-0 text-[13px] font-medium text-[var(--ui-text-secondary)]">{title}</h2>
    {trailing}
  </div>
);

/* ── Compact Linear Progress Bar ──────────────────────────────── */
export const ProgressBar: FC<{
  percent: number;
  tone?: 'default' | 'success' | 'warning' | 'danger' | 'lagoon';
  color?: string;
  height?: number;
}> = ({ percent, tone = 'default', color, height = 4 }) => {
  const clamped = Math.max(0, Math.min(100, Number.isFinite(percent) ? percent : 0));
  const fill =
    color ??
    (tone === 'danger'
      ? 'var(--ui-status-danger-fg)'
      : tone === 'warning'
        ? 'var(--ui-status-warning-fg)'
        : tone === 'success'
          ? 'var(--fin-income)'
          : tone === 'lagoon'
            ? 'var(--ui-identity-lagoon)'
            : 'var(--ui-accent-solid)');
  return (
    <div
      className="w-full overflow-hidden rounded-full bg-[var(--ui-surface-panel)]"
      style={{ height }}
    >
      <div
        className="h-full rounded-full transition-[width] duration-200"
        style={{ width: `${clamped}%`, background: fill }}
      />
    </div>
  );
};

/* ── Compact Circular Progress Ring ───────────────────────────── */
export const CircularProgressRing: FC<{
  percent: number;
  size?: number;
  strokeWidth?: number;
  tone?: 'default' | 'warning' | 'danger' | 'success' | 'lagoon';
  ariaLabel?: string;
}> = ({ percent, size = 20, strokeWidth = 2.4, tone = 'lagoon', ariaLabel }) => {
  const clamped = Math.max(0, Math.min(100, Number.isFinite(percent) ? percent : 0));
  const r = (size - strokeWidth) / 2;
  const c = 2 * Math.PI * r;
  const offset = c - (clamped / 100) * c;
  const stroke =
    tone === 'danger'
      ? 'var(--ui-status-danger-fg)'
      : tone === 'warning'
        ? 'var(--ui-status-warning-fg)'
        : tone === 'success'
          ? 'var(--fin-income)'
          : tone === 'lagoon'
            ? 'var(--ui-identity-lagoon)'
            : 'var(--ui-accent-solid)';

  return (
    <svg
      width={size}
      height={size}
      viewBox={`0 0 ${size} ${size}`}
      role={ariaLabel ? 'img' : undefined}
      aria-label={ariaLabel}
      aria-hidden={ariaLabel ? undefined : true}
      className="shrink-0 -rotate-90"
    >
      <circle
        cx={size / 2}
        cy={size / 2}
        r={r}
        fill="none"
        stroke="var(--ui-surface-panel)"
        strokeWidth={strokeWidth}
      />
      <circle
        cx={size / 2}
        cy={size / 2}
        r={r}
        fill="none"
        stroke={stroke}
        strokeWidth={strokeWidth}
        strokeLinecap="round"
        strokeDasharray={c}
        strokeDashoffset={offset}
      />
    </svg>
  );
};

/* ── Skeleton, EmptyState & ErrorState ────────────────────────── */
export const Skeleton: FC<{ className?: string }> = ({ className = '' }) => (
  <div
    aria-hidden="true"
    className={`animate-pulse rounded-[8px] bg-[var(--ui-surface-panel)] ${className}`.trim()}
  />
);

export const EmptyState: FC<{
  title: string;
  action?: ReactNode;
  className?: string;
}> = ({ title, action, className = '' }) => (
  <div className={`flex flex-col items-center justify-center gap-3 px-6 py-12 text-center ${className}`.trim()}>
    <p className="m-0 text-[14px] text-[var(--ui-text-muted)]">{title}</p>
    {action}
  </div>
);

export const ErrorState: FC<{
  message: string;
  onRetry?: () => void;
}> = ({ message, onRetry }) => (
  <div className="flex flex-col items-center justify-center gap-3 px-6 py-12 text-center">
    <AlertCircle size={20} strokeWidth={1.6} className="text-[var(--ui-status-danger-fg)]" aria-hidden="true" />
    <p className="m-0 text-[14px] text-[var(--ui-text-secondary)]">{message}</p>
    {onRetry && (
      <Button variant="subtle" size="sm" onClick={onRetry}>
        重试
      </Button>
    )}
  </div>
);
