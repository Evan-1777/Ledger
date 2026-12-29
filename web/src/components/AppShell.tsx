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
import { isMyGoPlatform } from '../native/mygo';
import { isNativePlatform } from '../native/platform';
import { useLedger } from '../state/LedgerContext';
import { useMobileClient } from '../state/MobileClientContext';
import { usePreferences } from '../state/PreferencesContext';
import type { ThemeMode } from '../state/PreferencesContext';
import { useSession } from '../state/SessionContext';
import { useOverlayStack } from './OverlayStack';
import { ToastViewport } from './Toast';
import {
  BrandMark,
  Button,
  CapsuleTabs,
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
export type SettingsSection = 'categories' | 'channels' | 'templates' | 'connection' | 'client';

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

  // Stream search focus ref for silent desktop '/' shortcut
  streamSearchInputRef: RefObject<HTMLInputElement | null>;

  // Context-aware mobile dock primary action & temporary hide (e.g. batch select)
  isMobile: boolean;
  setMobilePrimaryAction: (action: MobilePrimaryAction | null) => void;
  setMobileDockHidden: (hidden: boolean) => void;
}

export interface MobilePrimaryAction {
  label: string;
  onPress: () => void;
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
  const mobileClient = useMobileClient();
  const native = !isMyGoPlatform() && isNativePlatform();
  const isMobile = useIsMobileViewport();

  const [activeTab, setActiveTabState] = useState<NavTab>('stream');
  const [settingsSection, setSettingsSection] = useState<SettingsSection>('categories');
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(readInitialSidebarCollapsed);
  const [logoutConfirmOpen, setLogoutConfirmOpen] = useState(false);

  // Mobile single-title collapsing top bar state
  const [mobileTitleState, setMobileTitleState] = useState<{
    tab: NavTab;
    title: string;
  } | null>(null);
  const [mobileActionHost, setMobileActionHost] = useState<HTMLDivElement | null>(null);
  const [mobilePrimaryAction, setMobilePrimaryAction] = useState<MobilePrimaryAction | null>(null);
  const [mobileDockHidden, setMobileDockHidden] = useState(false);
  const mobileBarRef = useRef<HTMLDivElement | null>(null);
  const mobileScrollRef = useRef<HTMLDivElement | null>(null);
  const mobileDockRef = useRef<HTMLDivElement | null>(null);
  const rootRef = useRef<HTMLDivElement | null>(null);

  // Unified record sheet & draft state
  const [recordSheetOpen, setRecordSheetOpen] = useState(false);
  const [editingTransaction, setEditingTransaction] = useState<Transaction | null>(null);
  const [recordDraft, setRecordDraft] = useState<RecordDraft | null>(null);
  const [returnToRecord, setReturnToRecord] = useState(false);

  const streamSearchInputRef = useRef<HTMLInputElement | null>(null);
  const activeTabRef = useRef<NavTab>(activeTab);
  activeTabRef.current = activeTab;

  useEffect(() => {
    setMobileDockHidden(false);
    const scroller = mobileScrollRef.current;
    if (scroller) {
      scroller.scrollTop = 0;
    } else {
      try {
        window.scrollTo(0, 0);
      } catch {
        // Ignore environments without scroll support
      }
    }
    const bar = mobileBarRef.current;
    if (bar) {
      bar.style.setProperty('--collapse-p', '0');
      delete bar.dataset.scrolled;
    }
  }, [activeTab]);

  // Direct scroll-driven collapsing mobile top bar
  useEffect(() => {
    if (!isMobile || typeof window === 'undefined') return;
    const scroller = mobileScrollRef.current;
    if (!scroller) return;
    let rafId: number | null = null;
    const apply = () => {
      rafId = null;
      const bar = mobileBarRef.current;
      if (!bar) return;
      const y = scroller.scrollTop || 0;
      const p = Math.max(0, Math.min(1, y / 36));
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
    scroller.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      scroller.removeEventListener('scroll', onScroll);
      if (rafId !== null) window.cancelAnimationFrame(rafId);
    };
  }, [isMobile, activeTab]);

