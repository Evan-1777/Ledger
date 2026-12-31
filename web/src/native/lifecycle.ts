import { isMyGoPlatform, mygoBridge } from './mygo';
import type { OverlayScrimMode } from './mygo';

export const lifecycle = {
  onInteractionInterrupted(callback: () => void): () => void {
    const onVisibility = () => {
      if (document.hidden) callback();
    };
    window.addEventListener('blur', callback);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('blur', callback);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  },

  onForegroundResume(callback: () => void): () => void {
    const offMyGo = isMyGoPlatform()
      ? mygoBridge.onEvent('mobile:app-resume', () => callback())
      : undefined;
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        callback();
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      offMyGo?.();
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  },

  impactLight(): void {
    if (isMyGoPlatform()) mygoBridge.impactLight();
  },

  impactSuccess(): void {
    if (isMyGoPlatform()) mygoBridge.impactSuccess();
  },

  impactError(): void {
    if (isMyGoPlatform()) mygoBridge.impactError();
  },

  async syncStatusBar(theme: 'light' | 'dark', scrim: OverlayScrimMode = 'none'): Promise<void> {
    if (isMyGoPlatform()) mygoBridge.setStatusBar(theme, scrim);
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

    let suspended = document.hidden;
    let resumeTimer: ReturnType<typeof setTimeout> | undefined;

    const reconcile = () => {
      if (suspended) return;
      const vv = window.visualViewport;
      const vvOffsetTop = vv ? Math.max(0, vv.offsetTop) : 0;
      const vvDiff = vv ? Math.max(0, window.innerHeight - vv.height - vvOffsetTop) : 0;
      const isOpen = vvDiff > 60;
      applyState(isOpen ? vvDiff : 0, isOpen, isOpen && vvOffsetTop > 0 ? vvOffsetTop : 0);
    };

    const onVisibilityChange = () => {
      suspended = document.hidden;
      clearTimeout(resumeTimer);
      resumeTimer = undefined;
      if (suspended) {
        applyState(0, false, 0);
      } else {
        reconcile();
        resumeTimer = setTimeout(() => {
          resumeTimer = undefined;
          reconcile();
        }, 200);
      }
    };

    reconcile();
    window.addEventListener('resize', reconcile);
    window.visualViewport?.addEventListener('resize', reconcile);
    window.visualViewport?.addEventListener('scroll', reconcile);
    document.addEventListener('visibilitychange', onVisibilityChange);

    return () => {
      clearTimeout(resumeTimer);
      window.removeEventListener('resize', reconcile);
      window.visualViewport?.removeEventListener('resize', reconcile);
      window.visualViewport?.removeEventListener('scroll', reconcile);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      applyState(0);
    };
  },
};
