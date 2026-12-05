import { createContext, useCallback, useContext, useEffect, useMemo, useRef } from 'react';
import type { FC, ReactNode } from 'react';

export interface OverlayEntry {
  id: string;
  locked: boolean;
  onDismiss: () => void;
}

export interface OverlayStackAPI {
  register: (entry: OverlayEntry) => void;
  update: (id: string, patch: { locked: boolean; onDismiss: () => void }) => void;
  unregister: (id: string) => void;
  dismissTop: () => boolean;
  hasOpenOverlay: () => boolean;
  size: () => number;
}

const OverlayStackContext = createContext<OverlayStackAPI | null>(null);

export const OverlayStackProvider: FC<{ children: ReactNode }> = ({ children }) => {
  const stackRef = useRef<OverlayEntry[]>([]);

  const register = useCallback((entry: OverlayEntry) => {
    const idx = stackRef.current.findIndex((item) => item.id === entry.id);
    if (idx !== -1) {
      stackRef.current[idx] = entry;
      return;
    }
    stackRef.current.push(entry);
  }, []);

  const update = useCallback((id: string, patch: { locked: boolean; onDismiss: () => void }) => {
    const item = stackRef.current.find((entry) => entry.id === id);
    if (item) {
      item.locked = patch.locked;
      item.onDismiss = patch.onDismiss;
    }
  }, []);

  const unregister = useCallback((id: string) => {
    stackRef.current = stackRef.current.filter((item) => item.id !== id);
  }, []);

  const hasOpenOverlay = useCallback(() => stackRef.current.length > 0, []);

  const size = useCallback(() => stackRef.current.length, []);

  const dismissTop = useCallback((): boolean => {
    const stack = stackRef.current;
    if (stack.length === 0) return false;
    const top = stack[stack.length - 1];
    if (top.locked) {
      return true;
    }
    top.onDismiss();
    return true;
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (stackRef.current.length === 0) return;
      e.preventDefault();
      e.stopPropagation();
      dismissTop();
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [dismissTop]);

  const api = useMemo<OverlayStackAPI>(
    () => ({ register, update, unregister, dismissTop, hasOpenOverlay, size }),
    [register, update, unregister, dismissTop, hasOpenOverlay, size]
  );

  return <OverlayStackContext.Provider value={api}>{children}</OverlayStackContext.Provider>;
};

export function useOverlayStack(): OverlayStackAPI | null {
  return useContext(OverlayStackContext);
}

export function useOverlayRegistration(opts: {
  id: string;
  active: boolean;
  locked?: boolean;
  onDismiss: () => void;
}): void {
  const stack = useOverlayStack();
  const { id, active, locked = false, onDismiss } = opts;
  const dismissRef = useRef(onDismiss);
  dismissRef.current = onDismiss;
  const lockedRef = useRef(locked);
  lockedRef.current = locked;

  useEffect(() => {
    if (!stack || !active) return;
    stack.register({
      id,
      locked: lockedRef.current,
      onDismiss: () => dismissRef.current(),
    });
    return () => {
      stack.unregister(id);
    };
  }, [stack, id, active]);

  useEffect(() => {
    if (!stack || !active) return;
    stack.update(id, {
      locked,
      onDismiss: () => dismissRef.current(),
    });
  }, [stack, id, active, locked]);
}
