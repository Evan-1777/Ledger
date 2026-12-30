import {
  Activity,
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type { FC, ReactNode, RefObject } from 'react';
import {
  ChartNoAxesColumn,
  Plus,
  Repeat2,
  Settings2,
  TextAlignStart,
  Wallet,
} from 'lucide-react';
import { Button } from '../ui';
import type { Transaction, TransactionQuery } from '../lib/api';
import { lifecycle } from '../native/lifecycle';
import { useLedger } from '../state/LedgerContext';
import { useOverlayStack } from './OverlayStack';
import { ToastContainer } from './Toast';

export type MainTab = 'stream' | 'stats' | 'subscriptions' | 'assets';
export type NavTab = MainTab | 'settings';

export type RecordSheetIntent =
  | {
      mode: 'create';
      presetType?: 'expense' | 'income' | 'transfer' | 'repayment';
      presetPaymentMethodId?: number;
      presetSourcePaymentMethodId?: number;
    }
  | { mode: 'edit'; transaction: Transaction }
  | { mode: 'duplicate'; transaction: Transaction };

export interface AppShellContextValue {
  activeTab: NavTab;
  mainTab: MainTab;
  settingsOpen: boolean;
  setActiveTab: (tab: NavTab) => void;
  openSettings: (trigger?: HTMLElement | null) => void;
  closeSettings: () => void;
  scrolled: boolean;
  scrollContainerRef: RefObject<HTMLDivElement | null>;
  recordSheetOpen: boolean;
  recordIntent: RecordSheetIntent | null;
  openCreateRecord: (preset?: {
    type?: 'expense' | 'income' | 'transfer' | 'repayment';
    paymentMethodId?: number;
    sourcePaymentMethodId?: number;
  }) => void;
  openEditRecord: (tx: Transaction) => void;
  openDuplicateRecord: (tx: Transaction) => void;
  closeRecordSheet: () => void;
  jumpToStream: (query: TransactionQuery) => void;
  fabHidden: boolean;
  setFabHidden: (hidden: boolean) => void;
}

const AppShellContext = createContext<AppShellContextValue | null>(null);

const DOCK_ITEMS: ReadonlyArray<{
  id: MainTab | 'entry';
  label: string;
  Icon: typeof TextAlignStart;
}> = [
  { id: 'stream', label: '流水', Icon: TextAlignStart },
  { id: 'stats', label: '统计', Icon: ChartNoAxesColumn },
  { id: 'entry', label: '记一笔', Icon: Plus },
  { id: 'subscriptions', label: '订阅', Icon: Repeat2 },
  { id: 'assets', label: '资产', Icon: Wallet },
];

export const AppShell: FC<{
  renderPage: (tab: NavTab) => ReactNode;
  renderRecordHost: () => ReactNode;
}> = ({ renderPage, renderRecordHost }) => {
  const { toasts, dismissToast, setTransactionQuery, refreshExchangeRate } = useLedger();
  const overlayStack = useOverlayStack();

  const [mainTab, setMainTabState] = useState<MainTab>('stream');
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const [recordIntent, setRecordIntent] = useState<RecordSheetIntent | null>(null);
  const [fabHidden, setFabHidden] = useState(false);

  const scrollRef = useRef<HTMLDivElement>(null);
  const savedScrollTopRef = useRef(0);
  const settingsTriggerRef = useRef<HTMLElement | null>(null);
  const wasSettingsOpenRef = useRef(false);
  const ignoringPopRef = useRef(false);
  const pushedSettingsHistoryRef = useRef(false);

  const activeTab: NavTab = settingsOpen ? 'settings' : mainTab;

  const openSettings = useCallback((trigger?: HTMLElement | null) => {
    lifecycle.impactLight();
    savedScrollTopRef.current = scrollRef.current?.scrollTop ?? 0;
    const activeEl =
      trigger ??
      (document.activeElement instanceof HTMLElement ? document.activeElement : null);
    settingsTriggerRef.current = activeEl;
    if (typeof window !== 'undefined' && !window.history.state?.ledgerSettings) {
      try {
        window.history.pushState({ ledgerSettings: true }, '');
        pushedSettingsHistoryRef.current = true;
      } catch {
        pushedSettingsHistoryRef.current = false;
      }
    }
    setSettingsOpen(true);
  }, []);

  const closeSettings = useCallback(() => {
    lifecycle.impactLight();
    setSettingsOpen(false);
    if (
      typeof window !== 'undefined' &&
      pushedSettingsHistoryRef.current &&
      window.history.state?.ledgerSettings
    ) {
      pushedSettingsHistoryRef.current = false;
      ignoringPopRef.current = true;
      try {
        window.history.back();
      } catch {
        ignoringPopRef.current = false;
      }
    }
  }, []);

  const setActiveTab = useCallback(
    (next: NavTab) => {
      if (next === 'settings') {
        openSettings();
        return;
      }
      if (settingsOpen) {
        closeSettings();
      }
      setMainTabState((prev) => {
        if (prev === next) {
          scrollRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
          return prev;
        }
        lifecycle.impactLight();
        return next;
      });
    },
    [settingsOpen, openSettings, closeSettings]
  );

  // Restore scroll position & triggering button focus when returning from Settings
  useLayoutEffect(() => {
    const wasOpen = wasSettingsOpenRef.current;
    wasSettingsOpenRef.current = settingsOpen;
    if (wasOpen && !settingsOpen) {
      const el = scrollRef.current;
      if (el) {
        el.scrollTop = savedScrollTopRef.current;
        setScrolled(savedScrollTopRef.current > 8);
      }
      const trigger = settingsTriggerRef.current;
      if (trigger?.isConnected) {
        trigger.focus({ preventScroll: true });
      }
    }
  }, [settingsOpen]);

  // Reset scroll position when switching between primary tabs
  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = 0;
    savedScrollTopRef.current = 0;
    setScrolled(false);
    setFabHidden(false);
  }, [mainTab]);

  // Browser popstate back button closes child overlays or returns from Settings
  const settingsOpenRef = useRef(settingsOpen);
  settingsOpenRef.current = settingsOpen;
  useEffect(() => {
    const onPopState = () => {
      if (ignoringPopRef.current) {
        ignoringPopRef.current = false;
        return;
      }
      pushedSettingsHistoryRef.current = false;
      if (overlayStack?.dismissTop()) {
        if (settingsOpenRef.current) {
          try {
            window.history.pushState({ ledgerSettings: true }, '');
            pushedSettingsHistoryRef.current = true;
          } catch {
            // Ignore history push failure
          }
        }
        return;
      }
      if (settingsOpenRef.current) {
        setSettingsOpen(false);
      }
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, [overlayStack]);

  // Bind mobile virtual keyboard inset & foreground exchange rate refresh
  useEffect(() => {
    const stopKb = lifecycle.bindKeyboardInset();
    const stopResume = lifecycle.onForegroundResume(() => {
      void refreshExchangeRate();
    });
    return () => {
      stopKb();
      stopResume();
    };
  }, [refreshExchangeRate]);

  // Hardware / gesture back button arbitration: overlays -> settings -> stream -> exit
  const mainTabRef = useRef(mainTab);
  mainTabRef.current = mainTab;
  useEffect(() => {
    return lifecycle.onBackButton(() => {
      if (overlayStack?.dismissTop()) return;
      if (settingsOpenRef.current) {
        closeSettings();
        return;
      }
      if (mainTabRef.current !== 'stream') {
        setMainTabState('stream');
        return;
      }
      lifecycle.exitApp();
    });
  }, [overlayStack, closeSettings]);

  const openCreateRecord = useCallback(
    (preset?: {
      type?: 'expense' | 'income' | 'transfer' | 'repayment';
      paymentMethodId?: number;
      sourcePaymentMethodId?: number;
    }) => {
      lifecycle.impactLight();
      setRecordIntent({
        mode: 'create',
        presetType: preset?.type,
        presetPaymentMethodId: preset?.paymentMethodId,
        presetSourcePaymentMethodId: preset?.sourcePaymentMethodId,
      });
    },
    []
  );

  const openEditRecord = useCallback((transaction: Transaction) => {
    lifecycle.impactLight();
    setRecordIntent({ mode: 'edit', transaction });
  }, []);

  const openDuplicateRecord = useCallback((transaction: Transaction) => {
    lifecycle.impactLight();
    setRecordIntent({ mode: 'duplicate', transaction });
  }, []);

  const closeRecordSheet = useCallback(() => {
    setRecordIntent(null);
  }, []);

  const jumpToStream = useCallback(
    (query: TransactionQuery) => {
      if (settingsOpenRef.current) {
        closeSettings();
      }
      setTransactionQuery(query);
      setMainTabState('stream');
    },
    [setTransactionQuery, closeSettings]
  );

  // Silent keyboard shortcut 'n' for quick record when not typing (never displayed in UI)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || e.key.toLowerCase() !== 'n') return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      if (overlayStack?.hasOpenOverlay() || settingsOpenRef.current) return;
      e.preventDefault();
      openCreateRecord();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [openCreateRecord, overlayStack]);

  const ctxValue = useMemo<AppShellContextValue>(
    () => ({
      activeTab,
      mainTab,
      settingsOpen,
      setActiveTab,
      openSettings,
      closeSettings,
      scrolled,
      scrollContainerRef: scrollRef,
      recordSheetOpen: recordIntent !== null,
      recordIntent,
      openCreateRecord,
      openEditRecord,
      openDuplicateRecord,
      closeRecordSheet,
      jumpToStream,
      fabHidden,
      setFabHidden,
    }),
    [
      activeTab,
      mainTab,
      settingsOpen,
      setActiveTab,
      openSettings,
      closeSettings,
      scrolled,
      recordIntent,
      openCreateRecord,
      openEditRecord,
      openDuplicateRecord,
      closeRecordSheet,
      jumpToStream,
      fabHidden,
    ]
  );

  return (
    <AppShellContext.Provider value={ctxValue}>
      <div className="mobile-stage">
        <div className="mobile-frame ld-app" data-testid="mobile-app-frame">
          <ToastContainer toasts={toasts} onDismiss={dismissToast} />

          {settingsOpen && (
            <div className="ld-settings-host" data-testid="settings-page-host">
              {renderPage('settings')}
            </div>
          )}

          <Activity mode={settingsOpen ? 'hidden' : 'visible'}>
            <div
              ref={scrollRef}
              className="mobile-scroll-viewport ld-main-scroll no-scrollbar"
              onScroll={(e) => {
                const next = e.currentTarget.scrollTop > 8;
                if (next !== scrolled) setScrolled(next);
              }}
            >
              <main aria-label="主内容区" className="min-h-full">
                {renderPage(mainTab)}
              </main>
            </div>

            <nav aria-label="主导航" className="ld-dock">
              {DOCK_ITEMS.map(({ id, label, Icon }) => {
                const isEntry = id === 'entry';
                const active = !isEntry && mainTab === id;
                return (
                  <Button
                    key={id}
                    variant={isEntry ? 'solid' : 'ghost'}
                    aria-label={label}
                    aria-current={active ? 'page' : undefined}
                    onClick={() => {
                      if (isEntry) {
                        openCreateRecord();
                      } else {
                        setActiveTab(id);
                      }
                    }}
                  >
                    <Icon aria-hidden="true" />
                    {!isEntry && label}
                  </Button>
                );
              })}
            </nav>
          </Activity>

          {renderRecordHost()}
        </div>
      </div>
    </AppShellContext.Provider>
  );
};

export function useAppShell(): AppShellContextValue {
  const ctx = useContext(AppShellContext);
  if (!ctx) {
    throw new Error('useAppShell must be used within AppShell');
  }
  return ctx;
}

export const SettingsTriggerButton: FC = () => {
  const { openSettings } = useAppShell();
  return (
    <Button
      variant="ghost"
      iconOnly
      aria-label="设置"
      onClick={(e) => openSettings(e.currentTarget)}
    >
      <Settings2 aria-hidden="true" />
    </Button>
  );
};
