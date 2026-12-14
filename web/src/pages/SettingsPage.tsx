import { useEffect, useMemo, useRef, useState } from 'react';
import type { FC, FormEvent } from 'react';
import { ApiError, api } from '../lib/api';
import type { Category, PaymentMethod, Tag } from '../lib/api';
import { toLocalInputValue } from '../lib/format';
import { isNativePlatform } from '../native/platform';
import { validateServerUrlPolicy } from '../native/serverUrl';
import { useLedger } from '../state/LedgerContext';
import { usePreferences } from '../state/PreferencesContext';
import type { ThemeMode } from '../state/PreferencesContext';
import { useSession } from '../state/SessionContext';
import { useAppShell } from '../components/AppShell';
import {
  Badge,
  Button,
  ConfirmDialog,
  ErrorState,
  PageHeader,
  PAGE_WIDTH,
  PillTabs,
  GroupedCard,
  IconButton,
  OverflowMenu,
  SegmentedControl,
  SheetDialog,
  SkeletonList,
} from '../components/primitives';
import {
  CheckIcon,
  ChevronRightIcon,
  CloseIcon,
  EditIcon,
  LogOutIcon,
  MoonIcon,
  MonitorIcon,
  PlusIcon,
  RefreshIcon,
  ServerIcon,
  SunIcon,
  TrashIcon,
} from '../components/Icons';

const APP_VERSION = import.meta.env.VITE_APP_VERSION || '1.0.0';

type TopSection = 'categories' | 'channels';

type PendingDelete =
  | { kind: 'category'; item: Category }
  | { kind: 'tag'; item: Tag }
  | { kind: 'channel'; item: PaymentMethod }
  | null;

type ChannelDialogState =
  | { mode: 'create'; defaultType: 'asset' | 'liability' }
  | { mode: 'edit'; channel: PaymentMethod }
  | null;

function formatDeleteConflict(err: unknown, fallback: string): string {
  if (err instanceof ApiError && err.status === 409) {
    return err.message || '该项目已被已有账单引用，无法删除';
  }
  return err instanceof Error ? err.message : fallback;
}

