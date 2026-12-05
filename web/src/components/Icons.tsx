import type { FC, SVGProps } from 'react';

export interface IconProps {
  size?: number;
  className?: string;
  filled?: boolean;
}

const baseProps = (size: number, className?: string): SVGProps<SVGSVGElement> => ({
  width: size,
  height: size,
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.8,
  strokeLinecap: 'round',
  strokeLinejoin: 'round',
  'aria-hidden': true,
  className,
});

/* ============================== Brand ============================== */

export const BrandIcon: FC<IconProps> = ({ size = 20, className }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true" className={className}>
    <rect x="2" y="2" width="20" height="20" rx="6" fill="var(--accent-fill)" />
    <path d="M8.5 7.5v9h7" stroke="#FFFFFF" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

/* ============================== Navigation (outline + filled) ============================== */

export const StreamIcon: FC<IconProps> = ({ size = 20, className, filled }) =>
  filled ? (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true" className={className}>
      <rect x="3.5" y="3.5" width="17" height="17" rx="4" fill="currentColor" />
      <path d="M8 9h8M8 12.5h8M8 16h5" stroke="var(--bg-surface)" strokeWidth="1.9" strokeLinecap="round" />
    </svg>
  ) : (
    <svg {...baseProps(size, className)}>
      <rect x="4" y="4" width="16" height="16" rx="3.5" />
      <path d="M8 9h8M8 12.5h8M8 16h5" />
    </svg>
  );

export const StatsIcon: FC<IconProps> = ({ size = 20, className, filled }) =>
  filled ? (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true" className={className}>
      <path
        d="M11 3.06a9 9 0 1 0 9.94 9.94H11V3.06Z"
        fill="currentColor"
      />
      <path
        d="M13 3.06A9.01 9.01 0 0 1 20.94 11H13V3.06Z"
        fill="currentColor"
        opacity="0.55"
      />
    </svg>
  ) : (
    <svg {...baseProps(size, className)}>
      <path d="M11 3.5a8.5 8.5 0 1 0 9.5 9.5H11V3.5Z" />
      <path d="M14 3.5a7.5 7.5 0 0 1 6.5 6.5H14V3.5Z" />
    </svg>
  );

export const SubscriptionIcon: FC<IconProps> = ({ size = 20, className, filled }) =>
  filled ? (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true" className={className}>
      <rect x="3" y="4.5" width="18" height="16" rx="4" fill="currentColor" />
      <path d="M8 2.8v3M16 2.8v3" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
      <path d="M8.5 13a3.5 3.5 0 0 1 6.2-2.2M15.5 13a3.5 3.5 0 0 1-6.2 2.2" stroke="var(--bg-surface)" strokeWidth="1.8" strokeLinecap="round" />
    </svg>
  ) : (
    <svg {...baseProps(size, className)}>
      <rect x="3.5" y="5" width="17" height="15.5" rx="3.5" />
      <path d="M8 3v3.5M16 3v3.5M3.5 9.5h17" />
      <path d="M9.5 14.5h5" />
    </svg>
  );

export const WalletIcon: FC<IconProps> = ({ size = 20, className, filled }) =>
  filled ? (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true" className={className}>
      <path
        d="M5.5 5.5A2.5 2.5 0 0 0 3 8v9a3 3 0 0 0 3 3h13a2 2 0 0 0 2-2V9.5a2 2 0 0 0-2-2H6a1 1 0 1 1 0-2h12.5"
        fill="currentColor"
      />
      <circle cx="16.5" cy="13.8" r="1.4" fill="var(--bg-surface)" />
    </svg>
  ) : (
    <svg {...baseProps(size, className)}>
      <path d="M19 7.5V6a2 2 0 0 0-2-2H5.5A2.5 2.5 0 0 0 3 6.5v11A2.5 2.5 0 0 0 5.5 20H19a2 2 0 0 0 2-2v-8.5a2 2 0 0 0-2-2H5.5a1.5 1.5 0 0 1 0-3" />
      <circle cx="16.5" cy="13.8" r="1.1" fill="currentColor" stroke="none" />
    </svg>
  );

export const AssetsIcon = WalletIcon;

export const SettingsIcon: FC<IconProps> = ({ size = 20, className, filled }) =>
  filled ? (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true" className={className}>
      <path
        fillRule="evenodd"
        clipRule="evenodd"
        d="M10.3 3.2a1.7 1.7 0 0 1 3.4 0l.25 1.44a7.2 7.2 0 0 1 1.72.72l1.2-.84a1.7 1.7 0 0 1 2.4 2.4l-.84 1.2c.3.54.54 1.12.72 1.72l1.44.25a1.7 1.7 0 0 1 0 3.4l-1.44.25a7.2 7.2 0 0 1-.72 1.72l.84 1.2a1.7 1.7 0 0 1-2.4 2.4l-1.2-.84a7.2 7.2 0 0 1-1.72.72l-.25 1.44a1.7 1.7 0 0 1-3.4 0l-.25-1.44a7.2 7.2 0 0 1-1.72-.72l-1.2.84a1.7 1.7 0 0 1-2.4-2.4l.84-1.2a7.2 7.2 0 0 1-.72-1.72l-1.44-.25a1.7 1.7 0 0 1 0-3.4l1.44-.25c.18-.6.42-1.18.72-1.72l-.84-1.2a1.7 1.7 0 0 1 2.4-2.4l1.2.84a7.2 7.2 0 0 1 1.72-.72l.25-1.44ZM12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6Z"
        fill="currentColor"
      />
    </svg>
  ) : (
    <svg {...baseProps(size, className)}>
      <circle cx="12" cy="12" r="3" />
      <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.6.85 1 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1Z" />
    </svg>
  );

/* ============================== Transaction Semantic ============================== */

export const ExpenseIcon: FC<IconProps> = ({ size = 18, className }) => (
  <svg {...baseProps(size, className)}>
    <path d="M7 17L17 7M9 7h8v8" />
  </svg>
);

export const IncomeIcon: FC<IconProps> = ({ size = 18, className }) => (
  <svg {...baseProps(size, className)}>
    <path d="M17 7L7 17M15 17H7V9" />
  </svg>
);

export const TransferIcon: FC<IconProps> = ({ size = 18, className }) => (
  <svg {...baseProps(size, className)}>
    <path d="M7 8h12l-3-3M17 16H5l3 3" />
  </svg>
);

export const RepaymentIcon: FC<IconProps> = ({ size = 18, className }) => (
  <svg {...baseProps(size, className)}>
    <rect x="3" y="6" width="18" height="12" rx="2.5" />
    <path d="M3 10.5h18M7 14.5h4" />
  </svg>
);

/* ============================== General Actions ============================== */

export const PlusIcon: FC<IconProps> = ({ size = 18, className }) => (
  <svg {...baseProps(size, className)}>
    <path d="M12 5v14M5 12h14" />
  </svg>
);

export const SearchIcon: FC<IconProps> = ({ size = 18, className }) => (
  <svg {...baseProps(size, className)}>
    <circle cx="11" cy="11" r="6.5" />
    <path d="m20 20-3.8-3.8" />
  </svg>
);

export const FilterIcon: FC<IconProps> = ({ size = 18, className }) => (
  <svg {...baseProps(size, className)}>
    <path d="M4 6h16M7 12h10M10 18h4" />
  </svg>
);

export const RefundIcon: FC<IconProps> = ({ size = 18, className }) => (
  <svg {...baseProps(size, className)}>
    <path d="M9 14 4 9l5-5" />
    <path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11" />
  </svg>
);

export const UndoIcon: FC<IconProps> = ({ size = 18, className }) => (
  <svg {...baseProps(size, className)}>
    <path d="M3 7v6h6" />
    <path d="M21 17a9 9 0 0 0-9-9 9 9 0 0 0-6 2.3L3 13" />
  </svg>
);

export const EditIcon: FC<IconProps> = ({ size = 18, className }) => (
  <svg {...baseProps(size, className)}>
    <path d="M16.86 3.49a2.1 2.1 0 0 1 2.97 2.97L8.5 17.8 4 19l1.2-4.5L16.86 3.49Z" />
  </svg>
);

export const TrashIcon: FC<IconProps> = ({ size = 18, className }) => (
  <svg {...baseProps(size, className)}>
    <path d="M4 7h16M9.5 7V4.8a1 1 0 0 1 1-1h3a1 1 0 0 1 1 1V7M6.5 7l.8 12.2a1.8 1.8 0 0 0 1.8 1.8h5.8a1.8 1.8 0 0 0 1.8-1.8L17.5 7" />
  </svg>
);

export const MoreHorizontalIcon: FC<IconProps> = ({ size = 18, className }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" className={className}>
    <circle cx="6" cy="12" r="1.7" />
    <circle cx="12" cy="12" r="1.7" />
    <circle cx="18" cy="12" r="1.7" />
  </svg>
);

export const EyeIcon: FC<IconProps> = ({ size = 18, className }) => (
  <svg {...baseProps(size, className)}>
    <path d="M2.5 12s3.5-6.5 9.5-6.5S21.5 12 21.5 12s-3.5 6.5-9.5 6.5S2.5 12 2.5 12Z" />
    <circle cx="12" cy="12" r="2.8" />
  </svg>
);

export const EyeOffIcon: FC<IconProps> = ({ size = 18, className }) => (
  <svg {...baseProps(size, className)}>
    <path d="M3 3l18 18" />
    <path d="M10.6 10.6a2.5 2.5 0 0 0 3.3 3.3" />
    <path d="M9.4 5.7A9.7 9.7 0 0 1 12 5.5c6 0 9.5 6.5 9.5 6.5a15.3 15.3 0 0 1-3.2 4.1M6.3 6.3A15 15 0 0 0 2.5 12s3.5 6.5 9.5 6.5c1.6 0 3-.4 4.3-1" />
  </svg>
);

export const ChevronRightIcon: FC<IconProps> = ({ size = 18, className }) => (
  <svg {...baseProps(size, className)}>
    <path d="m9 6 6 6-6 6" />
  </svg>
);

export const ChevronDownIcon: FC<IconProps> = ({ size = 18, className }) => (
  <svg {...baseProps(size, className)}>
    <path d="m6 9 6 6 6-6" />
  </svg>
);

export const ChevronUpIcon: FC<IconProps> = ({ size = 18, className }) => (
  <svg {...baseProps(size, className)}>
    <path d="m18 15-6-6-6 6" />
  </svg>
);

export const CheckIcon: FC<IconProps> = ({ size = 18, className }) => (
  <svg {...baseProps(size, className)}>
    <path d="m5 12.5 4.5 4.5L19 7.5" />
  </svg>
);

export const CloseIcon: FC<IconProps> = ({ size = 18, className }) => (
  <svg {...baseProps(size, className)}>
    <path d="M6 6l12 12M18 6 6 18" />
  </svg>
);

export const RefreshIcon: FC<IconProps> = ({ size = 18, className }) => (
  <svg {...baseProps(size, className)}>
    <path d="M20 11a8 8 0 1 0 2 5.3" />
    <path d="M20 4v7h-7" />
  </svg>
);

export const SunIcon: FC<IconProps> = ({ size = 18, className }) => (
  <svg {...baseProps(size, className)}>
    <circle cx="12" cy="12" r="4" />
    <path d="M12 2.5v2M12 19.5v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2.5 12h2M19.5 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
  </svg>
);

export const MoonIcon: FC<IconProps> = ({ size = 18, className }) => (
  <svg {...baseProps(size, className)}>
    <path d="M20.5 14.5A8.5 8.5 0 0 1 9.5 3.5a8.5 8.5 0 1 0 11 11Z" />
  </svg>
);

export const MonitorIcon: FC<IconProps> = ({ size = 18, className }) => (
  <svg {...baseProps(size, className)}>
    <rect x="3" y="4" width="18" height="12.5" rx="2" />
    <path d="M8.5 20h7M12 16.5V20" />
  </svg>
);

export const ServerIcon: FC<IconProps> = ({ size = 18, className }) => (
  <svg {...baseProps(size, className)}>
    <rect x="3.5" y="4" width="17" height="6.5" rx="2" />
    <rect x="3.5" y="13.5" width="17" height="6.5" rx="2" />
    <circle cx="7.5" cy="7.25" r="0.9" fill="currentColor" stroke="none" />
    <circle cx="7.5" cy="16.75" r="0.9" fill="currentColor" stroke="none" />
  </svg>
);

export const LogOutIcon: FC<IconProps> = ({ size = 18, className }) => (
  <svg {...baseProps(size, className)}>
    <path d="M9 20H5.5A2 2 0 0 1 3.5 18V6a2 2 0 0 1 2-2H9" />
    <path d="m15.5 16.5 4.5-4.5-4.5-4.5M20 12H9.5" />
  </svg>
);

export const LogoutIcon = LogOutIcon;

export const SidebarIcon: FC<IconProps> = ({ size = 18, className }) => (
  <svg {...baseProps(size, className)}>
    <rect x="3.5" y="4.5" width="17" height="15" rx="2.5" />
    <path d="M9.5 4.5v15" />
  </svg>
);

export const AlertTriangleIcon: FC<IconProps> = ({ size = 18, className }) => (
  <svg {...baseProps(size, className)}>
    <path d="M10.3 4.3 2.7 17.5A1.8 1.8 0 0 0 4.26 20h15.48a1.8 1.8 0 0 0 1.56-2.5L13.7 4.3a1.9 1.9 0 0 0-3.4 0Z" />
    <path d="M12 9.5v4.2" />
    <circle cx="12" cy="16.7" r="0.8" fill="currentColor" stroke="none" />
  </svg>
);

export const AlertIcon = AlertTriangleIcon;

export const InfoIcon: FC<IconProps> = ({ size = 18, className }) => (
  <svg {...baseProps(size, className)}>
    <circle cx="12" cy="12" r="9" />
    <path d="M12 11v5" />
    <circle cx="12" cy="8" r="0.8" fill="currentColor" stroke="none" />
  </svg>
);

export const LockIcon: FC<IconProps> = ({ size = 18, className }) => (
  <svg {...baseProps(size, className)}>
    <rect x="4.5" y="10.5" width="15" height="9.5" rx="2.5" />
    <path d="M8 10.5V7.5a4 4 0 0 1 8 0v3" />
  </svg>
);

export const CreditCardIcon: FC<IconProps> = RepaymentIcon;

export const CalendarIcon: FC<IconProps> = ({ size = 18, className }) => (
  <svg {...baseProps(size, className)}>
    <rect x="3.5" y="5" width="17" height="15.5" rx="3" />
    <path d="M8 3v3.5M16 3v3.5M3.5 9.5h17" />
  </svg>
);
