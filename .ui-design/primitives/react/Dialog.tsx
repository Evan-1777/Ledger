import { Dialog as RadixDialog } from 'radix-ui';
import { X } from 'lucide-react';
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from 'react';
import { Button } from './Button';

// Controlled overlays have no Radix Trigger to restore focus to.
function useOverlayFocus() {
  const origin = useRef<HTMLElement | null>(null);
  return {
    onOpenAutoFocus() {
      origin.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    },
    onCloseAutoFocus(event: Event) {
      const target = origin.current;
      if (!target?.isConnected || target === document.body) return;
      event.preventDefault();
      target.focus({ preventScroll: true });
    },
  };
}

export interface DialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: ReactNode;
  description?: ReactNode;
  footer?: ReactNode;
  children?: ReactNode;
  className?: string;
}

export function Dialog({
  open,
  onOpenChange,
  title,
  description,
  footer,
  children,
  className = '',
}: DialogProps) {
  const focus = useOverlayFocus();
  return (
    <RadixDialog.Root open={open} onOpenChange={onOpenChange}>
      <RadixDialog.Portal>
        <RadixDialog.Overlay className="ui-overlay" />
        <RadixDialog.Content
          {...focus}
          {...(!description ? { 'aria-describedby': undefined } : {})}
          className={`ui-dialog ${className}`.trim()}
        >
          <div className="ui-dialog__header">
            <div style={{ minWidth: 0 }}>
              <RadixDialog.Title className="ui-dialog__title">{title}</RadixDialog.Title>
              {description && (
                <RadixDialog.Description className="ui-dialog__desc">
                  {description}
                </RadixDialog.Description>
              )}
            </div>
            <RadixDialog.Close asChild>
              <Button variant="ghost" size="sm" iconOnly aria-label="关闭">
                <X size={15} strokeWidth={1.5} />
              </Button>
            </RadixDialog.Close>
          </div>
          {children && <div className="ui-dialog__body">{children}</div>}
          {footer && <div className="ui-dialog__footer">{footer}</div>}
        </RadixDialog.Content>
      </RadixDialog.Portal>
    </RadixDialog.Root>
  );
}

export interface SheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  side?: 'right' | 'bottom';
  title: ReactNode;
  description?: ReactNode;
  headerActions?: ReactNode;
  children: ReactNode;
  className?: string;
  testId?: string;
}