export const SettingsPage: FC = () => {
  const ledger = useLedger();
  const shell = useAppShell();
  const prefs = usePreferences();
  const session = useSession();

  const {
    categories,
    paymentMethods,
    configLoading,
    configLoaded,
    configError,
    refreshConfig,
    onConfigMutated,
    showToast,
  } = ledger;

  const isNative = isNativePlatform();
  const [desktop, setDesktop] = useState(() => window.matchMedia?.('(min-width: 1024px)').matches ?? false);

  useEffect(() => {
    const query = window.matchMedia?.('(min-width: 1024px)');
    if (!query) return;
    const update = () => setDesktop(query.matches);
    query.addEventListener?.('change', update);
    return () => query.removeEventListener?.('change', update);
  }, []);

  const [section, setSection] = useState<TopSection>(
    shell.settingsSection === 'channels' ? 'channels' : 'categories'
  );
  const [catType, setCatType] = useState<'expense' | 'income'>('expense');
  const [newCatName, setNewCatName] = useState('');
  const [addingCat, setAddingCat] = useState(false);
  const addingCatRef = useRef(false);

  const [editingCatId, setEditingCatId] = useState<number | null>(null);
  const [editingCatName, setEditingCatName] = useState('');
  const [savingCatRename, setSavingCatRename] = useState(false);

  const [reordering, setReordering] = useState(false);
  const [openMenuKey, setOpenMenuKey] = useState<string | null>(null);

  const [selectedCategoryId, setSelectedCategoryId] = useState<number | null>(null);
  const [channelDialog, setChannelDialog] = useState<ChannelDialogState>(null);
  const [pendingDelete, setPendingDelete] = useState<PendingDelete>(null);
  const [deleting, setDeleting] = useState(false);
  const [logoutConfirmOpen, setLogoutConfirmOpen] = useState(false);

  // Sync top section when navigated from RecordSheet / AssetsPage
  useEffect(() => {
    if (shell.settingsSection === 'channels') {
      setSection('channels');
    } else if (shell.settingsSection === 'categories') {
      setSection('categories');
    }
  }, [shell.settingsSection]);

  const userCategories = useMemo(
    () =>
      categories
        .filter((c) => c.type === catType)
        .sort((a, b) => a.sort_order - b.sort_order || a.id - b.id),
    [categories, catType]
  );

  const systemCategories = useMemo(
    () =>
      categories
        .filter((c) => c.type === 'system')
        .sort((a, b) => a.sort_order - b.sort_order || a.id - b.id),
    [categories]
  );

  const selectedCategory = userCategories.find((c) => c.id === selectedCategoryId) ?? null;

  const assetChannels = useMemo(
    () =>
      paymentMethods
        .filter((p) => p.type === 'asset')
        .sort((a, b) => a.sort_order - b.sort_order || a.id - b.id),
    [paymentMethods]
  );

  const liabilityChannels = useMemo(
    () =>
      paymentMethods
        .filter((p) => p.type === 'liability')
        .sort((a, b) => a.sort_order - b.sort_order || a.id - b.id),
    [paymentMethods]
  );

  const handleAddCategory = async (e: FormEvent) => {
    e.preventDefault();
    if (addingCatRef.current) return;
    const trimmed = newCatName.trim();
    if (!trimmed) return;
    if (userCategories.some((c) => c.name === trimmed)) {
      showToast('error', `已存在同名${catType === 'income' ? '收入' : '支出'}分类`);
      return;
    }

    addingCatRef.current = true;
    setAddingCat(true);
    try {
      const nextOrder =
        userCategories.reduce((max, c) => Math.max(max, c.sort_order), 0) + 1;
      await api.createCategory(trimmed, nextOrder, catType);
      setNewCatName('');
      showToast('success', '分类已添加');
      await onConfigMutated();
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : '添加分类失败');
    } finally {
      addingCatRef.current = false;
      setAddingCat(false);
    }
  };

  const handleToggleExcludeFromStats = async (cat: Category) => {
    if (cat.type === 'system') return;
    const nextVal = !cat.exclude_from_stats;
    try {
      await api.updateCategory(cat.id, cat.name, cat.sort_order, cat.type, nextVal);
      showToast('success', nextVal ? '已设为不计入统计' : '已恢复计入统计');
      await onConfigMutated();
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : '更新分类失败');
    }
  };

  const startRenameCategory = (cat: Category) => {
    setEditingCatId(cat.id);
    setEditingCatName(cat.name);
  };

  const commitRenameCategory = async (cat: Category) => {
    if (savingCatRename || cat.type === 'system') return;
    const trimmed = editingCatName.trim();
    if (!trimmed) {
      showToast('error', '分类名称不能为空');
      return;
    }
    if (trimmed === cat.name) {
      setEditingCatId(null);
      return;
    }
    if (userCategories.some((c) => c.id !== cat.id && c.name === trimmed)) {
      showToast('error', '同类型下已存在重名分类');
      return;
    }
    setSavingCatRename(true);
    try {
      await api.updateCategory(
        cat.id,
        trimmed,
        cat.sort_order,
        cat.type,
        cat.exclude_from_stats
      );
      setEditingCatId(null);
      showToast('success', '分类已重命名');
      await onConfigMutated();
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : '重命名失败');
    } finally {
      setSavingCatRename(false);
    }
  };

  const handleMoveCategory = async (cat: Category, direction: -1 | 1) => {
    if (reordering || cat.type === 'system') return;
    const idx = userCategories.findIndex((c) => c.id === cat.id);
    const swapIdx = idx + direction;
    if (idx < 0 || swapIdx < 0 || swapIdx >= userCategories.length) return;
    const target = userCategories[swapIdx];
    if (target.type === 'system') return;

    const orderA = cat.sort_order;
    const orderB = target.sort_order === orderA ? orderA + direction : target.sort_order;

    setReordering(true);
    try {
      await api.updateCategory(cat.id, cat.name, orderB, cat.type, cat.exclude_from_stats);
      try {
        await api.updateCategory(
          target.id,
          target.name,
          orderA,
          target.type,
          target.exclude_from_stats
        );
      } catch (err) {
        await api
          .updateCategory(cat.id, cat.name, orderA, cat.type, cat.exclude_from_stats)
          .catch(() => {});
        throw err;
      }
      await onConfigMutated();
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : '调整排序失败');
    } finally {
      setReordering(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!pendingDelete) return;
    setDeleting(true);
    try {
      if (pendingDelete.kind === 'category') {
        await api.deleteCategory(pendingDelete.item.id);
        if (selectedCategoryId === pendingDelete.item.id) setSelectedCategoryId(null);
        showToast('success', '分类已删除');
      } else if (pendingDelete.kind === 'tag') {
        await api.deleteTag(pendingDelete.item.id);
        showToast('success', '标签已删除');
      } else {
        await api.deletePaymentMethod(pendingDelete.item.id);
        showToast('success', '渠道已删除');
      }
      setPendingDelete(null);
      await onConfigMutated();
    } catch (err) {
      setPendingDelete(null);
      showToast('error', formatDeleteConflict(err, '删除失败'));
    } finally {
      setDeleting(false);
    }
  };

  const isInitialLoading = configLoading && !configLoaded && categories.length === 0;
  const isInitialError = Boolean(configError) && !configLoaded && categories.length === 0;

  const tagInspectorProps = {
    onRequestDeleteTag: (tag: Tag) => setPendingDelete({ kind: 'tag', item: tag }),
    onMutated: onConfigMutated,
    showToast,
  };
  return (
    <>
      <PageHeader title="设置" actions={
        <SegmentedControl
          items={[{ key: 'categories', label: '分类与标签' }, { key: 'channels', label: '渠道与账户' }]}
          value={section}
          onChange={(k) => setSection(k as TopSection)}
          ariaLabel="设置分区"
        />
      } />
      <div className={`${PAGE_WIDTH} space-y-5`}>

      {isInitialLoading ? (
        <SkeletonList groups={2} />
      ) : isInitialError ? (
        <ErrorState
          title="配置加载失败"
          message={configError!}
          onRetry={() => void refreshConfig()}
        />
      ) : section === 'categories' ? (
        <div className="space-y-4">
          {/* Expense / Income sub-switch + inline add */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <PillTabs items={[{ key: 'expense', label: '支出分类' }, { key: 'income', label: '收入分类' }]} value={catType} ariaLabel="分类类型" onChange={(type) => {
              if (type === catType) return;
              setCatType(type);
              setSelectedCategoryId(null);
              setEditingCatId(null);
            }} />

            <form
              onSubmit={(e) => void handleAddCategory(e)}
              className="flex items-center gap-2 flex-1 sm:max-w-[320px]"
            >
              <input
                type="text"
                value={newCatName}
                onChange={(e) => setNewCatName(e.target.value)}
                placeholder={`新增${catType === 'income' ? '收入' : '支出'}分类`}
                aria-label="新增分类名称"
                className="flex-1 min-w-0 h-[44px] px-4 rounded-[var(--r-pill)] bg-[var(--bg-surface)] shadow-[var(--shadow-card)] text-[14px] text-[var(--fg-primary)] placeholder:text-[var(--fg-tertiary)] outline-none focus:ring-2 focus:ring-[var(--accent-soft)] transition-shadow"
              />
              <Button
                type="submit"
                variant="primary"
                size="sm"
                loading={addingCat}
                disabled={!newCatName.trim()}
              >
                <PlusIcon size={15} />
                <span>添加</span>
              </Button>
            </form>
          </div>

          <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_320px]">
          <div className="min-w-0 space-y-4">
          <GroupedCard>
            {userCategories.length === 0 ? (
              <div className="px-4 py-8 text-center text-[13.5px] text-[var(--label-secondary)]">
                暂无{catType === 'income' ? '收入' : '支出'}分类
              </div>
            ) : (
              userCategories.map((cat, idx) => {
                const isEditing = editingCatId === cat.id;
                return (
                  <div
                    key={cat.id}
                    onClick={() => {
                      if (!isEditing) setSelectedCategoryId(cat.id);
                    }}
                    className={`relative flex items-center justify-between gap-3 px-4 py-3 transition-colors hover:bg-[var(--bg-panel)] after:pointer-events-none after:absolute after:bottom-0 after:left-4 after:right-16 after:h-px after:bg-[var(--separator)] last:after:hidden ${selectedCategoryId === cat.id ? 'bg-[var(--bg-panel)]' : ''}`}
                  >
                    {isEditing ? (
                      <div
                        className="flex items-center gap-2 flex-1 min-w-0"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <input
                          type="text"
                          value={editingCatName}
                          autoFocus
                          aria-label="重命名分类"
                          onChange={(e) => setEditingCatName(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              void commitRenameCategory(cat);
                            } else if (e.key === 'Escape') {
                              e.stopPropagation();
                              setEditingCatId(null);
                            }
                          }}
                          className="flex-1 min-w-0 h-9 px-3 rounded-lg bg-[var(--bg-grouped)] border border-[var(--accent)] text-[14.5px] text-[var(--label-primary)] outline-none focus:ring-2 focus:ring-[var(--accent-soft)] transition-shadow"
                        />
                        <IconButton
                          label="保存重命名"
                          disabled={savingCatRename}
                          onClick={() => void commitRenameCategory(cat)}
                        >
                          <CheckIcon size={16} />
                        </IconButton>
                        <IconButton label="取消重命名" onClick={() => setEditingCatId(null)}>
                          <CloseIcon size={16} />
                        </IconButton>
                      </div>
                    ) : (
                      <>
                        <button type="button" aria-pressed={selectedCategoryId === cat.id} onClick={() => setSelectedCategoryId(cat.id)} className="min-w-0 flex-1 text-left">
                          <div className="flex items-center gap-2 min-w-0">
                            <span className="text-[15px] font-medium text-[var(--label-primary)] truncate">
                              {cat.name}
                            </span>
                            {cat.exclude_from_stats && (
                              <Badge tone="neutral">不计入统计</Badge>
                            )}
                          </div>
                           {cat.tags.length > 0 && (
                             <div className="mt-1 flex flex-wrap gap-1">
                               {cat.tags.slice(0, 4).map((tag) => <span key={tag.id} className="max-w-full truncate rounded-full bg-[var(--bg-fill)] px-2 py-0.5 text-[11.5px] text-[var(--label-secondary)]">{tag.name}</span>)}
                               {cat.tags.length > 4 && <span className="px-1 text-[12px] text-[var(--label-secondary)]">+{cat.tags.length - 4}</span>}
                             </div>
                           )}
                        </button>

                        <div
                          className="flex items-center gap-1 flex-shrink-0"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <OverflowMenu
                            label={`分类操作：${cat.name}`}
                            open={openMenuKey === `cat-${cat.id}`}
                            onOpenChange={(next) =>
                              setOpenMenuKey(next ? `cat-${cat.id}` : null)
                            }
                            items={[
                              {
                                label: cat.exclude_from_stats ? '计入统计' : '不计入统计',
                                onSelect: () => void handleToggleExcludeFromStats(cat),
                              },
                              {
                                label: '重命名',
                                onSelect: () => startRenameCategory(cat),
                              },
                              {
                                label: '上移',
                                disabled: reordering || idx <= 0,
                                onSelect: () => void handleMoveCategory(cat, -1),
                              },
                              {
                                label: '下移',
                                disabled: reordering || idx >= userCategories.length - 1,
                                onSelect: () => void handleMoveCategory(cat, 1),
                              },
                              'divider',
                              {
                                label: '删除',
                                tone: 'danger',
                                onSelect: () => setPendingDelete({ kind: 'category', item: cat }),
                              },
                            ]}
                          />
                          <ChevronRightIcon
                            size={16}
                            className="text-[var(--label-tertiary)] pointer-events-none"
                          />
                        </div>
                      </>
                    )}
                  </div>
                );
              })
            )}
          </GroupedCard>

          {/* Read-only system categories */}
          {systemCategories.length > 0 && (
            <section aria-label="系统内置分类" className="space-y-1.5">
              <h3 className="m-0 px-1.5 text-[13px] font-semibold text-[var(--label-secondary)]">
                系统内置分类
              </h3>
              <GroupedCard className="space-y-1">
                {systemCategories.map((cat) => (
                  <div
                    key={cat.id}
                    className="flex items-center justify-between gap-3 px-4 py-3"
                  >
                    <span className="text-[14.5px] font-medium text-[var(--label-primary)]">
                      {cat.name}
                    </span>
                    <Badge tone="neutral">系统内置</Badge>
                  </div>
                ))}
              </GroupedCard>
            </section>
          )}
          </div>
          {desktop && (
            <section aria-label="细分标签" className="min-w-0 rounded-[var(--r-lg)] bg-[var(--bg-surface)] shadow-[var(--shadow-card)] p-5">
              <h2 className="break-words text-[16px] font-semibold">{selectedCategory ? `${selectedCategory.name} · 细分标签` : '细分标签'}</h2>
              {selectedCategory && <TagInspectorContent key={selectedCategory.id} category={selectedCategory} {...tagInspectorProps} />}
            </section>
          )}
          </div>
        </div>
      ) : (
        /* Channels & Accounts section: 2 columns desktop / stacked mobile */
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-start">
          <ChannelPanel
            title="资产渠道"
            items={assetChannels}
            openMenuKey={openMenuKey}
            onOpenMenuChange={setOpenMenuKey}
            onAdd={() => setChannelDialog({ mode: 'create', defaultType: 'asset' })}
            onEdit={(ch) => setChannelDialog({ mode: 'edit', channel: ch })}
            onDelete={(ch) => setPendingDelete({ kind: 'channel', item: ch })}
          />
          <ChannelPanel
            title="负债渠道"
            items={liabilityChannels}
            openMenuKey={openMenuKey}
            onOpenMenuChange={setOpenMenuKey}
            onAdd={() => setChannelDialog({ mode: 'create', defaultType: 'liability' })}
            onEdit={(ch) => setChannelDialog({ mode: 'edit', channel: ch })}
            onDelete={(ch) => setPendingDelete({ kind: 'channel', item: ch })}
          />
        </div>
      )}

      <ExchangeRateCard />

      {/* Native-only server connection card (strictly hidden on Web) */}
      {isNative && (
        <NativeConnectionCard
          serverUrl={session.serverUrl}
          isInsecureLocalHttp={session.isInsecureLocalHttp}
          onUpdateServer={async (rawUrl) => {
            await session.updateServer(rawUrl);
            showToast('info', '服务器地址已更新，请重新解锁');
          }}
        />
      )}

      {/* Appearance & Account block */}
      <GroupedCard className="lg:hidden">
        <div className="px-4 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <span className="text-[14.5px] font-medium text-[var(--label-primary)]">外观主题</span>
          <SegmentedControl
            items={[
              { key: 'system', label: '跟随系统', icon: <MonitorIcon size={14} /> },
              { key: 'light', label: '浅色', icon: <SunIcon size={14} /> },
              { key: 'dark', label: '深色', icon: <MoonIcon size={14} /> },
            ]}
            value={prefs.themeMode}
            onChange={(k) => prefs.setThemeMode(k as ThemeMode)}
            ariaLabel="外观主题"
            className="w-full sm:w-auto [&_svg]:hidden min-[360px]:[&_svg]:block"
          />
        </div>

        <div className="px-4 py-3.5 flex items-center justify-between gap-3">
          <span className="text-[14.5px] font-medium text-[var(--label-primary)]">会话管理</span>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => setLogoutConfirmOpen(true)}
          >
            <LogOutIcon size={15} />
            <span>退出登录</span>
          </Button>
        </div>
      </GroupedCard>

      </div>
      {!desktop && section === 'categories' && selectedCategory && (
        <TagDrawer category={selectedCategory} onClose={() => setSelectedCategoryId(null)} {...tagInspectorProps} />
      )}

      {/* Channel Create / Edit Dialog */}
      {channelDialog && (
        <ChannelDialog
          state={channelDialog}
          nextSortOrder={
            paymentMethods.reduce((max, p) => Math.max(max, p.sort_order), 0) + 1
          }
          onClose={() => setChannelDialog(null)}
          onSaved={async () => {
            setChannelDialog(null);
            await onConfigMutated();
          }}
          showToast={showToast}
        />
      )}

      {/* Entity Delete Confirmation */}
      <ConfirmDialog
        open={Boolean(pendingDelete)}
        title={
          pendingDelete?.kind === 'category'
            ? '删除分类'
            : pendingDelete?.kind === 'tag'
              ? '删除标签'
              : '删除渠道'
        }
        description="删除后不可恢复。"
        detail={pendingDelete?.item.name}
        confirmLabel="删除"
        cancelLabel="取消"
        tone="danger"
        loading={deleting}
        onConfirm={() => void handleConfirmDelete()}
        onCancel={() => setPendingDelete(null)}
      />

      {/* Logout Confirmation */}
      <ConfirmDialog
        open={logoutConfirmOpen}
        title="退出登录"
        description="退出后需要重新输入密码解锁账本。"
        confirmLabel="退出登录"
        cancelLabel="取消"
        tone="danger"
        onConfirm={() => {
          setLogoutConfirmOpen(false);
          void session.logout();
        }}
        onCancel={() => setLogoutConfirmOpen(false)}
      />
    </>
  );
};

