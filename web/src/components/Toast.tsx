import type { FC } from 'react';
import { AlertCircle, CheckCircle2, Info, X } from 'lucide-react';

export interface ToastMessage {
  id: string;
  type: 'success' | 'error' | 'info';
  message: string;
}

export const ToastContainer: FC<{
  toasts: ToastMessage[];
  onDismiss: (id: string) => void;
}> = ({ toasts, onDismiss }) => {
  if (toasts.length === 0) return null;

  return (
    <div className="mobile-toast-stack" role="status" aria-live="polite">
      {toasts.map((toast) => {
        const iconColor =
          toast.type === 'success'
            ? 'var(--ui-status-success-fg)'
            : toast.type === 'error'
              ? 'var(--ui-status-danger-fg)'
              : 'var(--ui-text-secondary)';
        return (
          <div key={toast.id} className="mobile-toast">
            <span style={{ color: iconColor, display: 'inline-flex', flexShrink: 0 }}>
              {toast.type === 'success' ? (
                <CheckCircle2 size={15} strokeWidth={1.75} aria-hidden="true" />
              ) : toast.type === 'error' ? (
                <AlertCircle size={15} strokeWidth={1.75} aria-hidden="true" />
              ) : (
                <Info size={15} strokeWidth={1.75} aria-hidden="true" />
              )}
            </span>
            <span className="truncate">{toast.message}</span>
            <button
              type="button"
              aria-label="关闭提示"
              onClick={() => onDismiss(toast.id)}
              className="touch-target inline-flex items-center justify-center rounded-full p-0.5 text-[var(--ui-text-muted)] hover:text-[var(--ui-text-primary)]"
            >
              <X size={13} strokeWidth={1.75} aria-hidden="true" />
            </button>
          </div>
        );
      })}
    </div>
  );
};