export function Sheet({
  open,
  onOpenChange,
  side = 'right',
  title,
  description,
  headerActions,
  children,
  className = '',
  testId,
}: SheetProps) {
  const focus = useOverlayFocus();
  const sheetRef = useRef<HTMLDivElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const dragStateRef = useRef<{
    active: boolean;
    fromHandle: boolean;
    pointerId: number;
    startY: number;
    startTime: number;
    lastY: number;
  }>({
    active: false,
    fromHandle: false,
    pointerId: -1,
    startY: 0,
    startTime: 0,
    lastY: 0,
  });

  const [dragY, setDragY] = useState(0);
  const [dragging, setDragging] = useState(false);

  useEffect(() => {
    if (!open) {
      setDragY(0);
      setDragging(false);
      dragStateRef.current.active = false;
    }
  }, [open]);

  const finishDrag = useCallback(
    (clientY: number) => {
      const state = dragStateRef.current;
      if (!state.active) return;
      const wasDragging = state.fromHandle || state.lastY - state.startY > 6;
      const deltaY = Math.max(0, clientY - state.startY);
      const elapsed = Math.max(1, performance.now() - state.startTime);
      const velocity = deltaY / elapsed;
      const height = sheetRef.current?.getBoundingClientRect().height ?? 320;
      const dismissThreshold = Math.min(88, height * 0.3);

      state.active = false;
      state.pointerId = -1;
      setDragging(false);

      if (wasDragging && (deltaY >= dismissThreshold || (deltaY > 56 && velocity > 0.65))) {
        setDragY(0);
        onOpenChange(false);
      } else {
        setDragY(0);
      }
    },
    [onOpenChange],
  );

  useEffect(() => {
    if (!open || side !== 'bottom') return;

    const handleWindowMove = (event: PointerEvent) => {
      const state = dragStateRef.current;
      if (!state.active || state.pointerId !== event.pointerId) return;
      if (state.fromHandle) {
        state.lastY = event.clientY;
        setDragY(Math.max(0, event.clientY - state.startY));
        return;
      }
      const body = bodyRef.current;
      const delta = event.clientY - state.startY;
      if (!body || body.scrollTop > 0 || delta < 0) {
        state.active = false;
        state.pointerId = -1;
        setDragging(false);
        setDragY(0);
        return;
      }
      if (delta > 6) {
        state.lastY = event.clientY;
        setDragging(true);
        setDragY(delta);
      }
    };

    const handleWindowEnd = (event: PointerEvent) => {
      const state = dragStateRef.current;
      if (!state.active || state.pointerId !== event.pointerId) return;
      if (state.fromHandle || state.lastY - state.startY > 6) {
        finishDrag(event.clientY);
      } else {
        state.active = false;
        state.pointerId = -1;
      }
    };

    const handleWindowCancel = (event: PointerEvent) => {
      const state = dragStateRef.current;
      if (!state.active || state.pointerId !== event.pointerId) return;
      state.active = false;
      state.pointerId = -1;
      setDragging(false);
      setDragY(0);
    };

    window.addEventListener('pointermove', handleWindowMove);
    window.addEventListener('pointerup', handleWindowEnd);
    window.addEventListener('pointercancel', handleWindowCancel);
    return () => {
      window.removeEventListener('pointermove', handleWindowMove);
      window.removeEventListener('pointerup', handleWindowEnd);
      window.removeEventListener('pointercancel', handleWindowCancel);
    };
  }, [finishDrag, open, side]);

  const onHandlePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (side !== 'bottom' || (event.pointerType === 'mouse' && event.button !== 0)) return;
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // Synthetic pointers may not support capture; window listeners handle move/up.
    }
    dragStateRef.current = {
      active: true,
      fromHandle: true,
      pointerId: event.pointerId,
      startY: event.clientY,
      startTime: performance.now(),
      lastY: event.clientY,
    };
    setDragging(true);
    setDragY(0);
  };

  // Body only initiates downward sheet drag when scrollTop is already at the top.
  const onBodyPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (side !== 'bottom' || (event.pointerType === 'mouse' && event.button !== 0)) return;
    const body = bodyRef.current;
    if (!body || body.scrollTop > 0) return;
    dragStateRef.current = {
      active: true,
      fromHandle: false,
      pointerId: event.pointerId,
      startY: event.clientY,
      startTime: performance.now(),
      lastY: event.clientY,
    };
  };

  return (
    <RadixDialog.Root open={open} onOpenChange={onOpenChange}>
      <RadixDialog.Portal>
        <RadixDialog.Overlay className="ui-overlay" />
        <RadixDialog.Content
          {...focus}
          ref={sheetRef}
          data-side={side}
          data-dragging={dragging ? 'true' : undefined}
          data-testid={testId}
          {...(!description ? { 'aria-describedby': undefined } : {})}
          style={
            side === 'bottom' && dragY > 0
              ? { transform: `translateY(${dragY}px)` }
              : undefined
          }
          className={`ui-sheet ${className}`.trim()}
        >
          {side === 'bottom' && (
            <div
              className="ui-sheet__handle"
              data-testid={testId ? `${testId}-handle` : 'ui-sheet-handle'}
              onPointerDown={onHandlePointerDown}
            >
              <span className="ui-sheet__grip" aria-hidden="true" />
            </div>
          )}
          <div className="ui-sheet__header">
            <div style={{ minWidth: 0 }}>
              <RadixDialog.Title className="ui-dialog__title">{title}</RadixDialog.Title>
              {description && (
                <RadixDialog.Description className="ui-dialog__desc">
                  {description}
                </RadixDialog.Description>
              )}
            </div>
            <div style={{ display: 'inline-flex', alignItems: 'center', gap: 4, flexShrink: 0 }}>
              {headerActions}
              <RadixDialog.Close asChild>
                <Button variant="ghost" size="sm" iconOnly aria-label="关闭">
                  <X size={15} strokeWidth={1.5} />
                </Button>
              </RadixDialog.Close>
            </div>
          </div>
          <div
            ref={bodyRef}
            className="ui-sheet__body"
            onPointerDown={onBodyPointerDown}
          >
            {children}
          </div>
        </RadixDialog.Content>
      </RadixDialog.Portal>
    </RadixDialog.Root>
  );
}