interface ChannelPanelProps {
  title: string;
  items: PaymentMethod[];
  openMenuKey: string | null;
  onOpenMenuChange: (key: string | null) => void;
  onAdd: () => void;
  onEdit: (ch: PaymentMethod) => void;
  onDelete: (ch: PaymentMethod) => void;
}

const ChannelPanel: FC<ChannelPanelProps> = ({
  title,
  items,
  openMenuKey,
  onOpenMenuChange,
  onAdd,
  onEdit,
  onDelete,
}) => (
  <GroupedCard>
    <div className="flex items-center justify-between px-4 py-3 border-b border-[var(--separator)] rounded-t-2xl">
      <div className="flex items-baseline gap-2">
        <h2 className="m-0 text-[15px] font-semibold text-[var(--label-primary)]">{title}</h2>
        <span className="text-[12px] text-[var(--label-tertiary)]">{items.length} 个</span>
      </div>
      <Button variant="tinted" size="sm" onClick={onAdd}>
        <PlusIcon size={14} />
        <span>新增</span>
      </Button>
    </div>

    {items.length === 0 ? (
      <div className="px-4 py-8 text-center text-[13.5px] text-[var(--label-secondary)]">
        暂无{title}
      </div>
    ) : (
      <div className="space-y-1">
        {items.map((ch) => (
          <div key={ch.id} className="relative flex items-center justify-between gap-3 px-4 py-3 after:pointer-events-none after:absolute after:bottom-0 after:left-4 after:right-4 after:h-px after:bg-[var(--separator)] last:after:hidden">
            <div className="flex items-center gap-2 min-w-0">
              <span className="text-[15px] font-medium text-[var(--label-primary)] truncate">
                {ch.name}
              </span>
              <Badge tone={ch.type === 'liability' ? 'expense' : 'income'}>
                {ch.type === 'liability' ? '负债' : '资产'}
              </Badge>
            </div>
            <OverflowMenu
              label={`渠道操作：${ch.name}`}
              open={openMenuKey === `ch-${ch.id}`}
              onOpenChange={(next) => onOpenMenuChange(next ? `ch-${ch.id}` : null)}
              items={[
                { label: '编辑', onSelect: () => onEdit(ch) },
                'divider',
                { label: '删除', tone: 'danger', onSelect: () => onDelete(ch) },
              ]}
            />
          </div>
        ))}
      </div>
    )}
  </GroupedCard>
);

