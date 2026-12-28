import type { HTMLAttributes, ReactNode } from 'react';

export interface ComposerCardProps extends HTMLAttributes<HTMLDivElement> {
  top?: ReactNode;
  children: ReactNode;
  footerStart?: ReactNode;
  footerEnd?: ReactNode;
  strip?: ReactNode;
}

export function ComposerCard({
  top,
  children,
  footerStart,
  footerEnd,
  strip,
  className = '',
  ...rest
}: ComposerCardProps) {
  return (
    <div className={`ui-composer ${className}`.trim()} {...rest}>
      <div className="ui-composer__editor">
        {top && <div className="ui-composer__top">{top}</div>}
        <div className="ui-composer__body">{children}</div>
        {(footerStart || footerEnd) && (
          <div className="ui-composer__footer">
            <div className="ui-composer__footer-group">{footerStart}</div>
            <div className="ui-composer__footer-group">{footerEnd}</div>
          </div>
        )}
      </div>
      {strip && <div className="ui-composer__strip">{strip}</div>}
    </div>
  );
}
