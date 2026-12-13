import type { FC } from 'react';
import { CheckIcon, AlertIcon, InfoIcon, CloseIcon } from './Icons';

export interface ToastMessage {
  id: string;
  type: 'success' | 'error' | 'info';
  message: string;
}

interface ToastProps {
  toasts: ToastMessage[];
  onDismiss: (id: string) => void;
}

const TOAST_SEMANTICS = {
  success: { color: 'var(--tone-income)', icon: <CheckIcon size={16} /> },
  error: { color: 'var(--tone-expense)', icon: <AlertIcon size={16} /> },
  info: { color: 'var(--accent)', icon: <InfoIcon size={16} /> },
} as const;

export const Toast: FC<ToastProps> = ({ toasts, onDismiss }) => {
  if (toasts.length === 0) return null;

  return (
    <div
      aria-live="polite"
      className="fixed z-[2000] flex flex-col gap-2 pointer-events-none top-[calc(var(--safe-top)+12px)] left-3 right-3 items-center lg:top-auto lg:bottom-6 lg:left-auto lg:right-6 lg:items-end"
    >
      {[...toasts].reverse().map((t) => {
        const s = TOAST_SEMANTICS[t.type];
        return (
          <div
            key={t.id}
            role="status"
            className="pointer-events-auto glass-surface flex items-center gap-2.5 px-4 py-2.5 rounded-full shadow-[var(--shadow-glass)] text-[13.5px] font-medium animate-toast-in max-w-full lg:max-w-[380px]"
          >
            <span style={{ color: s.color }} className="flex-shrink-0 flex">
              {s.icon}
            </span>
            <span className="min-w-0 break-words text-[var(--label-primary)]">{t.message}</span>
            <button
              type="button"
              aria-label="关闭通知"
              onClick={() => onDismiss(t.id)}
              className="flex-shrink-0 p-1 rounded-full text-[var(--label-tertiary)] hover:text-[var(--label-primary)] cursor-pointer transition-colors"
            >
              <CloseIcon size={13} />
            </button>
          </div>
        );
      })}
    </div>
  );
};
