import { App } from '@capacitor/app';
import { Keyboard } from '@capacitor/keyboard';
import { StatusBar, Style } from '@capacitor/status-bar';
import { isNativePlatform } from './platform';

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
    const setInset = (px: number) => {
      if (typeof document !== 'undefined') {
        document.documentElement.style.setProperty('--kb-inset', `${Math.max(0, Math.round(px))}px`);
      }
    };

    const onViewportResize = () => {
      const vv = window.visualViewport;
      if (!vv) return;
      const diff = window.innerHeight - vv.height - vv.offsetTop;
      setInset(diff > 60 ? diff : 0);
    };

    window.visualViewport?.addEventListener('resize', onViewportResize);

    if (!isNativePlatform()) {
      return () => {
        window.visualViewport?.removeEventListener('resize', onViewportResize);
        setInset(0);
      };
    }

    let active = true;
    const removers: (() => Promise<void>)[] = [];
    const register = async () => {
      try {
        const show = await Keyboard.addListener('keyboardWillShow', (info) => {
          if (active) setInset(info.keyboardHeight);
        });
        const didShow = await Keyboard.addListener('keyboardDidShow', (info) => {
          if (active) setInset(info.keyboardHeight);
        });
        const hide = await Keyboard.addListener('keyboardWillHide', () => {
          if (active) setInset(0);
        });
        const didHide = await Keyboard.addListener('keyboardDidHide', () => {
          if (active) setInset(0);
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
      window.visualViewport?.removeEventListener('resize', onViewportResize);
      for (const rm of removers) void rm();
      setInset(0);
    };
  },
};
