import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type { FC, ReactNode } from 'react';
import { BarChart3, List, Plus, Repeat, Settings, Wallet } from 'lucide-react';
import type { Transaction, TransactionQuery } from '../lib/api';
import { lifecycle } from '../native/lifecycle';
import { useLedger } from '../state/LedgerContext';
import { useOverlayStack } from './OverlayStack';
import { ToastContainer } from './Toast';

export type NavTab = 'stream' | 'stats' | 'subscriptions' | 'assets' | 'settings';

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
  setActiveTab: (tab: NavTab) => void;
  scrolled: boolean;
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

const NAV_ITEMS: ReadonlyArray<{
  id: NavTab;
  label: string;
  Icon: typeof List;
}> = [
  { id: 'stream', label: '流水', Icon: List },
  { id: 'stats', label: '统计', Icon: BarChart3 },
  { id: 'subscriptions', label: '订阅', Icon: Repeat },
  { id: 'assets', label: '资产', Icon: Wallet },
  { id: 'settings', label: '设置', Icon: Settings },
];

export const AppShell: FC<{
  renderPage: (tab: NavTab) => ReactNode;
  renderRecordHost: () => ReactNode;
}> = ({ renderPage, renderRecordHost }) => {
  const { toasts, dismissToast, setTransactionQuery, refreshExchangeRate } = useLedger();
  const overlayStack = useOverlayStack();

  const [activeTab, setActiveTabState] = useState<NavTab>('stream');
  const [scrolled, setScrolled] = useState(false);
  const [recordIntent, setRecordIntent] = useState<RecordSheetIntent | null>(null);
  const [fabHidden, setFabHidden] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);

  const setActiveTab = useCallback((next: NavTab) => {
    setActiveTabState((prev) => {
      if (prev === next) {
        scrollRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
        return prev;
      }
      lifecycle.impactLight();
      return next;
    });
  }, []);

  // Reset scroll position when switching tabs
  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = 0;
    setScrolled(false);
    setFabHidden(false);
  }, [activeTab]);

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

  // Hardware / gesture back button arbitration: overlays -> return to stream -> exit
  const activeTabRef = useRef(activeTab);
  activeTabRef.current = activeTab;
  useEffect(() => {
    return lifecycle.onBackButton(() => {
      if (overlayStack?.dismissTop()) return;
      if (activeTabRef.current !== 'stream') {
        setActiveTabState('stream');
        return;
      }
      lifecycle.exitApp();
    });
  }, [overlayStack]);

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
      setTransactionQuery(query);
      setActiveTabState('stream');
    },
    [setTransactionQuery]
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
      if (overlayStack?.hasOpenOverlay()) return;
      e.preventDefault();
      openCreateRecord();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [openCreateRecord, overlayStack]);

  const ctxValue = useMemo<AppShellContextValue>(
    () => ({
      activeTab,
      setActiveTab,
      scrolled,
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
      setActiveTab,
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

  const showFab = activeTab === 'stream' && !fabHidden && recordIntent === null;

  return (
    <AppShellContext.Provider value={ctxValue}>
      <div className="mobile-stage">
        <div className="mobile-frame" data-testid="mobile-app-frame">
          <ToastContainer toasts={toasts} onDismiss={dismissToast} />

          <div
            ref={scrollRef}
            className="mobile-scroll-viewport"
            onScroll={(e) => {
              const next = e.currentTarget.scrollTop > 8;
              if (next !== scrolled) setScrolled(next);
            }}
          >
            <main aria-label="主内容区" className="min-h-full">
              {renderPage(activeTab)}
            </main>
          </div>

          {showFab && (
            <button
              type="button"
              aria-label="记一笔"
              className="mobile-fab"
              onClick={() => openCreateRecord()}
            >
              <Plus size={22} strokeWidth={2} aria-hidden="true" />
            </button>
          )}

          <div className="mobile-dock-wrap">
            <nav aria-label="主导航" className="mobile-dock">
              {NAV_ITEMS.map(({ id, label, Icon }) => {
                const active = activeTab === id;
                return (
                  <button
                    key={id}
                    type="button"
                    aria-current={active ? 'page' : undefined}
                    className="mobile-dock__btn"
                    onClick={() => setActiveTab(id)}
                  >
                    <Icon size={19} strokeWidth={active ? 2 : 1.65} aria-hidden="true" />
                    <span>{label}</span>
                  </button>
                );
              })}
            </nav>
          </div>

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
