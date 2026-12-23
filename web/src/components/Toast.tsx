import type { FC } from 'react';
import { createPortal } from 'react-dom';
import { AlertIcon, CheckCircleIcon, CloseIcon, InfoIcon } from './Icons';

export interface ToastMessage {
  id: string;
  type: 'success' | 'error' | 'info';
  message: string;
}

interface ToastViewportProps {
  toasts: ToastMessage[];
  onDismiss: (id: string) => void;
}

export const ToastViewport: FC<ToastViewportProps> = ({ toasts, onDismiss }) => {
  if (toasts.length === 0) return null;

  const content = (
    <div
      role="status"
      aria-live="polite"
      style={{
        bottom: 'calc(var(--mobile-bar-height, 56px) + var(--safe-bottom) + 84px)',
      }}
      className="pointer-events-none fixed inset-x-4 z-[450] flex flex-col items-center gap-2 min-[840px]:inset-x-auto min-[840px]:right-6 min-[840px]:!bottom-6 min-[840px]:items-end"
    >
      {toasts.map((toast) => {
        const isError = toast.type === 'error';
        const isSuccess = toast.type === 'success';
        const accentStyle = isError
          ? {
              color: 'var(--ui-status-danger-fg)',
              borderColor: 'var(--ui-status-danger-border)',
              backgroundColor: 'var(--ui-surface-elevated)',
            }
          : isSuccess
            ? {
                color: 'var(--ui-status-success-fg)',
                borderColor: 'var(--ui-status-success-border)',
                backgroundColor: 'var(--ui-surface-elevated)',
              }
            : {
                color: 'var(--ui-status-info-fg)',
                borderColor: 'var(--ui-border-default)',
                backgroundColor: 'var(--ui-surface-elevated)',
              };

        return (
          <div
            key={toast.id}
            style={accentStyle}
            className="warm-sheet-enter pointer-events-auto flex max-w-[380px] items-center gap-2.5 rounded-[var(--ui-radius-card)] border px-3.5 py-2.5 text-[13px] font-medium shadow-[var(--ui-shadow-float)]"
          >
            {isError ? (
              <AlertIcon size={16} className="shrink-0" />
            ) : isSuccess ? (
              <CheckCircleIcon size={16} className="shrink-0" />
            ) : (
              <InfoIcon size={16} className="shrink-0" />
            )}
            <span className="leading-snug text-[var(--ui-text-primary)]">{toast.message}</span>
            <button
              type="button"
              onClick={() => onDismiss(toast.id)}
              aria-label="关闭通知"
              className="ml-1 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[var(--ui-text-muted)] transition-colors hover:bg-[var(--ui-surface-interactive-hover)] hover:text-[var(--ui-text-primary)] cursor-pointer"
            >
              <CloseIcon size={13} />
            </button>
          </div>
        );
      })}
    </div>
  );

  if (typeof document === 'undefined') return content;
  return createPortal(content, document.body);
};

export const Toast = ToastViewport;