  // Measure real floating bottom dock height for exact content/Toast clearance
  useLayoutEffect(() => {
    const dockEl = mobileDockRef.current;
    const rootEl = rootRef.current;
    if (!dockEl || !rootEl) return;
    const update = () => {
      const h = Math.round(dockEl.getBoundingClientRect().height);
      if (h > 0) {
        document.documentElement.style.setProperty('--mobile-bar-height', `${h}px`);
      }
    };
    update();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(update);
    ro.observe(dockEl);
    return () => ro.disconnect();
  }, [isMobile, mobileDockHidden]);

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

  // Silent desktop keyboard shortcuts (no visible shortcut characters printed in UI)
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
      isMobile,
      setMobilePrimaryAction,
      setMobileDockHidden,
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
      isMobile,
    ]
  );

  const setMobileTitle = useCallback((title: string) => {
    const tab = activeTabRef.current;
    setMobileTitleState((prev) =>
      prev && prev.tab === tab && prev.title === title ? prev : { tab, title }
    );
  }, []);

  const mobileHeaderSlot = useMemo(
    () => ({
      isMobile,
      setTitle: setMobileTitle,
      actionHost: mobileActionHost,
    }),
    [isMobile, setMobileTitle, mobileActionHost]
  );

  const showMobilePrimaryAction = activeTab !== 'settings';
  const effectiveMobileAction: MobilePrimaryAction =
    activeTab === 'subscriptions' && mobilePrimaryAction
      ? mobilePrimaryAction
      : { label: '记一笔', onPress: () => openNewRecord() };
  const primaryNavItems = NAV_ITEMS.filter((i) => i.key !== 'settings');
  const settingsNavItem = NAV_ITEMS.find((i) => i.key === 'settings')!;
  const activeNavLabel = NAV_ITEMS.find((i) => i.key === activeTab)?.label ?? '流水';
  const displayedMobileTitle =
    mobileTitleState?.tab === activeTab ? mobileTitleState.title : activeNavLabel;

  const isSplitStreamDesktop = !isMobile && activeTab === 'stream';

  return (
    <AppShellContext.Provider value={contextValue}>
      <MobileHeaderSlotContext.Provider value={mobileHeaderSlot}>
        <div
          ref={rootRef}
          className="relative flex h-full w-full flex-col overflow-hidden bg-[var(--ui-surface-canvas)] text-[var(--ui-text-primary)] min-[840px]:h-auto min-[840px]:min-h-[100dvh] min-[840px]:flex-row min-[840px]:overflow-visible min-[840px]:bg-[var(--ui-surface-shell)] min-[840px]:p-2 min-[840px]:gap-2"
        >
          {/* Quiet Linear-grade Desktop Sidebar (216px / 56px, 44px co-linear top bar) */}
          <aside
            aria-label="主导航"
            style={{ width: sidebarCollapsed ? 52 : 212 }}
            className="hidden min-[840px]:sticky min-[840px]:top-2 min-[840px]:flex min-[840px]:h-[calc(100dvh-16px)] min-[840px]:shrink-0 min-[840px]:flex-col bg-[var(--ui-surface-shell)] transition-[width] duration-150 ease-out"
          >
            {/* 44px co-linear header matching workspace toolbar */}
            <div className="flex h-[44px] items-center justify-between px-2">
              {!sidebarCollapsed ? (
                <div className="flex min-w-0 items-center gap-2 pl-1">
                  <BrandMark size={22} />
                  <span className="truncate text-[13.5px] font-medium tracking-[-0.01em] text-[var(--ui-text-primary)]">
                    Ledger
                  </span>
                </div>
              ) : null}
              <IconButton
                label={sidebarCollapsed ? '展开侧栏' : '收起侧栏'}
                size={28}
                showTooltip={sidebarCollapsed}
                onClick={toggleSidebar}
                className={sidebarCollapsed ? 'mx-auto' : ''}
              >
                {sidebarCollapsed ? (
                  <SidebarExpandIcon size={15} />
                ) : (
                  <SidebarCollapseIcon size={15} />
                )}
              </IconButton>
            </div>

            {/* Quiet sidebar quick entry (subtle secondary on sidebar so list/page owns the single solid CTA, or solid when needed) */}
            <div className="px-2 pb-2.5 pt-1">
              {sidebarCollapsed ? (
                <IconButton
                  label="记一笔"
                  size={32}
                  showTooltip
                  onClick={() => openNewRecord()}
                  className="mx-auto !rounded-full !bg-[var(--ui-accent-solid)] !text-[var(--ui-accent-contrast)] hover:!bg-[var(--ui-accent-hover)]"
                >
                  <PlusIcon size={15} />
                </IconButton>
              ) : (
                <Button
                  variant="primary"
                  size="sm"
                  onClick={() => openNewRecord()}
                  className="!h-8 !w-full !justify-center !rounded-[var(--ui-radius-ctrl)]"
                >
                  <PlusIcon size={14} />
                  <span>记一笔</span>
                </Button>
              )}
            </div>

            {/* Navigation items: flat soft backing on active, zero left accent bars */}
            <nav className="flex flex-1 flex-col gap-0.5 px-1.5 py-0.5">
              {primaryNavItems.map((item) => {
                const active = activeTab === item.key;
                if (sidebarCollapsed) {
                  return (
                    <IconButton
                      key={item.key}
                      label={item.label}
                      active={active}
                      size={32}
                      showTooltip
                      aria-current={active ? 'page' : undefined}
                      onClick={() => setActiveTab(item.key)}
                      className="mx-auto"
                    >
                      {item.renderIcon(16, active)}
                    </IconButton>
                  );
                }
                return (
                  <button
                    key={item.key}
                    type="button"
                    aria-current={active ? 'page' : undefined}
                    onClick={() => setActiveTab(item.key)}
                    className={`flex h-[30px] w-full items-center gap-2 rounded-[var(--ui-radius-ctrl)] px-2 text-[13px] transition-colors duration-150 cursor-pointer ${
                      active
                        ? 'bg-[var(--ui-accent-soft)] text-[var(--ui-text-primary)] font-medium'
                        : 'text-[var(--ui-text-secondary)] font-normal hover:bg-[var(--ui-surface-interactive-hover)] hover:text-[var(--ui-text-primary)]'
                    }`}
                  >
                    <span
                      className={`inline-flex h-4 w-4 shrink-0 items-center justify-center ${
                        active ? 'text-[var(--ui-text-primary)]' : 'text-[var(--ui-text-muted)]'
                      }`}
                    >
                      {item.renderIcon(15, active)}
                    </span>
                    <span className="truncate">{item.label}</span>
                  </button>
                );
              })}

              <div className="mt-auto pt-3">
                <div className="mx-1.5 mb-2 h-[0.5px] bg-[var(--ui-border-hairline)]" />
                {(() => {
                  const active = activeTab === settingsNavItem.key;
                  if (sidebarCollapsed) {
                    return (
                      <IconButton
                        label={settingsNavItem.label}
                        active={active}
                        size={32}
                        showTooltip
                        aria-current={active ? 'page' : undefined}
                        onClick={() => setActiveTab(settingsNavItem.key)}
                        className="mx-auto"
                      >
                        {settingsNavItem.renderIcon(16, active)}
                      </IconButton>
                    );
                  }
                  return (
                    <button
                      type="button"
                      aria-current={active ? 'page' : undefined}
                      onClick={() => setActiveTab(settingsNavItem.key)}
                      className={`flex h-[30px] w-full items-center gap-2 rounded-[var(--ui-radius-ctrl)] px-2 text-[13px] transition-colors duration-150 cursor-pointer ${
                        active
                          ? 'bg-[var(--ui-accent-soft)] text-[var(--ui-text-primary)] font-medium'
                          : 'text-[var(--ui-text-secondary)] font-normal hover:bg-[var(--ui-surface-interactive-hover)] hover:text-[var(--ui-text-primary)]'
                      }`}
                    >
                      <span
                        className={`inline-flex h-4 w-4 shrink-0 items-center justify-center ${
                          active ? 'text-[var(--ui-text-primary)]' : 'text-[var(--ui-text-muted)]'
                        }`}
                      >
                        {settingsNavItem.renderIcon(15, active)}
                      </span>
                      <span className="truncate">{settingsNavItem.label}</span>
                    </button>
                  );
                })()}
              </div>
            </nav>

            {/* Quiet footer: compact theme switcher + server + lock */}
            <div className="px-1.5 pt-2 pb-1.5">
              <div className="mx-1 mb-2 h-[0.5px] bg-[var(--ui-border-hairline)]" />
              {!sidebarCollapsed ? (
                <div className="mb-1.5 flex items-center justify-center">
                  <CapsuleTabs<ThemeMode>
                    value={themeMode}
                    onChange={setThemeMode}
                    ariaLabel="外观主题"
                    options={THEME_OPTIONS.map((opt) => ({
                      value: opt.mode,
                      label: `主题：${opt.label}`,
                      icon: opt.icon,
                      iconOnly: true,
                    }))}
                    fullWidth
                  />
                </div>
              ) : (
                <div className="mb-1 flex justify-center">
                  <IconButton
                    label="切换主题"
                    size={28}
                    showTooltip
                    onClick={() =>
                      setThemeMode(
                        themeMode === 'system'
                          ? 'light'
                          : themeMode === 'light'
                            ? 'dark'
                            : 'system'
                      )
                    }
                  >
                    {themeMode === 'dark' ? (
                      <MoonIcon size={14} />
                    ) : themeMode === 'light' ? (
                      <SunIcon size={14} />
                    ) : (
                      <MonitorIcon size={14} />
                    )}
                  </IconButton>
                </div>
              )}

              {mobileClient.enabled && mobileClient.settings.show_sync_badge && !sidebarCollapsed ? (
                <button
                  type="button"
                  onClick={() => navigateToSettings('client')}
                  className="mb-1 flex w-full items-center justify-between gap-2 rounded-[var(--ui-radius-ctrl)] px-2 py-1 text-[12px] text-[var(--ui-text-muted)] hover:bg-[var(--ui-surface-interactive-hover)] cursor-pointer"
                >
                  <span className="inline-flex min-w-0 items-center gap-1.5">
                    <ServerIcon size={13} className="shrink-0" />
                    <span className="truncate">
                      {mobileClient.syncing
                        ? '同步中'
                        : mobileClient.status?.failed_ops
                          ? `同步异常 ${mobileClient.status.failed_ops}`
                          : mobileClient.status?.pending_ops
                            ? `待同步 ${mobileClient.status.pending_ops}`
                            : mobileClient.status?.connected
                              ? mobileClient.status.online
                                ? '已同步'
                                : '离线暂存'
                              : '本地离线'}
                    </span>
                  </span>
                </button>
              ) : null}

              {native && serverUrl && !sidebarCollapsed ? (
                <button
                  type="button"
                  onClick={() => navigateToSettings('connection')}
                  className="mb-1 flex w-full items-center gap-2 rounded-[var(--ui-radius-ctrl)] px-2 py-1 text-[12px] text-[var(--ui-text-muted)] hover:bg-[var(--ui-surface-interactive-hover)] cursor-pointer"
                >
                  <ServerIcon size={13} className="shrink-0" />
                  <span className="truncate">{serverUrl.replace(/^https?:\/\//, '')}</span>
                </button>
              ) : null}

              {!mobileClient.enabled ? (
                sidebarCollapsed ? (
                  <div className="flex justify-center">
                    <IconButton
                      label="退出登录"
                      size={28}
                      showTooltip
                      onClick={() => setLogoutConfirmOpen(true)}
                    >
                      <LogoutIcon size={14} />
                    </IconButton>
                  </div>
                ) : (
                  <button
                    type="button"
                    aria-label="退出登录"
                    onClick={() => setLogoutConfirmOpen(true)}
                    className="flex h-[30px] w-full items-center gap-2 rounded-[var(--ui-radius-ctrl)] px-2 text-[12.5px] text-[var(--ui-text-secondary)] transition-colors hover:bg-[var(--ui-surface-interactive-hover)] hover:text-[var(--ui-text-primary)] cursor-pointer"
                  >
                    <LogoutIcon size={14} className="text-[var(--ui-text-muted)]" />
                    <span>锁定账本</span>
                  </button>
                )
              ) : null}
            </div>
          </aside>

          {/* Framed Desktop Inner Canvas (12px radius, 0.5px ring) / Full Mobile Canvas */}
          <div className="desktop-workspace flex min-h-0 min-w-0 flex-1 flex-col max-[839px]:overflow-hidden">
            {/* Mobile Clean 52px Single-Title Bar (< 840px, <= 1 contextual trailing ghost icon) */}
            {isMobile ? (
              <div
                ref={mobileBarRef}
                style={{ paddingTop: 'var(--safe-top)' }}
                className="mobile-collapse-bar relative z-[100] shrink-0 min-[840px]:hidden"
              >
                <div className="mobile-collapse-inner flex items-center justify-between gap-2 px-4 min-[600px]:px-6">
                  <div className="flex min-w-0 items-center gap-2">
                    <h1 className="mobile-collapse-title min-w-0 truncate text-[20px] font-medium leading-none tracking-[-0.02em] text-[var(--ui-text-primary)]">
                      {displayedMobileTitle}
                    </h1>
                    {mobileClient.enabled && mobileClient.settings.show_sync_badge ? (
                      <button
                        type="button"
                        onClick={() => navigateToSettings('client')}
                        className="inline-flex h-[22px] shrink-0 items-center gap-1 rounded-[var(--ui-radius-pill)] border border-[var(--ui-border-subtle)] bg-[var(--ui-surface-subtle)] px-2 text-[11px] font-medium leading-none text-[var(--ui-text-secondary)] cursor-pointer"
                      >
                        <span
                          className={`inline-block h-1.5 w-1.5 rounded-full ${
                            mobileClient.status?.failed_ops
                              ? 'bg-[var(--ui-status-danger-fg)]'
                              : mobileClient.status?.pending_ops || mobileClient.status?.online === false
                                ? 'bg-[var(--ui-status-warning-fg)]'
                                : mobileClient.status?.connected
                                  ? 'bg-[var(--ui-status-success-fg)]'
                                  : 'bg-[var(--ui-text-muted)]'
                          }`}
                        />
                        <span>
                          {mobileClient.syncing
                            ? '同步中'
                            : mobileClient.status?.failed_ops
                              ? `异常 ${mobileClient.status.failed_ops}`
                              : mobileClient.status?.pending_ops
                                ? `待同步 ${mobileClient.status.pending_ops}`
                                : mobileClient.status?.connected
                                  ? mobileClient.status.online
                                    ? '已同步'
                                    : '离线'
                                  : '本地'}
                        </span>
                      </button>
                    ) : null}
                  </div>
                  <div ref={setMobileActionHost} className="flex shrink-0 items-center gap-1" />
                </div>
              </div>
            ) : null}

            {/* Workspace Content Container */}
            {isMobile ? (
              <div
                ref={mobileScrollRef}
                className="mobile-scroll-viewport no-scrollbar flex-1 min-h-0 overflow-y-auto overflow-x-clip"
              >
                <main className="mx-auto w-full max-w-[1040px] px-4 pt-1 min-[600px]:px-6 ui-mobile-scroll-clearance">
                  {returnToRecord && activeTab === 'settings' ? (
                    <div className="mb-3 flex items-center justify-between gap-3 rounded-[var(--ui-radius-ctrl)] bg-[var(--ui-accent-soft)] px-3.5 py-2">
                      <span className="text-[12.5px] font-medium text-[var(--ui-accent-text)]">
                        返回继续填写草稿
                      </span>
                      <Button size="xs" variant="primary" onClick={resumeRecordFromSettings}>
                        返回记账
                      </Button>
                    </div>
                  ) : null}

                  {renderPage(activeTab)}
                </main>
              </div>
            ) : (
              <main
                className={
                  isSplitStreamDesktop
                    ? 'flex min-h-0 flex-1 flex-col'
                    : 'mx-auto w-full max-w-[1040px] flex-1 px-4 pt-1 min-[600px]:px-6 min-[840px]:px-6 min-[1024px]:px-7 min-[840px]:pt-2 min-[840px]:pb-10'
                }
              >
                {returnToRecord && activeTab === 'settings' ? (
                  <div className="mb-3 flex items-center justify-between gap-3 rounded-[var(--ui-radius-ctrl)] bg-[var(--ui-accent-soft)] px-3.5 py-2">
                    <span className="text-[12.5px] font-medium text-[var(--ui-accent-text)]">
                      返回继续填写草稿
                    </span>
                    <Button size="xs" variant="primary" onClick={resumeRecordFromSettings}>
                      返回记账
                    </Button>
                  </div>
                ) : null}

                {renderPage(activeTab)}
              </main>
            )}
          </div>

          {/* Mobile bottom fade mask + Floating Glass Dock + Detached Primary Action (< 840px) */}
          {!mobileDockHidden ? (
            <>
              <div aria-hidden="true" className="mobile-dock-fade min-[840px]:hidden" />
              <div
                ref={mobileDockRef}
                style={{ bottom: 'calc(var(--safe-bottom) + 12px)' }}
                className="mobile-dock absolute left-3 right-3 z-[120] flex items-center gap-2 transition-[opacity,transform] duration-150 ease-out min-[360px]:left-4 min-[360px]:right-4 min-[840px]:hidden"
              >
                <nav
                  aria-label="底部导航"
                  className="mobile-nav-bar mono-glass flex h-[56px] min-w-0 flex-1 items-center rounded-[var(--ui-radius-pill)] p-1"
                >
                  <div className="grid w-full grid-cols-5 items-center gap-0.5">
                    {NAV_ITEMS.map((item) => {
                      const active = activeTab === item.key;
                      return (
                        <button
                          key={item.key}
                          type="button"
                          aria-current={active ? 'page' : undefined}
                          aria-label={item.label}
                          onClick={() => setActiveTab(item.key)}
                          className={`relative flex h-[48px] min-w-[44px] flex-col items-center justify-center gap-0.5 rounded-[var(--ui-radius-pill)] px-0.5 transition-[color,background-color,transform] duration-100 active:scale-[0.95] cursor-pointer ${
                            active
                              ? 'mobile-nav-pill-active font-medium'
                              : 'text-[var(--ui-text-secondary)] hover:text-[var(--ui-text-primary)]'
                          }`}
                        >
                          {item.renderIcon(18, active)}
                          <span className="truncate text-[10.5px] leading-none">{item.label}</span>
                        </button>
                      );
                    })}
                  </div>
                </nav>

                {showMobilePrimaryAction ? (
                  <button
                    type="button"
                    data-testid="mobile-primary-action"
                    aria-label={effectiveMobileAction.label}
                    onClick={effectiveMobileAction.onPress}
                    className="mobile-fab flex h-[56px] w-[56px] shrink-0 items-center justify-center rounded-full bg-[var(--ui-accent-solid)] text-[var(--ui-accent-contrast)] shadow-[var(--ui-shadow-popover)] transition-transform duration-100 active:scale-[0.95] cursor-pointer"
                  >
                    <PlusIcon size={21} />
                  </button>
                ) : null}
              </div>
            </>
          ) : null}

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
