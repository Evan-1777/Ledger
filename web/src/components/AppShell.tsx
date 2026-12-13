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
import { Button, ConfirmDialog, IconButton, PAGE_WIDTH } from './primitives';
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
  { key: 'stream', label: '流水', renderIcon: (f) => <StreamIcon size={20} filled={f} /> },
  { key: 'stats', label: '统计', renderIcon: (f) => <StatsIcon size={20} filled={f} /> },
  { key: 'subscriptions', label: '订阅', renderIcon: (f) => <SubscriptionIcon size={20} filled={f} /> },
  { key: 'assets', label: '资产', renderIcon: (f) => <AssetsIcon size={20} filled={f} /> },
  { key: 'settings', label: '设置', renderIcon: (f) => <SettingsIcon size={20} filled={f} /> },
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

  // Unified record sheet & draft state
  const [recordSheetOpen, setRecordSheetOpen] = useState(false);
  const [editingTransaction, setEditingTransaction] = useState<Transaction | null>(null);
  const [recordDraft, setRecordDraft] = useState<RecordDraft | null>(null);
  const [returnToRecord, setReturnToRecord] = useState(false);

  const streamSearchInputRef = useRef<HTMLInputElement | null>(null);
  const activeTabRef = useRef<NavTab>(activeTab);
  activeTabRef.current = activeTab;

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

  return (
    <AppShellContext.Provider value={contextValue}>
      <div className="min-h-dvh flex bg-[var(--bg-canvas)] text-[var(--label-primary)]">
        {/* Mobile fixed safe-area shield so scrolled content never intrudes into the Android status bar */}
        <div
          aria-hidden="true"
          data-testid="mobile-safe-top-guard"
          className="lg:hidden fixed inset-x-0 top-0 z-40 h-[var(--safe-top)] bg-[var(--bg-canvas)] pointer-events-none"
        />
        {/* Desktop Collapsible Sidebar (>=1024px) */}
        <aside
          aria-label="主导航"
          className={`hidden lg:flex flex-col flex-shrink-0 sticky top-0 h-dvh bg-[var(--bg-canvas)] transition-[width] duration-200 ease-[var(--ease-spring)] ${
            sidebarCollapsed ? 'w-[68px]' : 'w-[228px]'
          }`}
        >
          {/* Brand & collapse toggle */}
          <div
            className={`flex items-center px-3.5 pt-4 pb-3 ${
              sidebarCollapsed ? 'justify-center' : 'justify-between'
            }`}
          >
            {!sidebarCollapsed && (
              <div className="flex items-center gap-2.5 min-w-0">
                <BrandIcon size={26} />
                <span className="text-[17px] font-bold tracking-[-0.02em] text-[var(--label-primary)] truncate">
                  Ledger
                </span>
              </div>
            )}
            <IconButton
              label={sidebarCollapsed ? '展开侧边栏' : '折叠侧边栏'}
              onClick={toggleSidebar}
            >
              <SidebarIcon size={18} />
            </IconButton>
          </div>

          {/* Primary action: Record */}
          <div className="px-3 pb-3">
            {sidebarCollapsed ? (
              <button
                type="button"
                aria-label="记一笔"
                title="记一笔 (N)"
                onClick={() => openNewRecord()}
                className="w-11 h-11 mx-auto rounded-2xl bg-[var(--action-primary)] text-[var(--action-primary-fg)] flex items-center justify-center hover:bg-[var(--action-primary-hover)] active:scale-[0.96] transition cursor-pointer"
              >
                <PlusIcon size={20} />
              </button>
            ) : (
              <Button
                variant="primary"
                size="md"
                onClick={() => openNewRecord()}
                className="w-full !justify-start !rounded-full"
              >
                <PlusIcon size={18} />
                <span>记一笔</span>
                <kbd aria-hidden="true" className="ml-auto rounded-md bg-[var(--kbd-on-action)] px-1.5 py-0.5 text-[11px]">N</kbd>
              </Button>
            )}
          </div>

          {/* 5 Primary Navigation Items */}
          <nav className="flex-1 px-2.5 py-1 flex flex-col gap-1 overflow-y-auto">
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
                  className={`flex items-center gap-3 min-h-[42px] rounded-xl text-[14.5px] font-medium transition-colors cursor-pointer ${
                    sidebarCollapsed ? 'justify-center px-0' : 'px-3'
                  } ${
                    active
                      ? 'bg-[var(--bg-surface)] text-[var(--label-primary)] font-semibold shadow-[var(--shadow-workspace)]'
                      : 'text-[var(--label-secondary)] hover:text-[var(--label-primary)] hover:bg-[var(--bg-fill)]'
                  }`}
                >
                  <span className={`flex shrink-0 ${active ? 'text-[var(--accent)]' : ''}`}>{item.renderIcon(active)}</span>
                  {!sidebarCollapsed && <span className="truncate">{item.label}</span>}
                </button>
              );
            })}
          </nav>

          {/* Bottom utilities: 3-state theme + native server indicator + logout */}
          <div className="px-2.5 py-3 flex flex-wrap items-center justify-center gap-2">
            {!sidebarCollapsed ? (
              <div
                role="group"
                aria-label="外观主题"
                className="grid grid-cols-3 gap-1 p-1 rounded-xl bg-[var(--bg-grouped)] flex-1 min-w-[100px]"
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
                      className={`h-8 rounded-lg flex items-center justify-center transition-colors cursor-pointer ${
                        selected
                          ? 'bg-[var(--bg-segment-thumb)] text-[var(--label-primary)] shadow-[var(--shadow-segment)]'
                          : 'text-[var(--label-secondary)] hover:text-[var(--label-primary)]'
                      }`}
                    >
                      {opt.icon}
                    </button>
                  );
                })}
              </div>
            ) : (
              <IconButton
                label="切换外观主题"
                className="mx-auto"
                onClick={() => {
                  const order: ThemeMode[] = ['system', 'light', 'dark'];
                  const next = order[(order.indexOf(themeMode) + 1) % order.length];
                  setThemeMode(next);
                }}
              >
                {themeMode === 'dark' ? (
                  <MoonIcon size={17} />
                ) : themeMode === 'light' ? (
                  <SunIcon size={17} />
                ) : (
                  <MonitorIcon size={17} />
                )}
              </IconButton>
            )}

            {native && serverHost && !sidebarCollapsed && (
              <button
                type="button"
                onClick={() => navigateToSettings('connection')}
                className="flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-[12px] text-[var(--label-secondary)] hover:bg-[var(--bg-fill)] transition-colors cursor-pointer truncate"
              >
                <ServerIcon size={14} className="flex-shrink-0" />
                <span className="truncate">{serverHost}</span>
              </button>
            )}

            <button
              type="button"
              aria-label="退出登录"
              title="退出登录"
              onClick={() => setLogoutConfirmOpen(true)}
              className={`flex items-center gap-2.5 min-h-[38px] rounded-xl text-[13.5px] font-medium text-[var(--label-secondary)] hover:text-[var(--tone-expense)] hover:bg-[var(--tone-expense-soft)] transition-colors cursor-pointer ${
                sidebarCollapsed ? 'justify-center px-0' : 'px-3'
              }`}
            >
              <LogOutIcon size={17} />
            </button>
          </div>
        </aside>

        {/* Main Content Canvas */}
        <main className="flex min-w-0 flex-1 flex-col lg:[--workspace-gutter:10px] lg:py-2.5 lg:pr-2.5" style={{ paddingTop: 'max(var(--safe-top), var(--workspace-gutter, 0px))' }}>
          <div className={`flex-1 bg-[var(--bg-surface)] lg:rounded-[22px] lg:shadow-[var(--shadow-workspace)] ${
            showMobileFab
              ? 'pb-[calc(var(--tabbar-h)+var(--safe-bottom)+76px)] lg:pb-10'
              : 'pb-[calc(var(--tabbar-h)+var(--safe-bottom)+24px)] lg:pb-10'
          }`}>

            {returnToRecord && activeTab === 'settings' && (
              <div className={`${PAGE_WIDTH} pt-3`}><div className="px-4 py-2.5 rounded-2xl bg-[var(--accent-soft)] flex flex-wrap items-center justify-between gap-3 animate-fade-in">
                <span className="text-[13.5px] font-medium text-[var(--accent)]">
                  记账草稿已暂存
                </span>
                <div className="flex items-center gap-2">
                  <Button variant="primary" size="sm" onClick={resumeRecordFromSettings}>
                    返回继续记账
                  </Button>
                </div>
              </div></div>
            )}
            {renderPage(activeTab)}
          </div>
        </main>

        {/* Mobile Floating Record Button (<1024px; hidden on subscriptions & settings tabs) */}
        {showMobileFab && (
          <button
            type="button"
            data-testid="mobile-record-fab"
            aria-label="记一笔"
            title="记一笔"
            onClick={() => openNewRecord()}
            style={{
              right: '16px',
              bottom: 'calc(var(--tabbar-h) + var(--safe-bottom) + 12px)',
            }}
            className="lg:hidden fixed z-[950] w-12 h-12 rounded-full bg-[var(--action-primary)] text-[var(--action-primary-fg)] shadow-[var(--shadow-glass)] inline-flex items-center justify-center active:scale-[0.94] transition-all duration-200 cursor-pointer"
          >
            <PlusIcon size={22} />
          </button>
        )}

        {/* Mobile Fixed Bottom Liquid Glass Tab Bar (<1024px) */}
        <nav
          aria-label="底部导航"
          style={{
            height: 'calc(var(--tabbar-h) + var(--safe-bottom))',
            paddingBottom: 'var(--safe-bottom)',
          }}
          className="lg:hidden fixed bottom-0 left-0 right-0 z-[900] glass-surface shadow-[0_-4px_20px_rgba(0,0,0,0.07)] grid grid-cols-5 items-center px-1"
        >
          {NAV_ITEMS.map((item) => {
            const active = activeTab === item.key;
            return (
              <button
                key={item.key}
                type="button"
                aria-current={active ? 'page' : undefined}
                onClick={() => setActiveTab(item.key)}
                className={`flex flex-col items-center justify-center gap-0.5 min-h-[48px] py-1 rounded-xl transition-colors cursor-pointer ${
                  active
                    ? 'text-[var(--accent)] font-semibold'
                    : 'text-[var(--label-secondary)]'
                }`}
              >
                <span
                  className={`flex items-center justify-center px-3 py-0.5 rounded-full transition-colors ${
                    active ? 'bg-[var(--accent-soft)]' : ''
                  }`}
                >
                  {item.renderIcon(active)}
                </span>
                <span className="text-[11px] leading-tight">{item.label}</span>
              </button>
            );
          })}
        </nav>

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
