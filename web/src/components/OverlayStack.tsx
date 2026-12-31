import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type { FC, ReactNode } from 'react';

export type OverlayKind = 'sheet' | 'dialog';
export type OverlayScrimMode = 'none' | 'top' | 'both';

export interface OverlayEntry {
  id: string;
  kind: OverlayKind;
  locked: boolean;
  onDismiss: () => void;
}

export interface OverlayStackAPI {
  register: (entry: OverlayEntry) => void;
  update: (id: string, patch: { kind?: OverlayKind; locked: boolean; onDismiss: () => void }) => void;
  unregister: (id: string) => void;
  dismissTop: () => boolean;
  hasOpenOverlay: () => boolean;
  size: () => number;
}

const OverlayStackContext = createContext<OverlayStackAPI | null>(null);
const OverlayScrimContext = createContext<OverlayScrimMode>('none');

function computeScrimMode(stack: OverlayEntry[]): OverlayScrimMode {
  if (stack.length === 0) return 'none';
  if (stack.some((entry) => entry.kind === 'dialog')) return 'both';
  return 'top';
}

export const OverlayStackProvider: FC<{ children: ReactNode }> = ({ children }) => {
  const stackRef = useRef<OverlayEntry[]>([]);
  const [scrimMode, setScrimMode] = useState<OverlayScrimMode>('none');

  const syncScrimMode = useCallback(() => {
    const next = computeScrimMode(stackRef.current);
    setScrimMode((prev) => (prev === next ? prev : next));
  }, []);

  const register = useCallback((entry: OverlayEntry) => {
    const idx = stackRef.current.findIndex((item) => item.id === entry.id);
    if (idx !== -1) {
      stackRef.current[idx] = entry;
    } else {
      stackRef.current.push(entry);
    }
    syncScrimMode();
  }, [syncScrimMode]);

  const update = useCallback(
    (id: string, patch: { kind?: OverlayKind; locked: boolean; onDismiss: () => void }) => {
      const item = stackRef.current.find((entry) => entry.id === id);
      if (!item) return;
      if (patch.kind) item.kind = patch.kind;
      item.locked = patch.locked;
      item.onDismiss = patch.onDismiss;
      syncScrimMode();
    },
    [syncScrimMode]
  );

  const unregister = useCallback((id: string) => {
    stackRef.current = stackRef.current.filter((item) => item.id !== id);
    syncScrimMode();
  }, [syncScrimMode]);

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

  // Keep OverlayStackAPI reference permanently stable so nested overlay toggles never re-run cleanup.
  const api = useMemo<OverlayStackAPI>(
    () => ({ register, update, unregister, dismissTop, hasOpenOverlay, size }),
    [register, update, unregister, dismissTop, hasOpenOverlay, size]
  );

  return (
    <OverlayStackContext.Provider value={api}>
      <OverlayScrimContext.Provider value={scrimMode}>{children}</OverlayScrimContext.Provider>
    </OverlayStackContext.Provider>
  );
};

export function useOverlayStack(): OverlayStackAPI | null {
  return useContext(OverlayStackContext);
}

export function useOverlayScrimMode(): OverlayScrimMode {
  return useContext(OverlayScrimContext);
}

export function useOverlayRegistration(opts: {
  id: string;
  kind?: OverlayKind;
  active: boolean;
  locked?: boolean;
  onDismiss: () => void;
}): void {
  const stack = useOverlayStack();
  const { id, kind = 'sheet', active, locked = false, onDismiss } = opts;
  const dismissRef = useRef(onDismiss);
  dismissRef.current = onDismiss;
  const lockedRef = useRef(locked);
  lockedRef.current = locked;
  const kindRef = useRef(kind);
  kindRef.current = kind;

  useEffect(() => {
    if (!stack || !active) return;
    stack.register({
      id,
      kind: kindRef.current,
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
      kind,
      locked,
      onDismiss: () => dismissRef.current(),
    });
  }, [stack, id, active, kind, locked]);
}