interface TagInspectorProps {
  category: Category;
  onRequestDeleteTag: (tag: Tag) => void;
  onMutated: () => Promise<void>;
  showToast: (type: 'success' | 'error' | 'info', msg: string) => void;
}

function TagDrawer({ onClose, ...props }: TagInspectorProps & { onClose: () => void }) {
  return (
    <SheetDialog open onClose={onClose} variant="drawer" title={`${props.category.name} · 细分标签`}>
      <TagInspectorContent key={props.category.id} {...props} />
    </SheetDialog>
  );
}

const TagInspectorContent: FC<TagInspectorProps> = ({
  category,
  onRequestDeleteTag,
  onMutated,
  showToast,
}) => {
  const [newTagName, setNewTagName] = useState('');
  const [addingTag, setAddingTag] = useState(false);
  const addingTagRef = useRef(false);

  const [editingTagId, setEditingTagId] = useState<number | null>(null);
  const [editingTagName, setEditingTagName] = useState('');
  const [savingTag, setSavingTag] = useState(false);

  const handleAddTag = async (e: FormEvent) => {
    e.preventDefault();
    if (addingTagRef.current) return;
    const trimmed = newTagName.trim();
    if (!trimmed) return;
    if (category.tags.some((t) => t.name === trimmed)) {
      showToast('error', '该分类下已存在同名标签');
      return;
    }

    addingTagRef.current = true;
    setAddingTag(true);
    try {
      const nextOrder =
        category.tags.reduce((max, t) => Math.max(max, t.sort_order), 0) + 1;
      await api.createTag(category.id, trimmed, nextOrder);
      setNewTagName('');
      showToast('success', '标签已添加');
      await onMutated();
    } catch (err) {
      // Preserve draft text on failure
      showToast('error', err instanceof Error ? err.message : '添加标签失败');
    } finally {
      addingTagRef.current = false;
      setAddingTag(false);
    }
  };

  const commitRenameTag = async (tag: Tag) => {
    if (savingTag) return;
    const trimmed = editingTagName.trim();
    if (!trimmed) {
      showToast('error', '标签名称不能为空');
      return;
    }
    if (trimmed === tag.name) {
      setEditingTagId(null);
      return;
    }
    if (category.tags.some((t) => t.id !== tag.id && t.name === trimmed)) {
      showToast('error', '该分类下已存在重名标签');
      return;
    }

    setSavingTag(true);
    try {
      await api.updateTag(tag.id, trimmed, tag.sort_order);
      setEditingTagId(null);
      showToast('success', '标签已重命名');
      await onMutated();
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : '重命名失败');
    } finally {
      setSavingTag(false);
    }
  };

  return (
    <div className="space-y-4 pt-4">
          {/* Top add-tag form: input intentionally stays enabled while submitting to avoid dropping focus */}
          <form onSubmit={(e) => void handleAddTag(e)} className="flex items-center gap-2">
            <input
              type="text"
              value={newTagName}
              onChange={(e) => setNewTagName(e.target.value)}
              placeholder="新增细分标签"
              aria-label="新增细分标签"
              className="flex-1 min-w-0 h-10 px-3.5 rounded-xl bg-[var(--bg-grouped)] text-[14.5px] text-[var(--label-primary)] placeholder:text-[var(--label-tertiary)] outline-none focus:border-[var(--accent)] focus:ring-2 focus:ring-[var(--accent-soft)] transition-shadow"
            />
            <Button
              type="submit"
              variant="primary"
              size="sm"
              loading={addingTag}
              disabled={!newTagName.trim()}
            >
              添加
            </Button>
          </form>

          {category.tags.length === 0 ? (
            <div className="py-10 text-center text-[13.5px] text-[var(--label-secondary)]">
              暂无细分标签
            </div>
          ) : (
            <div className="space-y-1 rounded-[16px] bg-[var(--bg-panel)] px-2">
              {category.tags.map((tag) => {
                const isEditing = editingTagId === tag.id;
                return (
                  <div
                    key={tag.id}
                    className="flex items-center justify-between gap-2 px-4 py-2.5 min-h-[48px]"
                  >
                    {isEditing ? (
                      <div className="flex items-center gap-1.5 flex-1 min-w-0">
                        <input
                          type="text"
                          value={editingTagName}
                          autoFocus
                          aria-label="编辑标签名称"
                          onChange={(e) => setEditingTagName(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              void commitRenameTag(tag);
                            } else if (e.key === 'Escape') {
                              e.stopPropagation();
                              setEditingTagId(null);
                            }
                          }}
                          className="flex-1 min-w-0 h-9 px-3 rounded-lg bg-[var(--bg-grouped)] border border-[var(--accent)] text-[14px] text-[var(--label-primary)] outline-none focus:ring-2 focus:ring-[var(--accent-soft)] transition-shadow"
                        />
                        <IconButton
                          label="保存标签名称"
                          disabled={savingTag}
                          onClick={() => void commitRenameTag(tag)}
                        >
                          <CheckIcon size={16} />
                        </IconButton>
                        <IconButton label="取消编辑标签" onClick={() => setEditingTagId(null)}>
                          <CloseIcon size={16} />
                        </IconButton>
                      </div>
                    ) : (
                      <>
                        <span className="text-[14.5px] font-medium text-[var(--label-primary)] truncate">
                          {tag.name}
                        </span>
                        <div className="flex items-center gap-0.5 flex-shrink-0">
                          <IconButton
                            label={`重命名标签：${tag.name}`}
                            onClick={() => {
                              setEditingTagId(tag.id);
                              setEditingTagName(tag.name);
                            }}
                          >
                            <EditIcon size={15} />
                          </IconButton>
                          <IconButton
                            label={`删除标签：${tag.name}`}
                            tone="danger"
                            onClick={() => onRequestDeleteTag(tag)}
                          >
                            <TrashIcon size={15} />
                          </IconButton>
                        </div>
                      </>
                    )}
                  </div>
                );
              })}
            </div>
          )}
    </div>
  );
};

