import { App } from '@capacitor/app';
import { Haptics, ImpactStyle } from '@capacitor/haptics';
import { Keyboard } from '@capacitor/keyboard';
import { StatusBar, Style } from '@capacitor/status-bar';
import { isMyGoPlatform, mygoBridge } from './mygo';
import { isNativePlatform } from './platform';

function shouldUseCapacitorLifecycle(): boolean {
  return !isMyGoPlatform() && isNativePlatform();
}

export function computeResidualKeyboardInset(params: {
  baselineHeight: number;
  currentInnerHeight: number;
  visualViewportDiff: number;
  nativeKeyboardHeight: number;
}): number {
  const shrunk = Math.max(0, params.baselineHeight - params.currentInnerHeight);
  let nativeResidual = Math.max(0, params.nativeKeyboardHeight - shrunk);
  // Android adjustResize shrinks WebView to the IME top while WindowInsetsCompat.Type.ime()
  // includes the system navigation/gesture bar (~24-64dp); drop that bar-only remainder.
  if (shrunk >= 120 && nativeResidual <= 64 && params.visualViewportDiff <= 60) {
    nativeResidual = 0;
  }
  return Math.max(params.visualViewportDiff, nativeResidual);
}

function watchNativeAppState(callback: (active: boolean) => void): () => void {
  let listening = true;
  let remove: (() => Promise<void>) | undefined;
  void App.addListener('appStateChange', ({ isActive }) => {
    if (listening) callback(isActive);
  }).then((handle) => {
    if (listening) remove = () => handle.remove();
    else void handle.remove();
  }).catch(() => { /* visibilitychange still works */ });
  return () => {
    listening = false;
    void remove?.();
  };
}

