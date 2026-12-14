import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type { FC, ReactNode, RefObject } from 'react';
import type { Transaction, TransactionQuery } from '../lib/api';
import type { RecordType } from '../pages/recordRules';
import { lifecycle } from '../native/lifecycle';
import { isNativePlatform } from '../native/platform';
import { useLedger } from '../state/LedgerContext';
import { usePreferences } from '../state/PreferencesContext';
import type { ThemeMode } from '../state/PreferencesContext';
import { useSession } from '../state/SessionContext';
import { useOverlayStack } from './OverlayStack';
import { Toast } from './Toast';
import { ConfirmDialog } from './primitives';
import {
  AssetsIcon,
  BrandIcon,
  LogOutIcon,
  MonitorIcon,
  MoonIcon,
  PlusIcon,
  ServerIcon,
  SettingsIcon,
  SidebarIcon,
  StatsIcon,
  StreamIcon,
  SubscriptionIcon,
  SunIcon,
} from './Icons';

export type NavTab = 'stream' | 'stats' | 'subscriptions' | 'assets' | 'settings';
export type SettingsSection = 'categories' | 'channels' | 'connection';

export interface RecordDraft {
  type: RecordType;
  amount: string;
  fee: string;
  feeExpanded?: boolean;
  description: string;
  categoryId: number | null;
  tagId: number | null;
  paymentMethodId: number | null;
  sourcePaymentMethodId: number | null;
  transactedAt: string;
}

export interface AppShellContextValue {
  activeTab: NavTab;
  setActiveTab: (tab: NavTab) => void;
  settingsSection: SettingsSection;
  navigateToSettings: (
    section: SettingsSection,
    opts?: { preserveDraft?: RecordDraft | null }
  ) => void;
  navigateToStreamWithFilter: (partialQuery: Partial<TransactionQuery>) => void;

  // Record sheet & draft host
  recordSheetOpen: boolean;
  editingTransaction: Transaction | null;
  recordDraft: RecordDraft | null;
  returnToRecord: boolean;
  openNewRecord: (initialDraft?: Partial<RecordDraft>) => void;
  openEditRecord: (tx: Transaction) => void;
  closeRecordSheet: () => void;
  saveRecordDraft: (draft: RecordDraft | null) => void;
  clearRecordDraft: () => void;
  resumeRecordFromSettings: () => void;

  // Stream search focus ref for desktop '/' shortcut
  streamSearchInputRef: RefObject<HTMLInputElement | null>;
}

const AppShellContext = createContext<AppShellContextValue | null>(null);

const SIDEBAR_COLLAPSED_KEY = 'ledger_sidebar_collapsed';

function readInitialSidebarCollapsed(): boolean {
  try {
    return window.localStorage.getItem(SIDEBAR_COLLAPSED_KEY) === '1';
  } catch {
    return false;
  }
}

function isEditableElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  return target.isContentEditable;
}

const NAV_ITEMS: ReadonlyArray<{
  key: NavTab;
  label: string;
  renderIcon: (filled: boolean) => ReactNode;
}> = [
  { key: 'stream', label: '流水', renderIcon: (f) => <StreamIcon size={21} filled={f} /> },
  { key: 'stats', label: '统计', renderIcon: (f) => <StatsIcon size={21} filled={f} /> },
  { key: 'subscriptions', label: '订阅', renderIcon: (f) => <SubscriptionIcon size={21} filled={f} /> },
  { key: 'assets', label: '资产', renderIcon: (f) => <AssetsIcon size={21} filled={f} /> },
  { key: 'settings', label: '设置', renderIcon: (f) => <SettingsIcon size={21} filled={f} /> },
];

const THEME_OPTIONS: ReadonlyArray<{ mode: ThemeMode; label: string; icon: ReactNode }> = [
  { mode: 'system', label: '跟随系统', icon: <MonitorIcon size={15} /> },
  { mode: 'light', label: '浅色', icon: <SunIcon size={15} /> },
  { mode: 'dark', label: '深色', icon: <MoonIcon size={15} /> },
];

export interface AppShellProps {
  renderPage: (tab: NavTab) => ReactNode;
  renderRecordHost?: () => ReactNode;
}

