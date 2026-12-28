import type { HTMLAttributes, ReactNode } from 'react';

export interface SectionHeaderProps {
  title: ReactNode;
  count?: number;
  actions?: ReactNode;
  className?: string;
}

export function SectionHeader({ title, count, actions, className = '' }: SectionHeaderProps) {
  return (
    <div className={`ui-section-header ${className}`.trim()}>
      <div className="ui-section-header__left">
        <span className="ui-section-header__title">{title}</span>
        {count !== undefined && <span className="ui-section-header__count">{count}</span>}
      </div>
      {actions && <div className="ui-section-header__actions">{actions}</div>}
    </div>
  );
}

export interface PrecisionListProps extends HTMLAttributes<HTMLUListElement> {
  children: ReactNode;
}

export function PrecisionList({ children, className = '', ...rest }: PrecisionListProps) {
  return (
    <ul className={`ui-list ${className}`.trim()} {...rest}>
      {children}
    </ul>
  );
}

export interface PrecisionListRowProps {
  leading?: ReactNode;
  code?: ReactNode;
  title: ReactNode;
  meta?: ReactNode;
  actions?: ReactNode;
  selected?: boolean;
  onSelect?: () => void;
  className?: string;
  testId?: string;
}

export function PrecisionListRow({
  leading,
  code,
  title,
  meta,
  actions,
  selected = false,
  onSelect,
  className = '',
  testId,
}: PrecisionListRowProps) {
  return (
    <li
      data-selected={selected ? 'true' : undefined}
      data-testid={testId}
      className={`ui-list-row ${className}`.trim()}
    >
      <button type="button" className="ui-list-row__main" aria-current={selected || undefined} onClick={onSelect}>
        {leading && (
          <span className="ui-list-row__leading" aria-hidden="true">
            {leading}
          </span>
        )}
        {code !== undefined && <span className="ui-list-row__code">{code}</span>}
        <span className="ui-list-row__title">{title}</span>
        {meta && <span className="ui-list-row__meta">{meta}</span>}
      </button>
      {actions && <div className="ui-list-row__actions">{actions}</div>}
    </li>
  );
}
