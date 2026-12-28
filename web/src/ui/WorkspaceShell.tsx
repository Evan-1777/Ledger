import type { ButtonHTMLAttributes, HTMLAttributes, ReactNode } from 'react';

export interface WorkspaceShellProps extends HTMLAttributes<HTMLDivElement> {
  sidebar?: ReactNode;
  toolbar?: ReactNode;
  framed?: boolean;
  children: ReactNode;
}

export function WorkspaceShell({
  sidebar,
  toolbar,
  framed,
  children,
  className = '',
  ...rest
}: WorkspaceShellProps) {
  const isFramed = framed ?? Boolean(sidebar);
  return (
    <div
      data-framed={isFramed ? 'true' : undefined}
      className={`ui-shell ${className}`.trim()}
      {...rest}
    >
      {sidebar}
      {toolbar ? (
        <div className="ui-shell__column">
          {toolbar}
          <div className="ui-shell__main">{children}</div>
        </div>
      ) : (
        <div className="ui-shell__main">{children}</div>
      )}
    </div>
  );
}

export interface SidebarProps extends HTMLAttributes<HTMLElement> {
  children: ReactNode;
}

export function Sidebar({ children, className = '', ...rest }: SidebarProps) {
  return (
    <aside className={`ui-sidebar ${className}`.trim()} {...rest}>
      {children}
    </aside>
  );
}

export interface SidebarNavItemProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  icon?: ReactNode;
  label: ReactNode;
  meta?: ReactNode;
  active?: boolean;
}

export function SidebarNavItem({
  icon,
  label,
  meta,
  active = false,
  type = 'button',
  className = '',
  ...rest
}: SidebarNavItemProps) {
  return (
    <button
      type={type}
      aria-current={active ? 'page' : undefined}
      data-active={active ? 'true' : undefined}
      className={`ui-nav-item ${className}`.trim()}
      {...rest}
    >
      {icon && (
        <span className="ui-nav-item__icon" aria-hidden="true">
          {icon}
        </span>
      )}
      <span className="ui-nav-item__label">{label}</span>
      {meta !== undefined && <span className="ui-nav-item__meta">{meta}</span>}
    </button>
  );
}

export interface MobileBottomBarItem {
  id: string;
  label: string;
  icon: ReactNode;
}

export interface MobileBottomBarProps {
  items: readonly MobileBottomBarItem[];
  value: string;
  onValueChange: (id: string) => void;
  ariaLabel?: string;
  className?: string;
}

export function MobileBottomBar({
  items,
  value,
  onValueChange,
  ariaLabel = '主导航',
  className = '',
}: MobileBottomBarProps) {
  return (
    <nav aria-label={ariaLabel} className={`ui-mobile-dock ${className}`.trim()}>
      {items.map((item) => {
        const active = item.id === value;
        return (
          <button
            key={item.id}
            type="button"
            aria-current={active ? 'page' : undefined}
            className="ui-mobile-dock__item"
            onClick={() => onValueChange(item.id)}
          >
            <span aria-hidden="true" style={{ display: 'inline-flex' }}>
              {item.icon}
            </span>
            <span>{item.label}</span>
          </button>
        );
      })}
    </nav>
  );
}