export const AppShell: FC<AppShellProps> = ({ renderPage, renderRecordHost }) => {
  const { serverUrl, logout } = useSession();
  const { themeMode, setThemeMode } = usePreferences();
  const { setTransactionQuery, refreshExchangeRate, toasts, dismissToast } = useLedger();
  const overlayStack = useOverlayStack();
  const native = isNativePlatform();

  const [activeTab, setActiveTabState] = useState<NavTab>('stream');
  const [settingsSection, setSettingsSection] = useState<SettingsSection>('categories');
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(readInitialSidebarCollapsed);
  const [logoutConfirmOpen, setLogoutConfirmOpen] = useState(false);
  const [scrolled, setScrolled] = useState(false);

  // Unified record sheet & draft state
  const [recordSheetOpen, setRecordSheetOpen] = useState(false);
  const [editingTransaction, setEditingTransaction] = useState<Transaction | null>(null);
  const [recordDraft, setRecordDraft] = useState<RecordDraft | null>(null);
  const [returnToRecord, setReturnToRecord] = useState(false);

  const streamSearchInputRef = useRef<HTMLInputElement | null>(null);
  const activeTabRef = useRef<NavTab>(activeTab);
  activeTabRef.current = activeTab;

  // Topbar glass state follows window scroll > 36px (§3.3)
  useEffect(() => {
    const sync = () => setScrolled(window.scrollY > 36);
    sync();
    window.addEventListener('scroll', sync, { passive: true });
    return () => window.removeEventListener('scroll', sync);
  }, []);

  useEffect(() => {
    try {
      window.scrollTo(0, 0);
    } catch {
      // Ignore environments without scroll support
    }
    setScrolled(false);
  }, [activeTab]);

  const toggleSidebar = useCallback(() => {
    setSidebarCollapsed((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(SIDEBAR_COLLAPSED_KEY, next ? '1' : '0');
      } catch {
        // Ignore storage errors
      }
      return next;
    });
  }, []);

  const setActiveTab = useCallback((tab: NavTab) => {
    if (tab === 'settings') {
      setSettingsSection('categories');
    }
    lifecycle.impactLight();
    setActiveTabState(tab);
  }, []);

  const navigateToSettings = useCallback(
    (section: SettingsSection, opts?: { preserveDraft?: RecordDraft | null }) => {
      if (opts?.preserveDraft !== undefined) {
        setRecordDraft(opts.preserveDraft);
        setReturnToRecord(true);
        setRecordSheetOpen(false);
        setEditingTransaction(null);
      }
      setSettingsSection(section);
      setActiveTabState('settings');
    },
    []
  );

  const navigateToStreamWithFilter = useCallback(
    (partialQuery: Partial<TransactionQuery>) => {
      setTransactionQuery({ ...partialQuery });
      setActiveTabState('stream');
    },
    [setTransactionQuery]
  );

  const openNewRecord = useCallback((initialDraft?: Partial<RecordDraft>) => {
    setEditingTransaction(null);
    if (initialDraft) {
      setRecordDraft((prev) => ({
        type: initialDraft.type ?? prev?.type ?? 'expense',
        amount: initialDraft.amount ?? prev?.amount ?? '',
        fee: initialDraft.fee ?? prev?.fee ?? '',
        feeExpanded: initialDraft.feeExpanded ?? prev?.feeExpanded ?? false,
        description: initialDraft.description ?? prev?.description ?? '',
        categoryId: initialDraft.categoryId ?? prev?.categoryId ?? null,
        tagId: initialDraft.tagId ?? prev?.tagId ?? null,
        paymentMethodId: initialDraft.paymentMethodId ?? prev?.paymentMethodId ?? null,
        sourcePaymentMethodId:
          initialDraft.sourcePaymentMethodId ?? prev?.sourcePaymentMethodId ?? null,
        transactedAt: initialDraft.transactedAt ?? prev?.transactedAt ?? '',
      }));
    }
    setRecordSheetOpen(true);
  }, []);

  const openEditRecord = useCallback((tx: Transaction) => {
    setEditingTransaction(tx);
    setRecordSheetOpen(true);
  }, []);

  const saveRecordDraft = useCallback((draft: RecordDraft | null) => {
    setRecordDraft(draft);
  }, []);

  const clearRecordDraft = useCallback(() => {
    setRecordDraft(null);
    setReturnToRecord(false);
  }, []);

  const closeRecordSheet = useCallback(() => {
    clearRecordDraft();
    setRecordSheetOpen(false);
    setEditingTransaction(null);
  }, [clearRecordDraft]);

  useEffect(() => {
    if (activeTab === 'subscriptions' || activeTab === 'settings') void refreshExchangeRate();
  }, [activeTab, refreshExchangeRate]);

  const resumeRecordFromSettings = useCallback(() => {
    setReturnToRecord(false);
    setEditingTransaction(null);
    setRecordSheetOpen(true);
  }, []);

  // Bind native/web keyboard inset CSS variable
  useEffect(() => lifecycle.bindKeyboardInset(), []);

  // Desktop global keyboard shortcuts: 'N' (new record), '/' (focus stream search)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (isEditableElement(e.target)) return;
      if (overlayStack?.hasOpenOverlay()) return;

      if (e.key === 'n' || e.key === 'N') {
        e.preventDefault();
        openNewRecord();
      } else if (e.key === '/' && activeTabRef.current === 'stream') {
        if (streamSearchInputRef.current) {
          e.preventDefault();
          streamSearchInputRef.current.focus();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [overlayStack, openNewRecord]);

  // Android hardware backButton 4-level arbitration:
  // 1. OverlayStack top (ConfirmDialog -> Drawer -> Sheet; locked stays blocked)
  // 2. Non-stream tab -> switch back to 'stream'
  // 3. Stream tab -> exitApp()
  useEffect(() => {
    return lifecycle.onBackButton(() => {
      if (overlayStack?.hasOpenOverlay()) {
        overlayStack.dismissTop();
        return;
      }
      if (activeTabRef.current !== 'stream') {
        setActiveTabState('stream');
        return;
      }
      lifecycle.exitApp();
    });
  }, [overlayStack]);

  const contextValue = useMemo<AppShellContextValue>(
    () => ({
      activeTab,
      setActiveTab,
      settingsSection,
      navigateToSettings,
      navigateToStreamWithFilter,
      recordSheetOpen,
      editingTransaction,
      recordDraft,
      returnToRecord,
      openNewRecord,
      openEditRecord,
      closeRecordSheet,
      saveRecordDraft,
      clearRecordDraft,
      resumeRecordFromSettings,
      streamSearchInputRef,
    }),
    [
      activeTab,
      setActiveTab,
      settingsSection,
      navigateToSettings,
      navigateToStreamWithFilter,
      recordSheetOpen,
      editingTransaction,
      recordDraft,
      returnToRecord,
      openNewRecord,
      openEditRecord,
      closeRecordSheet,
      saveRecordDraft,
      clearRecordDraft,
      resumeRecordFromSettings,
    ]
  );

  const serverHost = useMemo(() => {
    if (!serverUrl) return null;
    try {
      return new URL(serverUrl).host;
    } catch {
      return serverUrl;
    }
  }, [serverUrl]);

  const showMobileFab = activeTab !== 'subscriptions' && activeTab !== 'settings';
  const activeNav = NAV_ITEMS.find((item) => item.key === activeTab) ?? NAV_ITEMS[0];
  const activeIndex = NAV_ITEMS.findIndex((item) => item.key === activeTab);

  return (
    <AppShellContext.Provider value={contextValue}>
      <div className="min-h-dvh flex bg-[var(--bg-canvas)] text-[var(--fg-primary)]">
        {/* Desktop Floating Liquid Glass Sidebar (>=1024px, §4.6) */}
        <aside
          aria-label="主导航"
          className="hidden lg:flex flex-shrink-0 sticky top-0 h-dvh p-3 z-[30]"
        >
          <div
            className={`liquid-glass flex flex-col h-full rounded-[22px] p-[10px] transition-[width] duration-[190ms] ease-[var(--ease-apple)] ${
              sidebarCollapsed ? 'w-[82px]' : 'w-[242px]'
            }`}
          >
            {/* Brand & collapse toggle */}
            <div
              className={`flex items-center px-2 pt-2 pb-3 ${
                sidebarCollapsed ? 'justify-center' : 'justify-between'
              }`}
            >
              {!sidebarCollapsed && (
                <div className="flex items-center gap-2.5 min-w-0">
                  <BrandIcon size={26} />
                  <span className="text-[17px] font-bold tracking-[-0.02em] text-[var(--fg-primary)] truncate">
                    Ledger
                  </span>
                </div>
              )}
              <button
                type="button"
                aria-label={sidebarCollapsed ? '展开侧边栏' : '折叠侧边栏'}
                onClick={toggleSidebar}
                className="w-10 h-10 rounded-[10px] inline-flex items-center justify-center text-[var(--fg-secondary)] hover:text-[var(--fg-primary)] hover:bg-[var(--bg-fill)] transition-colors cursor-pointer"
              >
                <SidebarIcon size={18} />
              </button>
            </div>

            {/* 5 Primary Navigation Items */}
            <nav className="flex-1 flex flex-col gap-1 overflow-y-auto py-1">
              {NAV_ITEMS.map((item) => {
                const active = activeTab === item.key;
                return (
                  <button
                    key={item.key}
                    type="button"
                    aria-current={active ? 'page' : undefined}
                    aria-label={sidebarCollapsed ? item.label : undefined}
                    title={sidebarCollapsed ? item.label : undefined}
                    onClick={() => setActiveTab(item.key)}
                    className={`flex items-center gap-3 h-[44px] rounded-[12px] text-[14.5px] transition-colors duration-[140ms] cursor-pointer ${
                      sidebarCollapsed ? 'justify-center px-0' : 'px-3'
                    } ${
                      active
                        ? 'bg-[var(--accent-soft)] text-[var(--accent-text)] font-semibold'
                        : 'text-[var(--fg-secondary)] hover:text-[var(--fg-primary)] hover:bg-[var(--bg-fill)] font-medium'
                    }`}
                  >
                    <span className="flex shrink-0">{item.renderIcon(active)}</span>
                    {!sidebarCollapsed && <span className="truncate">{item.label}</span>}
                  </button>
                );
              })}
            </nav>

            {/* Bottom utilities: 3-state theme + native server indicator + logout */}
            <div className="pt-2 border-t border-[var(--separator)] flex flex-wrap items-center justify-center gap-2">
              {!sidebarCollapsed ? (
                <>
                  <div
                    role="group"
                    aria-label="外观主题"
                    className="grid grid-cols-3 gap-1 p-1 rounded-[10px] bg-[var(--bg-fill)] flex-1 min-w-[100px]"
                  >
                    {THEME_OPTIONS.map((opt) => {
                      const selected = themeMode === opt.mode;
                      return (
                        <button
                          key={opt.mode}
                          type="button"
                          aria-label={opt.label}
                          aria-pressed={selected}
                          title={opt.label}
                          onClick={() => setThemeMode(opt.mode)}
                          className={`h-8 rounded-[8px] flex items-center justify-center transition-colors cursor-pointer ${
                            selected
                              ? 'bg-[var(--bg-surface)] text-[var(--fg-primary)] shadow-[var(--shadow-card)]'
                              : 'text-[var(--fg-secondary)] hover:text-[var(--fg-primary)]'
                          }`}
                        >
                          {opt.icon}
                        </button>
                      );
                    })}
                  </div>
                  <button
                    type="button"
                    aria-label="退出登录"
                    title="退出登录"
                    onClick={() => setLogoutConfirmOpen(true)}
                    className="w-9 h-9 rounded-[10px] inline-flex items-center justify-center text-[var(--fg-secondary)] hover:text-[var(--tone-expense)] hover:bg-[var(--tone-expense-soft)] transition-colors cursor-pointer"
                  >
                    <LogOutIcon size={17} />
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  aria-label="切换外观主题"
                  onClick={() => {
                    const order: ThemeMode[] = ['system', 'light', 'dark'];
                    const next = order[(order.indexOf(themeMode) + 1) % order.length];
                    setThemeMode(next);
                  }}
                  className="w-10 h-10 mx-auto rounded-[10px] inline-flex items-center justify-center text-[var(--fg-secondary)] hover:text-[var(--fg-primary)] hover:bg-[var(--bg-fill)] transition-colors cursor-pointer"
                >
                  {themeMode === 'dark' ? (
                    <MoonIcon size={17} />
                  ) : themeMode === 'light' ? (
                    <SunIcon size={17} />
                  ) : (
                    <MonitorIcon size={17} />
                  )}
                </button>
              )}

              {native && serverHost && !sidebarCollapsed && (
                <button
                  type="button"
                  onClick={() => navigateToSettings('connection')}
                  className="flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-[12px] text-[var(--fg-secondary)] hover:bg-[var(--bg-fill)] transition-colors cursor-pointer w-full justify-center truncate"
                >
                  <ServerIcon size={14} className="flex-shrink-0" />
                  <span className="truncate">{serverHost}</span>
                </button>
              )}

              {sidebarCollapsed && (
                <button
                  type="button"
                  aria-label="退出登录"
                  title="退出登录"
                  onClick={() => setLogoutConfirmOpen(true)}
                  className="w-10 h-10 mx-auto rounded-[10px] inline-flex items-center justify-center text-[var(--fg-secondary)] hover:text-[var(--tone-expense)] hover:bg-[var(--tone-expense-soft)] transition-colors cursor-pointer"
                >
                  <LogOutIcon size={17} />
                </button>
              )}
            </div>
          </div>
        </aside>

        {/* Main Column: Unified Topbar + Page Body */}
        <div className="flex-1 min-w-0 flex flex-col">
          <header className="shell-topbar" data-scrolled={scrolled ? 'true' : 'false'}>
            <div className="min-w-0 flex items-center gap-2">
              <span className="shell-topbar-title" aria-hidden={!scrolled}>
                {activeNav.label}
              </span>
            </div>
            <div className="flex items-center gap-2 flex-shrink-0">
              {returnToRecord && activeTab === 'settings' && (
                <button
                  type="button"
                  aria-label="返回继续记账"
                  onClick={resumeRecordFromSettings}
                  className="inline-flex items-center gap-1.5 h-[36px] lg:h-[32px] px-3 rounded-[var(--r-pill)] bg-[var(--accent-soft)] text-[var(--accent-text)] text-[12px] font-semibold active:scale-[0.95] transition-transform duration-[140ms] cursor-pointer"
                >
                  <span aria-hidden="true" className="w-1.5 h-1.5 rounded-full bg-[var(--accent)]" />
                  <span>继续记账</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => openNewRecord()}
                className="hidden lg:inline-flex items-center gap-1.5 h-[36px] px-[14px] rounded-[var(--r-pill)] bg-[var(--accent)] text-[var(--fg-on-accent)] text-[13.5px] font-semibold shadow-[var(--accent-shadow)] active:scale-[0.95] transition-transform duration-[140ms] cursor-pointer"
              >
                <PlusIcon size={16} strokeWidth={2.0} />
                <span>记一笔</span>
              </button>
            </div>
          </header>

          <main className="flex-1 pt-[4px] pb-[calc(140px+var(--safe-bottom))] lg:pb-[48px]">
            {renderPage(activeTab)}
          </main>
        </div>

        {/* Mobile Floating FAB (<1024px, 48x48, z-index 41, §4.4) */}
        {showMobileFab && (
          <button
            type="button"
            data-testid="mobile-record-fab"
            aria-label="记一笔"
            title="记一笔"
            onClick={() => openNewRecord()}
            className="lg:hidden shell-fab"
          >
            <PlusIcon size={20} strokeWidth={2.3} />
          </button>
        )}

        {/* Mobile Floating Liquid Glass Dock (<1024px, 58px, z-index 40, icon-only, §4.1) */}
        <div className="lg:hidden shell-dock-wrap">
          <nav aria-label="底部导航" className="shell-dock liquid-glass">
            <span
              aria-hidden="true"
              className="shell-dock-indicator"
              style={{ transform: `translateX(${activeIndex * 100}%)` }}
            />
            {NAV_ITEMS.map((item) => {
              const active = activeTab === item.key;
              return (
                <button
                  key={item.key}
                  type="button"
                  aria-label={item.label}
                  aria-current={active ? 'page' : undefined}
                  onClick={() => setActiveTab(item.key)}
                  className="shell-dock-item"
                >
                  {item.renderIcon(active)}
                </button>
              );
            })}
          </nav>
        </div>

        {/* Record Sheet / Modal Host */}
        {renderRecordHost?.()}

        {/* Global Logout Confirmation */}
        <ConfirmDialog
          open={logoutConfirmOpen}
          title="退出登录"
          description="退出后需要重新输入管理员密码解锁。"
          confirmLabel="退出"
          cancelLabel="取消"
          tone="danger"
          onConfirm={() => {
            setLogoutConfirmOpen(false);
            void logout();
          }}
          onCancel={() => setLogoutConfirmOpen(false)}
        />

        {/* Global Toast Host */}
        <Toast toasts={toasts} onDismiss={dismissToast} />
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