interface ChannelDialogProps {
  state: NonNullable<ChannelDialogState>;
  nextSortOrder: number;
  onClose: () => void;
  onSaved: () => Promise<void>;
  showToast: (type: 'success' | 'error' | 'info', msg: string) => void;
}

const ChannelDialog: FC<ChannelDialogProps> = ({
  state,
  nextSortOrder,
  onClose,
  onSaved,
  showToast,
}) => {
  const isEdit = state.mode === 'edit';
  const [name, setName] = useState(isEdit ? state.channel.name : '');
  const [type, setType] = useState<'asset' | 'liability'>(
    isEdit ? state.channel.type : state.defaultType
  );
  const [initialBalanceStr, setInitialBalanceStr] = useState(
    isEdit ? String(state.channel.initial_balance) : '0'
  );
  const [creditLimitStr, setCreditLimitStr] = useState(
    isEdit ? String(state.channel.credit_limit) : '0'
  );
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    const trimmed = name.trim();
    if (!trimmed) {
      setError('请输入渠道名称');
      return;
    }

    const parsedBalance = initialBalanceStr.trim() ? Number(initialBalanceStr.trim()) : 0;
    if (!Number.isFinite(parsedBalance) || parsedBalance < 0) {
      setError(type === 'liability' ? '初始欠款需为非负数字' : '初始余额需为非负数字');
      return;
    }

    const parsedLimit =
      type === 'liability'
        ? creditLimitStr.trim()
          ? Number(creditLimitStr.trim())
          : 0
        : 0;
    if (!Number.isFinite(parsedLimit) || parsedLimit < 0) {
      setError('授信额度需为非负数字');
      return;
    }

    setSubmitting(true);
    setError(null);
    try {
      if (isEdit) {
        await api.updatePaymentMethod(
          state.channel.id,
          trimmed,
          state.channel.sort_order,
          type,
          Math.round(parsedBalance * 100) / 100,
          Math.round(parsedLimit * 100) / 100
        );
        showToast('success', '渠道已更新');
      } else {
        await api.createPaymentMethod(
          trimmed,
          nextSortOrder,
          type,
          Math.round(parsedBalance * 100) / 100,
          Math.round(parsedLimit * 100) / 100
        );
        showToast('success', '渠道已添加');
      }
      await onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : '保存失败');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <SheetDialog
      open
      onClose={onClose}
      title={isEdit ? '编辑渠道' : '新增渠道'}
      locked={submitting}
      footer={
        <div className="flex items-center gap-3">
          <Button
            type="button"
            variant="secondary"
            size="lg"
            disabled={submitting}
            onClick={onClose}
            className="min-w-[100px]"
          >
            取消
          </Button>
          <Button
            type="submit"
            form="channel-form"
            variant="primary"
            size="lg"
            loading={submitting}
            className="flex-1 min-w-0"
          >
            保存
          </Button>
        </div>
      }
    >
      <form
        id="channel-form"
        onSubmit={(e) => void handleSubmit(e)}
        className="px-5 py-4 space-y-4"
        noValidate
      >
        <div className="space-y-1.5">
          <label
            htmlFor="channel-name-input"
            className="block text-[13px] font-medium text-[var(--label-secondary)]"
          >
            渠道名称
          </label>
          <input
            id="channel-name-input"
            type="text"
            value={name}
            disabled={submitting}
            placeholder="例如 招行储蓄卡、招商信用卡"
            onChange={(e) => {
              setName(e.target.value);
              setError(null);
            }}
            className="w-full h-11 px-3.5 rounded-xl bg-[var(--bg-grouped)] text-[15px] text-[var(--label-primary)] outline-none focus:border-[var(--accent)] focus:ring-2 focus:ring-[var(--accent-soft)] transition-shadow"
          />
        </div>

        <div className="space-y-1.5">
          <div className="text-[13px] font-medium text-[var(--label-secondary)]">账户类型</div>
          <SegmentedControl
            items={[
              { key: 'asset', label: '资产账户' },
              { key: 'liability', label: '负债账户' },
            ]}
            value={type}
            onChange={(k) => setType(k as 'asset' | 'liability')}
            disabled={submitting}
            className="w-full"
            ariaLabel="账户类型"
          />
        </div>

        <div className="space-y-1.5">
          <label
            htmlFor="channel-balance-input"
            className="block text-[13px] font-medium text-[var(--label-secondary)]"
          >
            {type === 'liability' ? '初始欠款 (¥)' : '初始余额 (¥)'}
          </label>
          <input
            id="channel-balance-input"
            type="text"
            inputMode="decimal"
            value={initialBalanceStr}
            disabled={submitting}
            onChange={(e) => {
              setInitialBalanceStr(e.target.value);
              setError(null);
            }}
            className="w-full h-11 px-3.5 rounded-xl bg-[var(--bg-grouped)] text-[15px] text-[var(--label-primary)] tabular-nums outline-none focus:border-[var(--accent)] focus:ring-2 focus:ring-[var(--accent-soft)] transition-shadow"
          />
        </div>

        {type === 'liability' && (
          <div className="space-y-1.5">
            <label
              htmlFor="channel-limit-input"
              className="block text-[13px] font-medium text-[var(--label-secondary)]"
            >
              授信额度 (¥)
            </label>
            <input
              id="channel-limit-input"
              type="text"
              inputMode="decimal"
              value={creditLimitStr}
              disabled={submitting}
              onChange={(e) => {
                setCreditLimitStr(e.target.value);
                setError(null);
              }}
              className="w-full h-11 px-3.5 rounded-xl bg-[var(--bg-grouped)] text-[15px] text-[var(--label-primary)] tabular-nums outline-none focus:border-[var(--accent)] focus:ring-2 focus:ring-[var(--accent-soft)] transition-shadow"
            />
          </div>
        )}

        {error && (
          <p
            role="alert"
            className="m-0 rounded-xl px-3.5 py-2.5 bg-[var(--tone-expense-soft)] text-[13px] font-medium text-[var(--tone-expense)]"
          >
            {error}
          </p>
        )}
      </form>
    </SheetDialog>
  );
};

