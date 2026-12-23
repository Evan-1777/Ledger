import {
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
import type { Transaction, TransactionQuery } from '../lib/api';
import type { RecordType } from '../pages/recordRules';
import { lifecycle } from '../native/lifecycle';
import { isNativePlatform } from '../native/platform';
import { useLedger } from '../state/LedgerContext';
import { usePreferences } from '../state/PreferencesContext';
import type { ThemeMode } from '../state/PreferencesContext';
import { useSession } from '../state/SessionContext';
import { useOverlayStack } from './OverlayStack';
import { ToastViewport } from './Toast';
import {
  Button,
  ConfirmDialog,
  IconButton,
  MobileHeaderSlotContext,
} from './primitives';
import {
  AssetsIcon,
  LogoutIcon,
  MonitorIcon,
  MoonIcon,
  PlusIcon,
  ServerIcon,
  SettingsIcon,
  SidebarCollapseIcon,
  SidebarExpandIcon,
  StatsIcon,
  StreamIcon,
  SubscriptionsIcon,
  SunIcon,
} from './Icons';

export type NavTab = 'stream' | 'stats' | 'subscriptions' | 'assets' | 'settings';
export type SettingsSection = 'categories' | 'channels' | 'templates' | 'connection';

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

function useIsMobileViewport(): boolean {
  const [isMobile, setIsMobile] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth < 840 : false
  );
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onResize = () => setIsMobile(window.innerWidth < 840);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);
  return isMobile;
}

const NAV_ITEMS: ReadonlyArray<{
  key: NavTab;
  label: string;
  renderIcon: (size: number, active: boolean) => ReactNode;
}> = [
  { key: 'stream', label: '流水', renderIcon: (s) => <StreamIcon size={s} /> },
  { key: 'stats', label: '统计', renderIcon: (s) => <StatsIcon size={s} /> },
  { key: 'subscriptions', label: '订阅', renderIcon: (s) => <SubscriptionsIcon size={s} /> },
  { key: 'assets', label: '资产', renderIcon: (s) => <AssetsIcon size={s} /> },
  { key: 'settings', label: '设置', renderIcon: (s) => <SettingsIcon size={s} /> },
];

