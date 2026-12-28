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
        bottom: 'calc(var(--mobile-bar-height, 56px) + var(--safe-bottom) + 76px)',
      }}
      className="pointer-events-none fixed inset-x-4 z-[450] flex flex-col items-center gap-2 min-[840px]:inset-x-auto min-[840px]:right-6 min-[840px]:!bottom-6 min-[840px]:items-end"
    >
      {toasts.map((toast) => {
        const isError = toast.type === 'error';
        const isSuccess = toast.type === 'success';
        const toneColor = isError
          ? 'var(--ui-status-danger-fg)'
          : isSuccess
            ? 'var(--ui-status-success-fg)'
            : 'var(--ui-status-info-fg)';

        return (
          <div
            key={toast.id}
            style={{ color: toneColor }}
            className="mono-popover mono-sheet-enter pointer-events-auto flex max-w-[360px] items-center gap-2.5 rounded-[var(--ui-radius-card)] px-3.5 py-2.5 text-[13px] font-medium"
          >
            {isError ? (
              <AlertIcon size={15} className="shrink-0" />
            ) : isSuccess ? (
              <CheckCircleIcon size={15} className="shrink-0" />
            ) : (
              <InfoIcon size={15} className="shrink-0" />
            )}
            <span className="leading-snug text-[var(--ui-text-primary)]">{toast.message}</span>
            <button
              type="button"
              onClick={() => onDismiss(toast.id)}
              aria-label="关闭通知"
              className="ml-0.5 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[var(--ui-text-muted)] transition-colors hover:bg-[var(--ui-surface-interactive-hover)] hover:text-[var(--ui-text-primary)] cursor-pointer"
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