export const lifecycle = {
  onInteractionInterrupted(callback: () => void): () => void {
    const onVisibility = () => { if (document.hidden) callback(); };
    window.addEventListener('blur', callback);
    document.addEventListener('visibilitychange', onVisibility);
    const stopNative = shouldUseCapacitorLifecycle() ? watchNativeAppState((active) => { if (!active) callback(); }) : undefined;
    return () => {
      window.removeEventListener('blur', callback);
      document.removeEventListener('visibilitychange', onVisibility);
      stopNative?.();
    };
  },

  onForegroundResume(callback: () => void): () => void {
    if (isMyGoPlatform()) {
      const offMyGo = mygoBridge.onEvent('mobile:app-resume', () => callback());
      const onVisibilityChange = () => {
        if (document.visibilityState === 'visible') {
          callback();
        }
      };
      document.addEventListener('visibilitychange', onVisibilityChange);
      return () => {
        offMyGo();
        document.removeEventListener('visibilitychange', onVisibilityChange);
      };
    }
    if (shouldUseCapacitorLifecycle()) return watchNativeAppState((active) => { if (active) callback(); });

    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        callback();
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => document.removeEventListener('visibilitychange', onVisibilityChange);
  },

  onBackButton(callback: () => void): () => void {
    if (!shouldUseCapacitorLifecycle()) {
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
    if (!shouldUseCapacitorLifecycle()) return;
    void App.exitApp();
  },

  impactLight(): void {
    if (isMyGoPlatform()) {
      mygoBridge.impactLight();
      return;
    }
    if (!shouldUseCapacitorLifecycle()) return;
    void Haptics.impact({ style: ImpactStyle.Light }).catch(() => {});
  },

  impactSuccess(): void {
    if (isMyGoPlatform()) {
      mygoBridge.impactSuccess();
      return;
    }
    if (!shouldUseCapacitorLifecycle()) return;
    void Haptics.impact({ style: ImpactStyle.Light }).catch(() => {});
  },

  impactError(): void {
    if (isMyGoPlatform()) {
      mygoBridge.impactError();
      return;
    }
  },

  async syncStatusBar(theme: 'light' | 'dark'): Promise<void> {
    if (isMyGoPlatform()) {
      mygoBridge.setStatusBar(theme);
      return;
    }
    if (!shouldUseCapacitorLifecycle()) return;
    try {
      await StatusBar.setStyle({ style: theme === 'dark' ? Style.Dark : Style.Light });
      await StatusBar.setBackgroundColor({
        color: theme === 'dark' ? '#1f1f1f' : '#ffffff',
      });
    } catch {
      // Ignore on unsupported platforms
    }
  },

  bindKeyboardInset(): () => void {
    const applyState = (px: number, open?: boolean, topPx = 0) => {
      if (typeof document === 'undefined') return;
      document.documentElement.style.setProperty('--kb-inset', `${Math.max(0, Math.round(px))}px`);
      document.documentElement.style.setProperty('--kb-top', `${Math.max(0, Math.round(topPx))}px`);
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
    let resumeTimer: ReturnType<typeof setTimeout> | undefined;
    let hideTimer: ReturnType<typeof setTimeout> | undefined;
    let nativeActive = true;
    let suspended = document.hidden;
    const cancelFrame = () => {
      if (pendingRaf !== null) cancelAnimationFrame(pendingRaf);
      pendingRaf = null;
    };
    const cancelResumeCheck = () => {
      clearTimeout(resumeTimer);
      resumeTimer = undefined;
    };
    const cancelHideRecheck = () => {
      clearTimeout(hideTimer);
      hideTimer = undefined;
    };

    const reconcile = (allowBaselineShrink = false) => {
      if (suspended) return;
      const vv = window.visualViewport;
      const vvOffsetTop = vv ? Math.max(0, vv.offsetTop) : 0;
      const vvDiff = vv ? Math.max(0, window.innerHeight - vv.height - vvOffsetTop) : 0;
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
      const topPx = isOpen && vvOffsetTop > 0 ? vvOffsetTop : 0;

      applyState(inset, isOpen, topPx);
    };

    const scheduleReconcile = (allowBaselineShrink = false) => {
      cancelFrame();
      pendingRaf = requestAnimationFrame(() => {
        pendingRaf = null;
        reconcile(allowBaselineShrink);
      });
    };

    const onViewportChange = () => reconcile(false);
    const onVisibilityChange = () => {
      // Both sources may report one transition; resume only after neither says background.
      const next = !nativeActive || document.hidden;
      if (next === suspended) return;
      suspended = next;
      if (suspended) {
        cancelFrame();
        cancelResumeCheck();
        cancelHideRecheck();
        nativeKeyboardOpen = false;
        nativeKeyboardHeight = 0;
        applyState(0, false, 0);
      } else {
        reconcile(false);
        resumeTimer = setTimeout(() => {
          resumeTimer = undefined;
          reconcile(true);
        }, 200);
      }
    };

    reconcile(false);
    window.addEventListener('resize', onViewportChange);
    window.visualViewport?.addEventListener('resize', onViewportChange);
    window.visualViewport?.addEventListener('scroll', onViewportChange);
    document.addEventListener('visibilitychange', onVisibilityChange);

    let listening = true;
    const native = shouldUseCapacitorLifecycle();
    const stopNative = native ? watchNativeAppState((active) => {
      nativeActive = active;
      onVisibilityChange();
    }) : undefined;
    const removers: (() => Promise<void>)[] = [];
    const register = (listener: Promise<{ remove: () => Promise<void> }>) => {
      void listener.then((handle) => {
        if (listening) removers.push(() => handle.remove());
        else void handle.remove();
      }).catch(() => { /* use visualViewport when unavailable */ });
    };
    if (native) {
      const onShow = ({ keyboardHeight }: { keyboardHeight: number }) => {
        if (!listening || suspended) return;
        cancelResumeCheck();
        cancelHideRecheck();
        nativeKeyboardOpen = true;
        nativeKeyboardHeight = keyboardHeight;
        scheduleReconcile();
      };
      register(Keyboard.addListener('keyboardWillShow', onShow));
      register(Keyboard.addListener('keyboardDidShow', onShow));
      register(Keyboard.addListener('keyboardWillHide', () => {
        if (!listening || suspended) return;
        cancelFrame();
        cancelHideRecheck();
        nativeKeyboardOpen = false;
        nativeKeyboardHeight = 0;
        reconcile(false);
      }));
      register(Keyboard.addListener('keyboardDidHide', () => {
        if (!listening || suspended) return;
        cancelHideRecheck();
        nativeKeyboardOpen = false;
        nativeKeyboardHeight = 0;
        scheduleReconcile(false);
        hideTimer = setTimeout(() => {
          hideTimer = undefined;
          if (listening && !suspended && !nativeKeyboardOpen) {
            reconcile(true);
          }
        }, 250);
      }));
    }

    return () => {
      listening = false;
      stopNative?.();
      cancelFrame();
      cancelResumeCheck();
      cancelHideRecheck();
      window.removeEventListener('resize', onViewportChange);
      window.visualViewport?.removeEventListener('resize', onViewportChange);
      window.visualViewport?.removeEventListener('scroll', onViewportChange);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      for (const rm of removers) void rm();
      applyState(0);
    };
  },
};