const ExchangeRateCard: FC = () => {
  const { exchangeRate, exchangeRateSaving, updateExchangeRate, syncExchangeRate, showToast } = useLedger();
  const [draft, setDraft] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [action, setAction] = useState<'save' | 'sync' | null>(null);
  const input = draft ?? exchangeRate.usd_cny.toFixed(4);

  useEffect(() => {
    setDraft(null);
    setError(null);
  }, [exchangeRate.usd_cny, exchangeRate.updated_at, exchangeRate.source]);

  const save = async (event: FormEvent) => {
    event.preventDefault();
    if (exchangeRateSaving) return;
    const value = Number(input.trim());
    if (!/^\d+(?:\.\d*)?$/.test(input.trim()) || !Number.isFinite(value) || value < 1 || value > 100) {
      setError('请输入 1.0000 至 100.0000 之间的汇率');
      return;
    }
    setError(null);
    setAction('save');
    const ok = await updateExchangeRate(value);
    setDraft(null);
    setAction(null);
    if (ok) showToast('success', '汇率已保存');
  };

  const sync = async () => {
    if (exchangeRateSaving) return;
    setAction('sync');
    const ok = await syncExchangeRate();
    if (ok) {
      setDraft(null);
      setError(null);
      showToast('success', '汇率已同步');
    }
    setAction(null);
  };

  return (
    <section aria-labelledby="exchange-rate-title">
      <GroupedCard className="space-y-3 p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
          <div className="min-w-0">
            <h2 id="exchange-rate-title" className="m-0 text-[15px] font-semibold text-[var(--label-primary)]">汇率设置</h2>
            <p className="m-0 mt-0.5 text-[12px] text-[var(--label-secondary)]">USD → CNY</p>
          </div>
          <Button size="sm" variant="tinted" className="min-h-11 lg:min-h-8" disabled={exchangeRateSaving} loading={action === 'sync'} onClick={() => void sync()}>
            <RefreshIcon size={15} />
            同步最新汇率
          </Button>
        </div>
        <form className="space-y-1.5" onSubmit={(event) => void save(event)} noValidate>
          <div className="flex items-center gap-2 sm:max-w-xs">
            <div className="flex h-11 min-w-0 flex-1 items-center gap-2 rounded-xl bg-[var(--bg-grouped)] px-3 focus-within:border-[var(--accent)] focus-within:ring-2 focus-within:ring-[var(--accent-soft)]">
              <label htmlFor="exchange-rate-input" className="shrink-0 text-[13px] font-medium text-[var(--label-secondary)]">1 USD = ¥</label>
              <input
                id="exchange-rate-input"
                type="text"
                inputMode="decimal"
                autoComplete="off"
                value={input}
                disabled={exchangeRateSaving}
                aria-invalid={Boolean(error)}
                aria-describedby={error ? 'exchange-rate-error' : undefined}
                className="h-full w-full min-w-0 bg-transparent text-[16px] tabular-nums text-[var(--label-primary)] outline-none lg:text-[15px]"
                onChange={(event) => { setDraft(event.target.value); setError(null); }}
              />
            </div>
            <Button variant="secondary" type="submit" size="sm" className="min-h-11" disabled={exchangeRateSaving} loading={action === 'save'}>保存</Button>
          </div>
          {error && <p id="exchange-rate-error" role="alert" className="m-0 text-[12px] text-[var(--tone-expense)]">{error}</p>}
        </form>
        <p className="m-0 text-[12px] tabular-nums text-[var(--label-secondary)]">
          {exchangeRate.updated_at
            ? <>最近更新 <time dateTime={exchangeRate.updated_at}>{toLocalInputValue(exchangeRate.updated_at).replace('T', ' ')}</time></>
            : '当前使用默认参考汇率'}
        </p>
      </GroupedCard>
    </section>
  );
};