const THEME_OPTIONS: ReadonlyArray<{ mode: ThemeMode; label: string; icon: ReactNode }> = [
  { mode: 'system', label: '系统', icon: <MonitorIcon size={14} /> },
  { mode: 'light', label: '浅色', icon: <SunIcon size={14} /> },
  { mode: 'dark', label: '深色', icon: <MoonIcon size={14} /> },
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
  const isMobile = useIsMobileViewport();

  const [activeTab, setActiveTabState] = useState<NavTab>('stream');
  const [settingsSection, setSettingsSection] = useState<SettingsSection>('categories');
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(readInitialSidebarCollapsed);
  const [logoutConfirmOpen, setLogoutConfirmOpen] = useState(false);

  // Mobile single-title dynamic collapsing top bar state (title string only to avoid loops)
  const [mobileTitle, setMobileTitle] = useState('');
  const [mobileTrailingEl, setMobileTrailingEl] = useState<HTMLDivElement | null>(null);
  const mobileBarRef = useRef<HTMLDivElement | null>(null);
  const mobileNavRef = useRef<HTMLElement | null>(null);
  const rootRef = useRef<HTMLDivElement | null>(null);

  // Unified record sheet & draft state
  const [recordSheetOpen, setRecordSheetOpen] = useState(false);
  const [editingTransaction, setEditingTransaction] = useState<Transaction | null>(null);
  const [recordDraft, setRecordDraft] = useState<RecordDraft | null>(null);
  const [returnToRecord, setReturnToRecord] = useState(false);

  const streamSearchInputRef = useRef<HTMLInputElement | null>(null);
  const activeTabRef = useRef<NavTab>(activeTab);
  activeTabRef.current = activeTab;

  // Reset scroll and mobile top bar title on tab change
  useEffect(() => {
    setMobileTitle('');
    try {
      window.scrollTo(0, 0);
    } catch {
      // Ignore environments without scroll support
    }
    const bar = mobileBarRef.current;
    if (bar) {
      bar.style.setProperty('--collapse-p', '0');
      delete bar.dataset.scrolled;
    }
  }, [activeTab]);

  // Direct scroll-driven collapsing mobile top bar (zero React re-renders per scroll frame)
  useEffect(() => {
    if (!isMobile || typeof window === 'undefined') return;
    let rafId: number | null = null;
    const apply = () => {
      rafId = null;
      const bar = mobileBarRef.current;
      if (!bar) return;
      const y = window.scrollY || document.documentElement.scrollTop || 0;
      const p = Math.max(0, Math.min(1, y / 40));
      bar.style.setProperty('--collapse-p', p.toFixed(3));
      if (y > 4) {
        bar.dataset.scrolled = 'true';
      } else {
        delete bar.dataset.scrolled;
      }
    };
    const onScroll = () => {
      if (rafId === null) rafId = window.requestAnimationFrame(apply);
    };
    apply();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      window.removeEventListener('scroll', onScroll);
      if (rafId !== null) window.cancelAnimationFrame(rafId);
    };
  }, [isMobile, activeTab]);

  // Measure real floating bottom bar outer height for exact content/FAB/Toast clearance (02 §6)
  useLayoutEffect(() => {
    const navEl = mobileNavRef.current;
    const rootEl = rootRef.current;
    if (!navEl || !rootEl) return;
    const update = () => {
      const h = Math.round(navEl.getBoundingClientRect().height);
      if (h > 0) {
        document.documentElement.style.setProperty('--mobile-bar-height', `${h}px`);
      }
    };
    update();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(update);
    ro.observe(navEl);
    return () => ro.disconnect();
  }, [isMobile]);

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
    if (tab !== activeTabRef.current) {
      void lifecycle.impactLight();
    }
    setActiveTabState(tab);
    if (tab !== 'settings') {
      setSettingsSection('categories');
      setReturnToRecord(false);
    }
  }, []);

  const navigateToSettings = useCallback(
    (section: SettingsSection, opts?: { preserveDraft?: RecordDraft | null }) => {
      if (opts?.preserveDraft) {
        setRecordDraft(opts.preserveDraft);
        setReturnToRecord(true);
        setRecordSheetOpen(false);
      }
      setSettingsSection(section);
      setActiveTabState('settings');
    },
    []
  );

  const navigateToStreamWithFilter = useCallback(
    (partialQuery: Partial<TransactionQuery>) => {
      setTransactionQuery({ type: 'all', ...partialQuery });
      setActiveTabState('stream');
      setSettingsSection('categories');
      setReturnToRecord(false);
    },
    [setTransactionQuery]
  );

  const openNewRecord = useCallback((initialDraft?: Partial<RecordDraft>) => {
    setEditingTransaction(null);
    if (initialDraft) {
      setRecordDraft({
        type: initialDraft.type ?? 'expense',
        amount: initialDraft.amount ?? '',
        fee: initialDraft.fee ?? '',
        feeExpanded: initialDraft.feeExpanded ?? false,
        description: initialDraft.description ?? '',
        categoryId: initialDraft.categoryId ?? null,
        tagId: initialDraft.tagId ?? null,
        paymentMethodId: initialDraft.paymentMethodId ?? null,
        sourcePaymentMethodId: initialDraft.sourcePaymentMethodId ?? null,
        transactedAt: initialDraft.transactedAt ?? '',
      });
    } else {
      setRecordDraft(null);
    }
    setRecordSheetOpen(true);
  }, []);

  const openEditRecord = useCallback((tx: Transaction) => {
    setEditingTransaction(tx);
    setRecordDraft(null);
    setRecordSheetOpen(true);
  }, []);

  const closeRecordSheet = useCallback(() => {
    setRecordSheetOpen(false);
    setEditingTransaction(null);
  }, []);

  const saveRecordDraft = useCallback((draft: RecordDraft | null) => {
    setRecordDraft(draft);
  }, []);

  const clearRecordDraft = useCallback(() => {
    setRecordDraft(null);
    setReturnToRecord(false);
  }, []);

  const resumeRecordFromSettings = useCallback(() => {
    setReturnToRecord(false);
    setEditingTransaction(null);
    setRecordSheetOpen(true);
  }, []);

  // Desktop keyboard shortcuts: N = new record, / = focus stream search (ignores IME composition)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.isComposing || e.keyCode === 229) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (isEditableElement(e.target)) return;
      if (overlayStack?.hasOpenOverlay()) return;

      if (e.key === 'n' || e.key === 'N') {
        e.preventDefault();
        openNewRecord();
      } else if (e.key === '/' && activeTabRef.current === 'stream') {
        const input = streamSearchInputRef.current;
        if (input) {
          e.preventDefault();
          input.focus();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [overlayStack, openNewRecord]);

  // Capacitor Android lifecycle: keyboard inset, foreground refresh, 4-level back arbitration
  useEffect(() => {
    const unbindKeyboard = lifecycle.bindKeyboardInset();
    const unsubResume = lifecycle.onForegroundResume(() => {
      void refreshExchangeRate();
    });
    const unsubBack = lifecycle.onBackButton(() => {
      if (overlayStack?.dismissTop()) return;
      if (activeTabRef.current !== 'stream') {
        setActiveTab('stream');
        return;
      }
      lifecycle.exitApp();
    });
    return () => {
      unbindKeyboard();
      unsubResume();
      unsubBack();
    };
  }, [overlayStack, setActiveTab, refreshExchangeRate]);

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

  const mobileHeaderSlot = useMemo(
    () => ({
      isMobile,
      setTitle: setMobileTitle,
      trailingEl: mobileTrailingEl,
    }),
    [isMobile, mobileTrailingEl]
  );

  const showMobileFab = activeTab !== 'subscriptions' && activeTab !== 'settings';
  const activeNavLabel = NAV_ITEMS.find((i) => i.key === activeTab)?.label ?? '流水';

  return (
    <AppShellContext.Provider value={contextValue}>
      <MobileHeaderSlotContext.Provider value={mobileHeaderSlot}>
        <div
          ref={rootRef}
          className="flex min-h-[100dvh] w-full bg-[var(--ui-surface-canvas)] text-[var(--ui-text-primary)]"
        >
          {/* Expanded+ Collapsible Desktop Sidebar (224px / 64px per .ui-design 02 §1) */}
          <aside
            aria-label="主导航"
            style={{ width: sidebarCollapsed ? 64 : 224 }}
            className="hidden min-[840px]:sticky min-[840px]:top-0 min-[840px]:flex min-[840px]:h-[100dvh] min-[840px]:shrink-0 min-[840px]:flex-col bg-[var(--ui-surface-panel)] border-r border-[var(--ui-border-subtle)]/70 transition-[width] duration-200 ease-out"
          >
            {/* Brand + collapse toggle */}
            <div className="flex h-12 items-center justify-between px-3">
              {!sidebarCollapsed ? (
                <div className="flex min-w-0 items-center gap-2 pl-1">
                  <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-[7px] bg-[var(--ui-accent-solid)] text-[12px] font-bold text-[var(--ui-accent-contrast)]">
                    L
                  </span>
                  <span className="truncate text-[14px] font-semibold tracking-[-0.015em] text-[var(--ui-text-primary)]">
                    Ledger
                  </span>
                </div>
              ) : null}
              <IconButton
                label={sidebarCollapsed ? '展开侧栏' : '收起侧栏'}
                size={32}
                showTooltip={sidebarCollapsed}
                onClick={toggleSidebar}
                className={sidebarCollapsed ? 'mx-auto' : ''}
              >
                {sidebarCollapsed ? <SidebarExpandIcon size={16} /> : <SidebarCollapseIcon size={16} />}
              </IconButton>
            </div>

            {/* Single focal solid CTA per main workspace */}
            <div className="px-2.5 pb-3 pt-1">
              {sidebarCollapsed ? (
                <IconButton
                  label="记一笔"
                  size={36}
                  showTooltip
                  onClick={() => openNewRecord()}
                  className="mx-auto ui-btn-solid !rounded-[var(--ui-radius-ctrl)]"
                >
                  <PlusIcon size={17} />
                </IconButton>
              ) : (
                <Button
                  variant="primary"
                  size="md"
                  onClick={() => openNewRecord()}
                  className="!w-full"
                >
                  <PlusIcon size={16} />
                  记一笔
                </Button>
              )}
            </div>

            {/* Nav items (high-frequency aligned axis + shape marker on active item) */}
            <nav className="flex flex-1 flex-col gap-0.5 px-2 py-0.5">
              {NAV_ITEMS.map((item) => {
                const active = activeTab === item.key;
                const buttonEl = (
                  <button
                    key={item.key}
                    type="button"
                    aria-current={active ? 'page' : undefined}
                    aria-label={sidebarCollapsed ? item.label : undefined}
                    onClick={() => setActiveTab(item.key)}
                    className={`relative flex h-9 w-full items-center gap-2 rounded-[var(--ui-radius-ctrl)] px-2 text-[14px] transition-colors duration-150 cursor-pointer ${
                      sidebarCollapsed ? 'justify-center px-0' : ''
                    } ${
                      active
                        ? 'bg-[var(--ui-accent-soft)] text-[var(--ui-accent-text)] font-semibold'
                        : 'text-[var(--ui-text-secondary)] font-medium hover:bg-[var(--ui-surface-interactive-hover)] hover:text-[var(--ui-text-primary)]'
                    }`}
                  >
                    {active && !sidebarCollapsed ? (
                      <span
                        aria-hidden="true"
                        className="absolute left-0 top-1/2 h-4 w-[3px] -translate-y-1/2 rounded-full bg-[var(--ui-accent-solid)]"
                      />
                    ) : null}
                    <span className="inline-flex h-4 w-4 shrink-0 items-center justify-center">
                      {item.renderIcon(16, active)}
                    </span>
                    {!sidebarCollapsed ? <span className="truncate">{item.label}</span> : null}
                  </button>
                );

                return sidebarCollapsed ? (
                  <IconButton
                    key={item.key}
                    label={item.label}
                    active={active}
                    size={36}
                    showTooltip
                    aria-current={active ? 'page' : undefined}
                    onClick={() => setActiveTab(item.key)}
                    className="mx-auto"
                  >
                    {item.renderIcon(17, active)}
                  </IconButton>
                ) : (
                  buttonEl
                );
              })}
            </nav>

            {/* Footer: theme mode + server indicator + logout */}
            <div className="border-t border-[var(--ui-border-subtle)]/70 p-2">
              {!sidebarCollapsed ? (
                <div className="mb-1.5 flex items-center gap-0.5 rounded-[var(--ui-radius-pill)] bg-[var(--ui-control-track)] p-0.5">
                  {THEME_OPTIONS.map((opt) => {
                    const active = themeMode === opt.mode;
                    return (
                      <button
                        key={opt.mode}
                        type="button"
                        aria-label={`主题：${opt.label}`}
                        aria-pressed={active}
                        onClick={() => setThemeMode(opt.mode)}
                        className={`relative flex h-7 flex-1 items-center justify-center gap-1 rounded-[var(--ui-radius-pill)] text-[12px] font-medium transition-colors cursor-pointer ${
                          active
                            ? 'mobile-nav-pill-active !text-[var(--ui-text-primary)] font-semibold'
                            : 'text-[var(--ui-text-muted)] hover:text-[var(--ui-text-primary)]'
                        }`}
                      >
                        {opt.icon}
                        <span>{opt.label}</span>
                      </button>
                    );
                  })}
                </div>
              ) : (
                <div className="mb-1 flex justify-center">
                  <IconButton
                    label="切换主题"
                    size={32}
                    showTooltip
                    onClick={() =>
                      setThemeMode(
                        themeMode === 'system' ? 'light' : themeMode === 'light' ? 'dark' : 'system'
                      )
                    }
                  >
                    {themeMode === 'dark' ? (
                      <MoonIcon size={16} />
                    ) : themeMode === 'light' ? (
                      <SunIcon size={16} />
                    ) : (
                      <MonitorIcon size={16} />
                    )}
                  </IconButton>
                </div>
              )}

              {native && serverUrl && !sidebarCollapsed ? (
                <button
                  type="button"
                  onClick={() => navigateToSettings('connection')}
                  className="mb-1 flex w-full items-center gap-2 rounded-[var(--ui-radius-ctrl)] px-2 py-1.5 text-[12px] text-[var(--ui-text-muted)] hover:bg-[var(--ui-surface-interactive-hover)] cursor-pointer"
                >
                  <ServerIcon size={13} className="shrink-0" />
                  <span className="truncate">{serverUrl.replace(/^https?:\/\//, '')}</span>
                </button>
              ) : null}

              {sidebarCollapsed ? (
                <div className="flex justify-center">
                  <IconButton
                    label="退出登录"
                    size={32}
                    showTooltip
                    onClick={() => setLogoutConfirmOpen(true)}
                  >
                    <LogoutIcon size={16} />
                  </IconButton>
                </div>
              ) : (
                <button
                  type="button"
                  aria-label="退出登录"
                  onClick={() => setLogoutConfirmOpen(true)}
                  className="flex h-8 w-full items-center gap-2 rounded-[var(--ui-radius-ctrl)] px-2 text-[13px] font-medium text-[var(--ui-text-secondary)] transition-colors hover:bg-[var(--ui-surface-interactive-hover)] hover:text-[var(--ui-text-primary)] cursor-pointer"
                >
                  <LogoutIcon size={15} />
                  <span>锁定账本</span>
                </button>
              )}
            </div>
          </aside>

          {/* Main workspace column */}
          <div className="flex min-w-0 flex-1 flex-col">
            {/* Mobile Single-Title Dynamic Collapsing Glass Top Bar (< 840px per 02 §6) */}
            {isMobile ? (
              <div
                ref={mobileBarRef}
                style={{ paddingTop: 'var(--safe-top)' }}
                className="mobile-collapse-bar sticky top-0 z-[100] min-[840px]:hidden"
              >
                <div className="mobile-collapse-inner flex items-center justify-between gap-2 px-4">
                  <h1 className="mobile-collapse-title min-w-0 truncate text-[24px] font-semibold leading-none tracking-[-0.022em] text-[var(--ui-text-primary)]">
                    {mobileTitle || activeNavLabel}
                  </h1>
                  <div
                    ref={setMobileTrailingEl}
                    className="flex shrink-0 items-center gap-1.5"
                  />
                </div>
              </div>
            ) : null}

            {/* Unified Workspace Container (consistent 1040px ruler across all tabs) */}
            <main
              style={
                isMobile
                  ? {
                      paddingBottom: `calc(var(--mobile-bar-height, 56px) + var(--safe-bottom) + ${
                        showMobileFab ? 88 : 28
                      }px)`,
                    }
                  : undefined
              }
              className="mx-auto w-full max-w-[1040px] flex-1 px-4 pt-2 min-[600px]:px-6 min-[840px]:px-8 min-[840px]:py-7 min-[840px]:pb-10"
            >
              {returnToRecord && activeTab === 'settings' ? (
                <div className="mb-4 flex items-center justify-between gap-3 rounded-[var(--ui-radius-card)] bg-[var(--ui-accent-soft)] px-4 py-2.5">
                  <span className="text-[13px] font-medium text-[var(--ui-accent-text)]">
                    返回继续填写草稿
                  </span>
                  <Button size="sm" variant="primary" onClick={resumeRecordFromSettings}>
                    返回记账
                  </Button>
                </div>
              ) : null}

              {renderPage(activeTab)}
            </main>
          </div>

          {/* Mobile Floating Primary Record Button (< 840px, clears floating pill bottom bar) */}
          {showMobileFab ? (
            <button
              type="button"
              data-testid="mobile-record-fab"
              aria-label="记一笔"
              onClick={() => openNewRecord()}
              style={{
                right: 'max(16px, var(--safe-right))',
                bottom: 'calc(var(--mobile-bar-height, 56px) + var(--safe-bottom) + 24px)',
              }}
              className="mobile-fab fixed z-[150] flex h-12 w-12 items-center justify-center rounded-full ui-btn-solid shadow-[var(--ui-shadow-float)] transition-all duration-150 active:scale-95 min-[840px]:hidden cursor-pointer"
            >
              <PlusIcon size={22} />
            </button>
          ) : null}

          {/* Compact/Medium Floating Pill Frosted Glass Bottom Navigation Bar (< 840px per 02 §6) */}
          <nav
            ref={mobileNavRef}
            aria-label="底部导航"
            style={{
              left: 'max(16px, var(--safe-left))',
              right: 'max(16px, var(--safe-right))',
              bottom: 'calc(var(--safe-bottom) + 12px)',
            }}
            className="mobile-nav-bar warm-glass fixed z-[120] rounded-[var(--ui-radius-pill)] p-[var(--ui-space-1)] transition-all duration-150 min-[840px]:hidden"
          >
            <div className="grid grid-cols-5 items-center gap-0.5">
              {NAV_ITEMS.map((item) => {
                const active = activeTab === item.key;
                return (
                  <button
                    key={item.key}
                    type="button"
                    aria-current={active ? 'page' : undefined}
                    aria-label={item.label}
                    onClick={() => setActiveTab(item.key)}
                    className={`relative flex min-h-[46px] min-w-[44px] flex-col items-center justify-center gap-0.5 rounded-[var(--ui-radius-pill)] px-1 transition-colors duration-150 cursor-pointer ${
                      active
                        ? 'mobile-nav-pill-active font-semibold'
                        : 'text-[var(--ui-text-secondary)] hover:text-[var(--ui-text-primary)] active:bg-[var(--ui-surface-interactive-active)]'
                    }`}
                  >
                    {item.renderIcon(18, active)}
                    <span className="truncate text-[11px] leading-none">{item.label}</span>
                  </button>
                );
              })}
            </div>
          </nav>

          {/* Record Sheet Host */}
          {renderRecordHost ? renderRecordHost() : null}

          {/* Logout Confirmation */}
          <ConfirmDialog
            open={logoutConfirmOpen}
            title="锁定账本"
            message="退出当前会话后，下次访问需重新输入管理员密码。"
            confirmLabel="锁定"
            onCancel={() => setLogoutConfirmOpen(false)}
            onConfirm={async () => {
              setLogoutConfirmOpen(false);
              await logout();
            }}
          />

          {/* Toasts */}
          <ToastViewport toasts={toasts} onDismiss={dismissToast} />
        </div>
      </MobileHeaderSlotContext.Provider>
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
