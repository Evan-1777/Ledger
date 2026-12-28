import type { HTMLAttributes, ReactNode } from 'react';

export type BadgeTone = 'neutral' | 'accent' | 'success' | 'warning' | 'danger' | 'info';

export interface BadgeProps extends HTMLAttributes<HTMLSpanElement> {
  tone?: BadgeTone;
  tabular?: boolean;
  children: ReactNode;
}

export function Badge({
  tone = 'neutral',
  tabular = false,
  className = '',
  children,
  ...rest
}: BadgeProps) {
  return (
    <span
      data-tone={tone}
      data-tabular={tabular ? 'true' : undefined}
      className={`ui-badge ${className}`.trim()}
      {...rest}
    >
      {children}
    </span>
  );
}