interface NativeConnectionCardProps {
  serverUrl: string | null;
  isInsecureLocalHttp: boolean;
  onUpdateServer: (rawUrl: string) => Promise<void>;
}

const NativeConnectionCard: FC<NativeConnectionCardProps> = ({
  serverUrl,
  isInsecureLocalHttp,
  onUpdateServer,
}) => {
  const [editing, setEditing] = useState(false);
  const [urlInput, setUrlInput] = useState(serverUrl ?? '');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    if (saving) return;
    try {
      validateServerUrlPolicy(urlInput);
    } catch (err) {
      setError(err instanceof Error ? err.message : '服务器地址无效');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await onUpdateServer(urlInput);
      setEditing(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : '更新服务器失败');
    } finally {
      setSaving(false);
    }
  };

  return (
    <GroupedCard className="p-4 space-y-3">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <ServerIcon size={17} className="text-[var(--accent-text)]" />
          <h3 className="m-0 text-[15px] font-semibold text-[var(--label-primary)]">
            连接与服务器
          </h3>
        </div>
        <Badge tone={isInsecureLocalHttp ? 'warning' : 'income'}>
          {isInsecureLocalHttp ? '局域网明文连接' : 'HTTPS 安全连接'}
        </Badge>
      </div>

      {!editing ? (
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="text-[13.5px] font-medium text-[var(--label-primary)] truncate">
              {serverUrl || '未配置服务器'}
            </div>
            <div className="text-[12px] text-[var(--label-tertiary)] mt-0.5">
              版本 {APP_VERSION}
            </div>
          </div>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => {
              setUrlInput(serverUrl ?? '');
              setError(null);
              setEditing(true);
            }}
          >
            切换服务器
          </Button>
        </div>
      ) : (
        <form onSubmit={(e) => void handleSave(e)} className="space-y-2.5" noValidate>
          <input
            type="url"
            value={urlInput}
            onChange={(e) => {
              setUrlInput(e.target.value);
              setError(null);
            }}
            placeholder="https://ledger.example.com"
            aria-label="服务器地址"
            className="w-full h-10 px-3.5 rounded-xl bg-[var(--bg-grouped)] text-[14px] text-[var(--label-primary)] outline-none focus:border-[var(--accent)] focus:ring-2 focus:ring-[var(--accent-soft)] transition-shadow"
          />
          {error && (
            <p role="alert" className="m-0 text-[12.5px] text-[var(--tone-expense)]">
              {error}
            </p>
          )}
          <div className="flex items-center justify-end gap-2">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => setEditing(false)}
            >
              取消
            </Button>
            <Button type="submit" variant="primary" size="sm" loading={saving}>
              保存并重连
            </Button>
          </div>
        </form>
      )}
    </GroupedCard>
  );
};
