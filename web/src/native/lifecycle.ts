import { App } from '@capacitor/app';
import { Keyboard } from '@capacitor/keyboard';
import { StatusBar, Style } from '@capacitor/status-bar';
import { isNativePlatform } from './platform';

export function computeResidualKeyboardInset(params: {
  baselineHeight: number;
  currentInnerHeight: number;
  visualViewportDiff: number;
  nativeKeyboardHeight: number;
}): number {
  const shrunk = Math.max(0, params.baselineHeight - params.currentInnerHeight);
  const nativeResidual = Math.max(0, params.nativeKeyboardHeight - shrunk);
  return Math.max(params.visualViewportDiff, nativeResidual);
}

export const lifecycle = {
  onForegroundResume(callback: () => void): () => void {
    if (isNativePlatform()) {
      let active = true;
      let removeHandle: (() => Promise<void>) | null = null;
      void App.addListener('appStateChange', ({ isActive }) => {
        if (active && isActive) {
          callback();
        }
      }).then((handle) => {
        if (!active) {
          void handle.remove();
        } else {
          removeHandle = () => handle.remove();
        }
      });
      return () => {
        active = false;
        void removeHandle?.();
      };
    }

    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        callback();
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => document.removeEventListener('visibilitychange', onVisibilityChange);
  },

  onBackButton(callback: () => void): () => void {
    if (!isNativePlatform()) {
      return () => {};
    }
    let active = true;
    let removeHandle: (() => Promise<void>) | null = null;
    void App.addListener('backButton', () => {
      if (active) callback();
    }).then((handle) => {
      if (!active) {
        void handle.remove();
      } else {
        removeHandle = () => handle.remove();
      }
    });
    return () => {
      active = false;
      void removeHandle?.();
    };
  },

  exitApp(): void {
    if (!isNativePlatform()) return;
    void App.exitApp();
  },

  async syncStatusBar(theme: 'light' | 'dark'): Promise<void> {
    if (!isNativePlatform()) return;
    try {
      await StatusBar.setStyle({ style: theme === 'dark' ? Style.Dark : Style.Light });
      await StatusBar.setBackgroundColor({
        color: theme === 'dark' ? '#000000' : '#F2F2F7',
      });
    } catch {
      // Ignore on unsupported platforms
    }
  },

  bindKeyboardInset(): () => void {
    const applyState = (px: number, open?: boolean) => {
      if (typeof document === 'undefined') return;
      document.documentElement.style.setProperty('--kb-inset', `${Math.max(0, Math.round(px))}px`);
      if (open === undefined) {
        delete document.documentElement.dataset.keyboardOpen;
      } else {
        document.documentElement.dataset.keyboardOpen = open ? 'true' : 'false';
      }
    };

    if (typeof window === 'undefined') {
      return () => {};
    }

    let baselineInnerHeight = window.innerHeight;
    let lastInnerWidth = window.innerWidth;
    let nativeKeyboardOpen = false;
    let nativeKeyboardHeight = 0;
    let pendingRaf: number | null = null;

    const reconcile = (allowBaselineShrink = false) => {
      const vv = window.visualViewport;
      const vvDiff = vv ? Math.max(0, window.innerHeight - vv.height - vv.offsetTop) : 0;
      const effectiveVvDiff = vvDiff > 60 ? vvDiff : 0;

      if (!nativeKeyboardOpen && effectiveVvDiff === 0) {
        if (window.innerWidth !== lastInnerWidth) {
          lastInnerWidth = window.innerWidth;
          baselineInnerHeight = window.innerHeight;
        } else if (allowBaselineShrink || window.innerHeight >= baselineInnerHeight) {
          baselineInnerHeight = window.innerHeight;
        }
      }

      const isOpen = nativeKeyboardOpen || effectiveVvDiff > 60;
      const inset = isOpen
        ? nativeKeyboardOpen
          ? computeResidualKeyboardInset({
              baselineHeight: baselineInnerHeight,
              currentInnerHeight: window.innerHeight,
              visualViewportDiff: effectiveVvDiff,
              nativeKeyboardHeight,
            })
          : effectiveVvDiff
        : 0;

      applyState(inset, isOpen);
    };

    const scheduleReconcile = (allowBaselineShrink = false) => {
      if (pendingRaf !== null) {
        cancelAnimationFrame(pendingRaf);
      }
      pendingRaf = requestAnimationFrame(() => {
        pendingRaf = null;
        reconcile(allowBaselineShrink);
      });
    };

    const onViewportChange = () => {
      reconcile(false);
    };

    reconcile(false);
    window.addEventListener('resize', onViewportChange);
    window.visualViewport?.addEventListener('resize', onViewportChange);
    window.visualViewport?.addEventListener('scroll', onViewportChange);

    if (!isNativePlatform()) {
      return () => {
        if (pendingRaf !== null) {
          cancelAnimationFrame(pendingRaf);
          pendingRaf = null;
        }
        window.removeEventListener('resize', onViewportChange);
        window.visualViewport?.removeEventListener('resize', onViewportChange);
        window.visualViewport?.removeEventListener('scroll', onViewportChange);
        applyState(0);
      };
    }

    let active = true;
    const removers: (() => Promise<void>)[] = [];
    const register = async () => {
      try {
        const show = await Keyboard.addListener('keyboardWillShow', (info) => {
          if (!active) return;
          nativeKeyboardOpen = true;
          nativeKeyboardHeight = info.keyboardHeight;
          scheduleReconcile(false);
        });
        const didShow = await Keyboard.addListener('keyboardDidShow', (info) => {
          if (!active) return;
          nativeKeyboardOpen = true;
          nativeKeyboardHeight = info.keyboardHeight;
          scheduleReconcile(false);
        });
        const hide = await Keyboard.addListener('keyboardWillHide', () => {
          if (!active) return;
          if (pendingRaf !== null) {
            cancelAnimationFrame(pendingRaf);
            pendingRaf = null;
          }
          nativeKeyboardOpen = false;
          nativeKeyboardHeight = 0;
          reconcile(false);
        });
        const didHide = await Keyboard.addListener('keyboardDidHide', () => {
          if (!active) return;
          nativeKeyboardOpen = false;
          nativeKeyboardHeight = 0;
          scheduleReconcile(true);
        });
        if (!active) {
          void Promise.all([show.remove(), didShow.remove(), hide.remove(), didHide.remove()]);
        } else {
          removers.push(
            () => show.remove(),
            () => didShow.remove(),
            () => hide.remove(),
            () => didHide.remove()
          );
        }
      } catch {
        // Fallback to visualViewport only
      }
    };
    void register();

    return () => {
      active = false;
      if (pendingRaf !== null) {
        cancelAnimationFrame(pendingRaf);
        pendingRaf = null;
      }
      window.removeEventListener('resize', onViewportChange);
      window.visualViewport?.removeEventListener('resize', onViewportChange);
      window.visualViewport?.removeEventListener('scroll', onViewportChange);
      for (const rm of removers) void rm();
      applyState(0);
    };
  },
};
