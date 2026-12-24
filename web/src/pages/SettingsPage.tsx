import { useEffect, useMemo, useRef, useState } from 'react';
import type { FC } from 'react';
import { api } from '../lib/api';
import type { Category, CSVImportResult, PaymentMethod, Tag, TransactionTemplate } from '../lib/api';
import { formatMoney } from '../lib/format';
import { isNativePlatform } from '../native/platform';
import { validateServerUrlPolicy } from '../native/serverUrl';
import { useAppShell } from '../components/AppShell';
import type { SettingsSection } from '../components/AppShell';
import {
  BookmarkIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  ChevronUpIcon,
  DownloadIcon,
  EditIcon,
  LockIcon,
  LogoutIcon,
  MonitorIcon,
  MoonIcon,
  PlusIcon,
  RefreshIcon,
  ServerIcon,
  SunIcon,
  TagIcon,
  TrashIcon,
  UploadIcon,
} from '../components/Icons';
import {
  Badge,
  Button,
  CapsuleTabs,
  ConfirmDialog,
  ErrorState,
  GroupedCard,
  OverflowMenu,
  PageHeader,
  SelectField,
  SheetDialog,
  Skeleton,
} from '../components/primitives';
import { useLedger } from '../state/LedgerContext';
import { usePreferences } from '../state/PreferencesContext';
import type { ThemeMode } from '../state/PreferencesContext';
import { useSession } from '../state/SessionContext';
import { parsePositiveAmount } from './recordRules';

const APP_VERSION = import.meta.env.VITE_APP_VERSION || 'dev';

function useIsExpandedViewport(): boolean {
  const [expanded, setExpanded] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 840 : true
  );
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onResize = () => setExpanded(window.innerWidth >= 840);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);
  return expanded;
}

export const SettingsPage: FC = () => {
  const {
    categories,
    paymentMethods,
    configLoading,
    configLoaded,
    configError,
    exchangeRate,
    exchangeRateSaving,
    updateExchangeRate,
    syncExchangeRate,
    templates,
    refreshConfig,
    onConfigMutated,
    onTemplatesMutated,
    showToast,
  } = useLedger();
  const { settingsSection } = useAppShell();
  const { themeMode, setThemeMode } = usePreferences();
  const { serverUrl, isInsecureLocalHttp, updateServer, logout } = useSession();

  const native = isNativePlatform();
  const isExpanded = useIsExpandedViewport();

  const [section, setSection] = useState<SettingsSection>(settingsSection);
  useEffect(() => {
    setSection(settingsSection);
  }, [settingsSection]);

  // Category state
  const [catFilter, setCatFilter] = useState<'expense' | 'income'>('expense');
  const [activeCategoryId, setActiveCategoryId] = useState<number | null>(null);
  const [mobileTagDrawerOpen, setMobileTagDrawerOpen] = useState(false);
  const [newCatName, setNewCatName] = useState('');
  const [creatingCat, setCreatingCat] = useState(false);
  const [renamingCatId, setRenamingCatId] = useState<number | null>(null);
  const [renameCatValue, setRenameCatValue] = useState('');

  // Tag state
  const [newTagName, setNewTagName] = useState('');
  const tagSubmitLockRef = useRef(false);
  const [renamingTagId, setRenamingTagId] = useState<number | null>(null);
  const [renameTagValue, setRenameTagValue] = useState('');

  // Channel dialog state
  const [channelDialogOpen, setChannelDialogOpen] = useState(false);
  const [editingChannel, setEditingChannel] = useState<PaymentMethod | null>(null);
  const [channelType, setChannelType] = useState<'asset' | 'liability'>('asset');
  const [channelName, setChannelName] = useState('');
  const [channelInitial, setChannelInitial] = useState('0');
  const [channelLimit, setChannelLimit] = useState('0');
  const [channelError, setChannelError] = useState('');
  const [channelBusy, setChannelBusy] = useState(false);

  // Template dialog state
  const [tplDialogOpen, setTplDialogOpen] = useState(false);
  const [editingTpl, setEditingTpl] = useState<TransactionTemplate | null>(null);
  const [tplName, setTplName] = useState('');
  const [tplType, setTplType] = useState<'expense' | 'income'>('expense');
  const [tplAmount, setTplAmount] = useState('');
  const [tplCatId, setTplCatId] = useState('');
  const [tplTagId, setTplTagId] = useState('');
  const [tplPmId, setTplPmId] = useState('');
  const [tplDesc, setTplDesc] = useState('');
  const [tplBusy, setTplBusy] = useState(false);

  // Exchange rate input
  const [rateInput, setRateInput] = useState(exchangeRate.usd_cny.toFixed(4));
  useEffect(() => {
    setRateInput(exchangeRate.usd_cny.toFixed(4));
  }, [exchangeRate.usd_cny]);

  // Native server update
  const [serverInput, setServerInput] = useState(serverUrl ?? '');
  useEffect(() => {
    setServerInput(serverUrl ?? '');
  }, [serverUrl]);
  const [serverBusy, setServerBusy] = useState(false);
  const [exportingKind, setExportingKind] = useState<'csv' | 'json' | 'db' | null>(null);
  const csvFileInputRef = useRef<HTMLInputElement | null>(null);
  const [importCsvText, setImportCsvText] = useState<string>('');
  const [importFileName, setImportFileName] = useState<string>('');
  const [importPreview, setImportPreview] = useState<CSVImportResult | null>(null);
  const [importBusy, setImportBusy] = useState(false);

  const handleExport = async (kind: 'csv' | 'json' | 'db') => {
    setExportingKind(kind);
    try {
      const filename = await api.downloadExport(kind);
      showToast('success', `已导出 ${filename}`);
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : '导出失败');
    } finally {
      setExportingKind(null);
    }
  };

  const handleSelectImportCSV = async (file: File | null) => {
    if (!file) return;
    setImportBusy(true);
    try {
      const text = await file.text();
      const preview = await api.importTransactionsCSV(text, { dryRun: true });
      setImportCsvText(text);
      setImportFileName(file.name);
      setImportPreview(preview);
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : '解析 CSV 失败');
    } finally {
      setImportBusy(false);
      if (csvFileInputRef.current) csvFileInputRef.current.value = '';
    }
  };

  const handleConfirmImportCSV = async () => {
    if (!importCsvText) return;
    setImportBusy(true);
    try {
      const res = await api.importTransactionsCSV(importCsvText, { dryRun: false });
      setImportPreview(null);
      setImportCsvText('');
      showToast('success', `已导入 ${res.imported} 笔账单`);
      await onConfigMutated();
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : '导入失败');
    } finally {
      setImportBusy(false);
    }
  };

  // Shared delete confirmation
  const [pendingDelete, setPendingDelete] = useState<{
    kind: 'category' | 'tag' | 'channel' | 'template';
    id: number;
    name: string;
  } | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [logoutOpen, setLogoutOpen] = useState(false);

  const userCategories = useMemo(
    () =>
      categories
        .filter((c) => c.type === catFilter)
        .sort((a, b) => a.sort_order - b.sort_order || a.id - b.id),
    [categories, catFilter]
  );

  const systemCategories = useMemo(
    () => categories.filter((c) => c.type === 'system'),
    [categories]
  );

  const activeCategory = useMemo(
    () => categories.find((c) => c.id === activeCategoryId) ?? null,
    [categories, activeCategoryId]
  );

  // Desktop master-detail auto-selection (never auto-opens mobile drawer on resize)
  useEffect(() => {
    if (isExpanded) {
      setMobileTagDrawerOpen(false);
    }
    if (!isExpanded || section !== 'categories' || userCategories.length === 0) return;
    const stillVisible = userCategories.some((c) => c.id === activeCategoryId);
    if (!stillVisible) {
      setActiveCategoryId(userCategories[0].id);
    }
  }, [isExpanded, section, userCategories, activeCategoryId]);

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

  // Category actions
  const handleAddCategory = async () => {
    const trimmed = newCatName.trim();
    if (!trimmed) return;
    setCreatingCat(true);
    try {
      const created = await api.createCategory(trimmed, userCategories.length + 1, catFilter);
      setNewCatName('');
      setActiveCategoryId(created.id);
      showToast('success', `已添加分类「${trimmed}」`);
      await onConfigMutated();
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : '添加分类失败');
    } finally {
      setCreatingCat(false);
    }
  };

  const handleRenameCategory = async (cat: Category) => {
    const trimmed = renameCatValue.trim();
    if (!trimmed || trimmed === cat.name) {
      setRenamingCatId(null);
      return;
    }
    try {
      await api.updateCategory(cat.id, trimmed, cat.sort_order, cat.type === 'income' ? 'income' : 'expense', cat.exclude_from_stats);
      setRenamingCatId(null);
      showToast('success', '分类已重命名');
      await onConfigMutated();
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : '重命名失败');
    }
  };

  const handleToggleExclude = async (cat: Category) => {
    try {
      await api.updateCategory(
        cat.id,
        cat.name,
        cat.sort_order,
        cat.type === 'income' ? 'income' : 'expense',
        !cat.exclude_from_stats
      );
      showToast('success', !cat.exclude_from_stats ? '已设为不计入统计' : '已恢复计入统计');
      await onConfigMutated();
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : '更新口径失败');
    }
  };

  const handleReorderCategory = async (cat: Category, dir: -1 | 1) => {
    const idx = userCategories.findIndex((c) => c.id === cat.id);
    const targetIdx = idx + dir;
    if (idx < 0 || targetIdx < 0 || targetIdx >= userCategories.length) return;
    const neighbor = userCategories[targetIdx];
    const orderA = neighbor.sort_order === cat.sort_order ? targetIdx + 1 : neighbor.sort_order;
    const orderB = neighbor.sort_order === cat.sort_order ? idx + 1 : cat.sort_order;
    const cType = cat.type === 'income' ? 'income' : 'expense';
    const nType = neighbor.type === 'income' ? 'income' : 'expense';
    try {
      await api.updateCategory(cat.id, cat.name, orderA, cType, cat.exclude_from_stats);
      try {
        await api.updateCategory(neighbor.id, neighbor.name, orderB, nType, neighbor.exclude_from_stats);
      } catch (err) {
        await api.updateCategory(cat.id, cat.name, cat.sort_order, cType, cat.exclude_from_stats);
        throw err;
      }
      await onConfigMutated();
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : '调整顺序失败');
    }
  };

  // Tag actions
  const handleAddTag = async () => {
    if (!activeCategory || tagSubmitLockRef.current) return;
    const trimmed = newTagName.trim();
    if (!trimmed) return;
    tagSubmitLockRef.current = true;
    try {
      await api.createTag(activeCategory.id, trimmed, activeCategory.tags.length + 1);
      setNewTagName('');
      showToast('success', `已添加标签「${trimmed}」`);
      await onConfigMutated();
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : '添加标签失败');
    } finally {
      tagSubmitLockRef.current = false;
    }
  };

  const handleRenameTag = async (tag: Tag) => {
    const trimmed = renameTagValue.trim();
    if (!trimmed || trimmed === tag.name) {
      setRenamingTagId(null);
      return;
    }
    try {
      await api.updateTag(tag.id, trimmed, tag.sort_order);
      setRenamingTagId(null);
      showToast('success', '标签已重命名');
      await onConfigMutated();
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : '重命名标签失败');
    }
  };

  // Channel actions
  const openChannelDialog = (type: 'asset' | 'liability', ch?: PaymentMethod) => {
    setEditingChannel(ch ?? null);
    setChannelType(ch?.type ?? type);
    setChannelName(ch?.name ?? '');
    setChannelInitial(ch ? ch.initial_balance.toFixed(2) : '0');
    setChannelLimit(ch ? ch.credit_limit.toFixed(2) : '0');
    setChannelError('');
    setChannelDialogOpen(true);
  };

  const handleSaveChannel = async () => {
    const trimmed = channelName.trim();
    if (!trimmed) {
      setChannelError('请输入渠道名称');
      document.getElementById('ch-name')?.focus();
      return;
    }
    const initVal = Number(channelInitial || '0');
    const limitVal = Number(channelLimit || '0');
    if (!Number.isFinite(initVal) || initVal < 0) {
      setChannelError('初始金额不能为负数');
      document.getElementById('ch-init')?.focus();
      return;
    }
    if (channelType === 'liability' && (!Number.isFinite(limitVal) || limitVal < 0)) {
      setChannelError('信用额度不能为负数');
      document.getElementById('ch-limit')?.focus();
      return;
    }

    setChannelBusy(true);
    try {
      if (editingChannel) {
        await api.updatePaymentMethod(
          editingChannel.id,
          trimmed,
          editingChannel.sort_order,
          channelType,
          initVal,
          channelType === 'liability' ? limitVal : 0
        );
        showToast('success', '渠道已更新');
      } else {
        await api.createPaymentMethod(
          trimmed,
          paymentMethods.length + 1,
          channelType,
          initVal,
          channelType === 'liability' ? limitVal : 0
        );
        showToast('success', '已添加渠道');
      }
      setChannelDialogOpen(false);
      await onConfigMutated();
    } catch (err) {
      setChannelError(err instanceof Error ? err.message : '保存渠道失败');
    } finally {
      setChannelBusy(false);
    }
  };

  // Template actions
  const openTemplateDialog = (tpl?: TransactionTemplate) => {
    setEditingTpl(tpl ?? null);
    const tType = tpl?.type === 'income' ? 'income' : 'expense';
    setTplType(tType);
    setTplName(tpl?.name ?? '');
    setTplAmount(tpl && tpl.amount > 0 ? tpl.amount.toFixed(2) : '');
    setTplDesc(tpl?.description ?? '');
    setTplCatId(tpl?.category_id ? String(tpl.category_id) : '');
    setTplTagId(tpl?.tag_id ? String(tpl.tag_id) : '');
    setTplPmId(tpl?.payment_method_id ? String(tpl.payment_method_id) : '');
    setTplDialogOpen(true);
  };

  const handleSaveTemplate = async () => {
    const trimmed = tplName.trim();
    if (!trimmed) {
      showToast('error', '请输入模板名称');
      return;
    }
    setTplBusy(true);
    try {
      const payload = {
        name: trimmed,
        type: tplType,
        amount: parsePositiveAmount(tplAmount) ?? 0,
        description: tplDesc.trim() || trimmed,
        category_id: tplCatId ? Number(tplCatId) : null,
        tag_id: tplTagId ? Number(tplTagId) : null,
        payment_method_id: tplPmId ? Number(tplPmId) : null,
        sort_order: editingTpl?.sort_order ?? templates.length + 1,
      };
      if (editingTpl) {
        await api.updateTemplate(editingTpl.id, payload);
        showToast('success', '模板已更新');
      } else {
        await api.createTemplate(payload);
        showToast('success', '已创建模板');
      }
      setTplDialogOpen(false);
      await onTemplatesMutated();
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : '保存模板失败');
    } finally {
      setTplBusy(false);
    }
  };

  // Shared delete handler
  const handleConfirmDelete = async () => {
    if (!pendingDelete) return;
    setDeleting(true);
    try {
      if (pendingDelete.kind === 'category') {
        await api.deleteCategory(pendingDelete.id);
        if (activeCategoryId === pendingDelete.id) setActiveCategoryId(null);
        await onConfigMutated();
      } else if (pendingDelete.kind === 'tag') {
        await api.deleteTag(pendingDelete.id);
        await onConfigMutated();
      } else if (pendingDelete.kind === 'channel') {
        await api.deletePaymentMethod(pendingDelete.id);
        await onConfigMutated();
      } else if (pendingDelete.kind === 'template') {
        await api.deleteTemplate(pendingDelete.id);
        await onTemplatesMutated();
      }
      showToast('success', `已删除「${pendingDelete.name}」`);
      setPendingDelete(null);
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : '删除失败');
    } finally {
      setDeleting(false);
    }
  };

  const renderTagManagerBody = (cat: Category) => (
    <div className="flex flex-col gap-3">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void handleAddTag();
        }}
        className="flex items-center gap-2"
      >
        <input
          type="text"
          placeholder={`为「${cat.name}」新增标签`}
          value={newTagName}
          onChange={(e) => setNewTagName(e.target.value)}
          className="warm-input flex-1"
        />
        <Button
          type="submit"
          variant="primary"
          size="md"
          disabled={!newTagName.trim()}
        >
          添加
        </Button>
      </form>

      {cat.tags.length === 0 ? (
        <p className="py-6 text-center text-[13px] text-[var(--ui-text-muted)]">暂无细分标签</p>
      ) : (
        <ul className="divide-y divide-[var(--ui-border-subtle)]/70 border-t border-[var(--ui-border-subtle)]/70">
          {cat.tags.map((tag) => (
            <li
              key={tag.id}
              className="flex items-center justify-between gap-2 px-1 py-2.5 transition-colors hover:bg-[var(--ui-surface-interactive-hover)]/45"
            >
              {renamingTagId === tag.id ? (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    void handleRenameTag(tag);
                  }}
                  className="flex flex-1 items-center gap-2"
                >
                  <input
                    type="text"
                    value={renameTagValue}
                    onChange={(e) => setRenameTagValue(e.target.value)}
                    autoFocus
                    className="warm-input flex-1"
                  />
                  <Button type="submit" size="md" variant="primary">
                    保存
                  </Button>
                  <Button size="md" variant="ghost" onClick={() => setRenamingTagId(null)}>
                    取消
                  </Button>
                </form>
              ) : (
                <>
                  <span className="truncate text-[14px] text-[var(--ui-text-primary)]">
                    {tag.name}
                  </span>
                  <OverflowMenu
                    label={`标签操作：${tag.name}`}
                    size={30}
                    items={[
                      {
                        label: '重命名',
                        icon: <EditIcon size={14} />,
                        onSelect: () => {
                          setRenamingTagId(tag.id);
                          setRenameTagValue(tag.name);
                        },
                      },
                      {
                        label: '删除',
                        icon: <TrashIcon size={14} />,
                        danger: true,
                        onSelect: () =>
                          setPendingDelete({ kind: 'tag', id: tag.id, name: tag.name }),
                      },
                    ]}
                  />
                </>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );

  const sectionOptions: Array<{ value: SettingsSection; label: string }> = [
    { value: 'categories', label: '分类与标签' },
    { value: 'channels', label: '资产与负债' },
    { value: 'templates', label: '常用模板' },
    { value: 'connection', label: '汇率与偏好' },
  ];

  const tplCategories = useMemo(
    () => categories.filter((c) => c.type === tplType && c.tags.length > 0),
    [categories, tplType]
  );

  return (
    <div className="flex flex-col gap-5">
      <PageHeader title="设置" />

      <div className="no-scrollbar overflow-x-auto pb-0.5">
        <CapsuleTabs
          value={section}
          onChange={setSection}
          options={sectionOptions}
          ariaLabel="设置分区"
        />
      </div>

      {configError && !configLoaded ? (
        <ErrorState message={configError} onRetry={() => void refreshConfig()} />
      ) : !configLoaded && configLoading ? (
        <div className="flex flex-col gap-3">
          <Skeleton className="h-14 w-full" />
          <Skeleton className="h-14 w-full" />
          <Skeleton className="h-14 w-full" />
          <Skeleton className="h-14 w-full" />
        </div>
      ) : section === 'categories' ? (
        <div className="flex flex-col gap-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <CapsuleTabs
              value={catFilter}
              onChange={(v) => {
                setCatFilter(v);
                setActiveCategoryId(null);
              }}
              ariaLabel="分类类型"
              options={[
                {
                  value: 'expense',
                  label: '支出分类',
                  count: categories.filter((c) => c.type === 'expense').length,
                },
                {
                  value: 'income',
                  label: '收入分类',
                  count: categories.filter((c) => c.type === 'income').length,
                },
              ]}
            />
          </div>

          <div className="grid grid-cols-1 items-start gap-5 min-[840px]:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)]">
            <div className="flex flex-col gap-4">

            <form
              onSubmit={(e) => {
                e.preventDefault();
                void handleAddCategory();
              }}
              className="flex items-center gap-2"
            >
              <input
                type="text"
                placeholder={`新增${catFilter === 'expense' ? '支出' : '收入'}分类`}
                value={newCatName}
                onChange={(e) => setNewCatName(e.target.value)}
                className="warm-input flex-1"
              />
              <Button
                type="submit"
                variant="primary"
                size="md"
                loading={creatingCat}
                disabled={!newCatName.trim()}
              >
                添加
              </Button>
            </form>

            <GroupedCard>
              <ul className="warm-list">
                {userCategories.map((cat, idx) => {
                  const selected = activeCategoryId === cat.id;
                  return (
                    <li
                      key={cat.id}
                      className={`relative flex items-center justify-between gap-2 px-4 py-3 first:rounded-t-[var(--ui-radius-card)] last:rounded-b-[var(--ui-radius-card)] transition-colors ${
                        selected
                          ? 'bg-[var(--ui-accent-soft)]/70'
                          : 'hover:bg-[var(--ui-surface-interactive-hover)]/45'
                      }`}
                    >
                      {selected ? (
                        <span
                          aria-hidden="true"
                          className="absolute left-0 top-1/2 h-5 w-[3px] -translate-y-1/2 rounded-full bg-[var(--ui-accent-solid)]"
                        />
                      ) : null}
                      {renamingCatId === cat.id ? (
                        <form
                          onSubmit={(e) => {
                            e.preventDefault();
                            void handleRenameCategory(cat);
                          }}
                          className="flex flex-1 items-center gap-2"
                        >
                          <input
                            type="text"
                            value={renameCatValue}
                            onChange={(e) => setRenameCatValue(e.target.value)}
                            autoFocus
                            className="warm-input flex-1"
                          />
                          <Button type="submit" size="md" variant="primary">
                            保存
                          </Button>
                          <Button size="md" variant="ghost" onClick={() => setRenamingCatId(null)}>
                            取消
                          </Button>
                        </form>
                      ) : (
                        <>
                          <button
                            type="button"
                            onClick={() => {
                              setActiveCategoryId(cat.id);
                              if (!isExpanded) setMobileTagDrawerOpen(true);
                            }}
                            className="flex min-w-0 flex-1 items-center justify-between gap-2 text-left cursor-pointer"
                          >
                            <div className="min-w-0">
                              <div className="flex items-center gap-2">
                                <span className="truncate text-[14px] font-medium text-[var(--ui-text-primary)]">
                                  {cat.name}
                                </span>
                                {cat.exclude_from_stats ? (
                                  <Badge tone="neutral">不计统计</Badge>
                                ) : null}
                              </div>
                              <div className="mt-0.5 text-[12px] text-[var(--ui-text-muted)]">
                                {cat.tags.length} 个标签
                              </div>
                            </div>
                            <ChevronRightIcon size={15} className="shrink-0 text-[var(--ui-text-muted)]" />
                          </button>

                          <OverflowMenu
                            label={`分类操作：${cat.name}`}
                            size={32}
                            items={[
                              {
                                label: '管理标签',
                                icon: <TagIcon size={14} />,
                                onSelect: () => {
                                  setActiveCategoryId(cat.id);
                                  if (!isExpanded) setMobileTagDrawerOpen(true);
                                },
                              },
                              {
                                label: '重命名',
                                icon: <EditIcon size={14} />,
                                onSelect: () => {
                                  setRenamingCatId(cat.id);
                                  setRenameCatValue(cat.name);
                                },
                              },
                              {
                                label: cat.exclude_from_stats ? '恢复计入统计' : '设为不计入统计',
                                onSelect: () => void handleToggleExclude(cat),
                              },
                              {
                                label: '上移',
                                icon: <ChevronUpIcon size={14} />,
                                disabled: idx === 0,
                                onSelect: () => void handleReorderCategory(cat, -1),
                              },
                              {
                                label: '下移',
                                icon: <ChevronDownIcon size={14} />,
                                disabled: idx === userCategories.length - 1,
                                onSelect: () => void handleReorderCategory(cat, 1),
                              },
                              {
                                label: '删除',
                                icon: <TrashIcon size={14} />,
                                danger: true,
                                onSelect: () =>
                                  setPendingDelete({ kind: 'category', id: cat.id, name: cat.name }),
                              },
                            ]}
                          />
                        </>
                      )}
                    </li>
                  );
                })}
              </ul>
            </GroupedCard>

            {systemCategories.length > 0 ? (
              <GroupedCard
                title={
                  <span className="inline-flex items-center gap-1.5 text-[var(--ui-text-muted)]">
                    <LockIcon size={13} />
                    系统内置分类
                  </span>
                }
                subtle
              >
                <ul className="warm-list">
                  {systemCategories.map((cat) => (
                    <li key={cat.id} className="flex items-center justify-between px-4 py-2.5 text-[13px]">
                      <span className="text-[var(--ui-text-secondary)]">{cat.name}</span>
                      <span className="text-[12px] text-[var(--ui-text-muted)]">
                        {cat.tags.map((t) => t.name).join(' · ')}
                      </span>
                    </li>
                  ))}
                </ul>
              </GroupedCard>
            ) : null}
          </div>

          {/* Desktop Inline Tag Panel (mutually exclusive with mobile Portal Sheet) */}
          {isExpanded ? (
            <GroupedCard
              title={activeCategory ? `${activeCategory.name} · 细分标签` : '细分标签'}
              padded
            >
              {activeCategory ? (
                renderTagManagerBody(activeCategory)
              ) : (
                <p className="py-10 text-center text-[13px] text-[var(--ui-text-muted)]">选择分类</p>
              )}
            </GroupedCard>
          ) : null}
          </div>
        </div>
      ) : section === 'channels' ? (
        <div className="grid grid-cols-1 items-start gap-5 min-[840px]:grid-cols-2">
          <GroupedCard
            title="资产渠道"
            trailing={
              <Button variant="secondary" size="sm" onClick={() => openChannelDialog('asset')}>
                <PlusIcon size={14} />
                添加资产
              </Button>
            }
          >
            {assetChannels.length === 0 ? (
              <p className="px-4 py-8 text-center text-[13px] text-[var(--ui-text-muted)]">
                暂无资产渠道
              </p>
            ) : (
              <ul className="warm-list">
                {assetChannels.map((ch) => (
                  <li key={ch.id} className="flex items-center justify-between gap-2 px-4 py-3">
                    <span className="truncate text-[14px] font-medium text-[var(--ui-text-primary)]">
                      {ch.name}
                    </span>
                    <OverflowMenu
                      label={`渠道操作：${ch.name}`}
                      size={32}
                      items={[
                        {
                          label: '编辑',
                          icon: <EditIcon size={14} />,
                          onSelect: () => openChannelDialog('asset', ch),
                        },
                        {
                          label: '删除',
                          icon: <TrashIcon size={14} />,
                          danger: true,
                          onSelect: () =>
                            setPendingDelete({ kind: 'channel', id: ch.id, name: ch.name }),
                        },
                      ]}
                    />
                  </li>
                ))}
              </ul>
            )}
          </GroupedCard>

          <GroupedCard
            title="负债渠道"
            trailing={
              <Button variant="secondary" size="sm" onClick={() => openChannelDialog('liability')}>
                <PlusIcon size={14} />
                添加负债
              </Button>
            }
          >
            {liabilityChannels.length === 0 ? (
              <p className="px-4 py-8 text-center text-[13px] text-[var(--ui-text-muted)]">
                暂无负债渠道
              </p>
            ) : (
              <ul className="warm-list">
                {liabilityChannels.map((ch) => (
                  <li key={ch.id} className="flex items-center justify-between gap-2 px-4 py-3">
                    <div className="min-w-0">
                      <div className="truncate text-[14px] font-medium text-[var(--ui-text-primary)]">
                        {ch.name}
                      </div>
                      {ch.credit_limit > 0 ? (
                        <div className="num text-[12px] text-[var(--ui-text-muted)]">
                          授信额度 ¥{formatMoney(ch.credit_limit, { sign: 'none', withCurrency: false })}
                        </div>
                      ) : null}
                    </div>
                    <OverflowMenu
                      label={`渠道操作：${ch.name}`}
                      size={32}
                      items={[
                        {
                          label: '编辑',
                          icon: <EditIcon size={14} />,
                          onSelect: () => openChannelDialog('liability', ch),
                        },
                        {
                          label: '删除',
                          icon: <TrashIcon size={14} />,
                          danger: true,
                          onSelect: () =>
                            setPendingDelete({ kind: 'channel', id: ch.id, name: ch.name }),
                        },
                      ]}
                    />
                  </li>
                ))}
              </ul>
            )}
          </GroupedCard>
        </div>
      ) : section === 'templates' ? (
        <GroupedCard
          title="常用记账模板"
          trailing={
            <Button variant="secondary" size="sm" onClick={() => openTemplateDialog()}>
              <PlusIcon size={14} />
              新建模板
            </Button>
          }
        >
          {templates.length === 0 ? (
            <div className="flex flex-col items-center gap-3 px-4 py-10 text-center">
              <BookmarkIcon size={22} className="text-[var(--ui-text-muted)]" />
              <p className="text-[14px] font-medium text-[var(--ui-text-primary)]">暂无常用模板</p>
              <Button variant="secondary" size="sm" onClick={() => openTemplateDialog()}>
                创建模板
              </Button>
            </div>
          ) : (
            <ul className="warm-list">
              {templates.map((tpl) => (
                <li key={tpl.id} className="flex items-center justify-between gap-3 px-4 py-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="truncate text-[14px] font-medium text-[var(--ui-text-primary)]">
                        {tpl.name}
                      </span>
                      <Badge tone={tpl.type === 'income' ? 'success' : 'neutral'}>
                        {tpl.type === 'income'
                          ? '收入'
                          : tpl.type === 'transfer'
                            ? '转账'
                            : tpl.type === 'repayment'
                              ? '还款'
                              : '支出'}
                      </Badge>
                    </div>
                    <div className="mt-0.5 truncate text-[12px] text-[var(--ui-text-muted)]">
                      {[
                        tpl.category_name,
                        tpl.tag_name,
                        (tpl.type === 'transfer' || tpl.type === 'repayment') &&
                        tpl.source_payment_method_name &&
                        tpl.payment_method_name
                          ? `${tpl.source_payment_method_name} → ${tpl.payment_method_name}`
                          : tpl.payment_method_name,
                      ]
                        .filter(Boolean)
                        .join(' · ') || '未绑定分类/渠道'}
                    </div>
                  </div>
                  <span className="num shrink-0 text-[14px] font-semibold text-[var(--ui-text-primary)]">
                    {tpl.amount > 0
                      ? `¥${formatMoney(tpl.amount, { sign: 'none', withCurrency: false })}`
                      : '不限额'}
                  </span>
                  <OverflowMenu
                    label={`模板操作：${tpl.name}`}
                    size={32}
                    items={[
                      {
                        label: '编辑',
                        icon: <EditIcon size={14} />,
                        onSelect: () => openTemplateDialog(tpl),
                      },
                      {
                        label: '删除',
                        icon: <TrashIcon size={14} />,
                        danger: true,
                        onSelect: () =>
                          setPendingDelete({ kind: 'template', id: tpl.id, name: tpl.name }),
                      },
                    ]}
                  />
                </li>
              ))}
            </ul>
          )}
        </GroupedCard>
      ) : (
        <div className="flex max-w-[600px] flex-col gap-5">
          {/* Shared USD/CNY Exchange Rate */}
          <GroupedCard title="共享美元汇率（USD / CNY）" padded>
            <div className="flex flex-col gap-3">
              <div className="flex flex-col gap-2 min-[600px]:flex-row min-[600px]:items-center">
                <input
                  type="text"
                  inputMode="decimal"
                  aria-label="美元兑人民币汇率"
                  value={rateInput}
                  onChange={(e) => {
                    if (/^\d*\.?\d{0,4}$/.test(e.target.value)) setRateInput(e.target.value);
                  }}
                  className="warm-input num w-full min-[600px]:w-36"
                />
                <div className="grid grid-cols-2 gap-2 min-[600px]:flex min-[600px]:items-center">
                  <Button
                    variant="secondary"
                    size="md"
                    loading={exchangeRateSaving}
                    onClick={() => {
                      const n = Number(rateInput);
                      if (!Number.isFinite(n) || n < 1 || n > 100) {
                        showToast('error', '汇率需在 1 至 100 之间');
                        return;
                      }
                      void updateExchangeRate(n);
                    }}
                  >
                    保存汇率
                  </Button>
                  <Button
                    variant="secondary"
                    size="md"
                    loading={exchangeRateSaving}
                    onClick={() => void syncExchangeRate()}
                  >
                    <RefreshIcon size={14} />
                    同步最新汇率
                  </Button>
                </div>
              </div>
              <p className="text-[12px] text-[var(--ui-text-muted)]">
                来源：{exchangeRate.source === 'sync' ? '在线同步' : exchangeRate.source === 'manual' ? '手动设置' : '默认值'}
                {exchangeRate.updated_at ? ` · 更新于 ${new Date(exchangeRate.updated_at).toLocaleString('zh-CN')}` : ''}
              </p>
            </div>
          </GroupedCard>

          {/* Data Export, Import & Backup (aligned setting rows per 02 §3) */}
          <GroupedCard title="数据导入、导出与备份">
            <input
              ref={csvFileInputRef}
              type="file"
              accept=".csv,text/csv"
              aria-label="选择 CSV 账单文件"
              className="hidden"
              onChange={(e) => void handleSelectImportCSV(e.target.files?.[0] ?? null)}
            />
            <ul className="warm-list">
              <li className="flex items-center justify-between gap-3 px-4 py-3">
                <div className="min-w-0">
                  <div className="text-[14px] font-medium text-[var(--ui-text-primary)]">导入 CSV 账单</div>
                  <div className="text-[12px] text-[var(--ui-text-muted)]">预览校验后批量入库</div>
                </div>
                <Button
                  variant="secondary"
                  size="sm"
                  loading={importBusy}
                  disabled={exportingKind !== null}
                  onClick={() => csvFileInputRef.current?.click()}
                >
                  <UploadIcon size={14} />
                  选择文件
                </Button>
              </li>
              <li className="flex items-center justify-between gap-3 px-4 py-3">
                <div className="min-w-0">
                  <div className="text-[14px] font-medium text-[var(--ui-text-primary)]">导出 CSV 账单</div>
                  <div className="text-[12px] text-[var(--ui-text-muted)]">UTF-8 表格，支持往返导入</div>
                </div>
                <Button
                  variant="secondary"
                  size="sm"
                  loading={exportingKind === 'csv'}
                  disabled={exportingKind !== null && exportingKind !== 'csv'}
                  onClick={() => void handleExport('csv')}
                >
                  <DownloadIcon size={14} />
                  导出
                </Button>
              </li>
              <li className="flex items-center justify-between gap-3 px-4 py-3">
                <div className="min-w-0">
                  <div className="text-[14px] font-medium text-[var(--ui-text-primary)]">导出 JSON 快照</div>
                  <div className="text-[12px] text-[var(--ui-text-muted)]">完整结构化数据备份</div>
                </div>
                <Button
                  variant="secondary"
                  size="sm"
                  loading={exportingKind === 'json'}
                  disabled={exportingKind !== null && exportingKind !== 'json'}
                  onClick={() => void handleExport('json')}
                >
                  <DownloadIcon size={14} />
                  导出
                </Button>
              </li>
              <li className="flex items-center justify-between gap-3 px-4 py-3">
                <div className="min-w-0">
                  <div className="text-[14px] font-medium text-[var(--ui-text-primary)]">备份 SQLite 数据库</div>
                  <div className="text-[12px] text-[var(--ui-text-muted)]">一致性单文件副本</div>
                </div>
                <Button
                  variant="secondary"
                  size="sm"
                  loading={exportingKind === 'db'}
                  disabled={exportingKind !== null && exportingKind !== 'db'}
                  onClick={() => void handleExport('db')}
                >
                  <DownloadIcon size={14} />
                  下载
                </Button>
              </li>
            </ul>
          </GroupedCard>

          {/* Appearance & Session */}
          <GroupedCard title="外观与会话" padded>
            <div className="flex flex-col gap-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <span className="text-[14px] text-[var(--ui-text-primary)]">主题外观</span>
                <CapsuleTabs<ThemeMode>
                  value={themeMode}
                  onChange={setThemeMode}
                  ariaLabel="主题模式"
                  options={[
                    { value: 'system', label: '系统', icon: <MonitorIcon size={16} /> },
                    { value: 'light', label: '浅色', icon: <SunIcon size={16} /> },
                    { value: 'dark', label: '深色', icon: <MoonIcon size={16} /> },
                  ]}
                />
              </div>

              <div className="flex items-center justify-between border-t border-[var(--ui-border-subtle)] pt-3.5">
                <span className="text-[13px] text-[var(--ui-text-muted)]">版本 v{APP_VERSION}</span>
                <Button variant="secondary" size="sm" onClick={() => setLogoutOpen(true)}>
                  <LogoutIcon size={14} />
                  锁定账本
                </Button>
              </div>
            </div>
          </GroupedCard>

          {/* Native Server Config Card */}
          {native ? (
            <GroupedCard
              title={
                <span className="inline-flex items-center gap-1.5">
                  <ServerIcon size={15} />
                  连接与服务器
                </span>
              }
              padded
            >
              <div className="flex flex-col gap-3">
                <input
                  type="url"
                  value={serverInput}
                  onChange={(e) => setServerInput(e.target.value)}
                  placeholder="https://ledger.example.com"
                  className="warm-input"
                />
                {isInsecureLocalHttp ? (
                  <p className="text-[12px] text-[var(--ui-status-warning-fg)]">局域网明文连接</p>
                ) : null}
                <div>
                  <Button
                    variant="secondary"
                    size="md"
                    loading={serverBusy}
                    onClick={async () => {
                      setServerBusy(true);
                      try {
                        validateServerUrlPolicy(serverInput);
                        await updateServer(serverInput);
                      } catch (err) {
                        showToast('error', err instanceof Error ? err.message : '服务器地址无效');
                      } finally {
                        setServerBusy(false);
                      }
                    }}
                  >
                    切换服务器
                  </Button>
                </div>
              </div>
            </GroupedCard>
          ) : null}
        </div>
      )}

      {/* Mobile Tag Drawer (only opens on explicit tap, never on resize) */}
      {!isExpanded ? (
        <SheetDialog
          open={mobileTagDrawerOpen && Boolean(activeCategory)}
          onClose={() => setMobileTagDrawerOpen(false)}
          title={activeCategory ? `${activeCategory.name} · 细分标签` : '细分标签'}
        >
          {activeCategory ? renderTagManagerBody(activeCategory) : null}
        </SheetDialog>
      ) : null}

      {/* Channel Create / Edit Dialog */}
      <SheetDialog
        open={channelDialogOpen}
        onClose={() => setChannelDialogOpen(false)}
        title={
          editingChannel
            ? '编辑渠道'
            : channelType === 'liability'
              ? '添加负债渠道'
              : '添加资产渠道'
        }
        maxWidthClass="min-[840px]:max-w-[420px]"
        busy={channelBusy}
        footer={
          <div className="flex items-center gap-2">
            <Button variant="secondary" onClick={() => setChannelDialogOpen(false)} disabled={channelBusy}>
              取消
            </Button>
            <Button variant="primary" loading={channelBusy} onClick={() => void handleSaveChannel()}>
              保存
            </Button>
          </div>
        }
      >
        <div className="flex flex-col gap-3.5">
          <div className="flex flex-col gap-1">
            <label htmlFor="ch-name" className="text-[12px] font-medium text-[var(--ui-text-muted)]">
              渠道名称
            </label>
            <input
              id="ch-name"
              type="text"
              placeholder={channelType === 'liability' ? '如：招商信用卡' : '如：微信支付'}
              value={channelName}
              onChange={(e) => {
                setChannelName(e.target.value);
                setChannelError('');
              }}
              className="warm-input"
            />
          </div>

          <div className="flex flex-col gap-1">
            <label htmlFor="ch-init" className="text-[12px] font-medium text-[var(--ui-text-muted)]">
              {channelType === 'liability' ? '初始欠款（元）' : '初始余额（元）'}
            </label>
            <input
              id="ch-init"
              type="text"
              inputMode="decimal"
              value={channelInitial}
              onChange={(e) => {
                if (/^\d*\.?\d{0,2}$/.test(e.target.value)) setChannelInitial(e.target.value);
              }}
              className="warm-input num"
            />
          </div>

          {channelType === 'liability' ? (
            <div className="flex flex-col gap-1">
              <label htmlFor="ch-limit" className="text-[12px] font-medium text-[var(--ui-text-muted)]">
                信用额度（元）
              </label>
              <input
                id="ch-limit"
                type="text"
                inputMode="decimal"
                value={channelLimit}
                onChange={(e) => {
                  if (/^\d*\.?\d{0,2}$/.test(e.target.value)) setChannelLimit(e.target.value);
                }}
                className="warm-input num"
              />
            </div>
          ) : null}

          {channelError ? (
            <p className="text-[12px] text-[var(--ui-status-danger-fg)]">{channelError}</p>
          ) : null}
        </div>
      </SheetDialog>

      {/* Template Create / Edit Dialog */}
      <SheetDialog
        open={tplDialogOpen}
        onClose={() => setTplDialogOpen(false)}
        title={editingTpl ? '编辑模板' : '新建常用模板'}
        maxWidthClass="min-[840px]:max-w-[440px]"
        busy={tplBusy}
        footer={
          <div className="flex items-center gap-2">
            <Button variant="secondary" onClick={() => setTplDialogOpen(false)} disabled={tplBusy}>
              取消
            </Button>
            <Button variant="primary" loading={tplBusy} onClick={() => void handleSaveTemplate()}>
              保存模板
            </Button>
          </div>
        }
      >
        <div className="flex flex-col gap-3.5">
          <CapsuleTabs
            value={tplType}
            onChange={(v) => {
              setTplType(v);
              setTplCatId('');
              setTplTagId('');
            }}
            ariaLabel="模板类型"
            fullWidth
            options={[
              { value: 'expense', label: '支出' },
              { value: 'income', label: '收入' },
            ]}
          />
          <div className="grid grid-cols-2 gap-3">
            <div className="flex flex-col gap-1">
              <label htmlFor="tpl-name" className="text-[12px] font-medium text-[var(--ui-text-muted)]">
                模板名称
              </label>
              <input
                id="tpl-name"
                type="text"
                placeholder="如：工作日午餐"
                value={tplName}
                onChange={(e) => setTplName(e.target.value)}
                className="warm-input"
              />
            </div>
            <div className="flex flex-col gap-1">
              <label htmlFor="tpl-amount" className="text-[12px] font-medium text-[var(--ui-text-muted)]">
                预设金额（可选）
              </label>
              <input
                id="tpl-amount"
                type="text"
                inputMode="decimal"
                placeholder="留空则记账时填写"
                value={tplAmount}
                onChange={(e) => {
                  if (/^\d*\.?\d{0,2}$/.test(e.target.value)) setTplAmount(e.target.value);
                }}
                className="warm-input num"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <SelectField
              ariaLabel="模板分类"
              value={tplCatId}
              onChange={(id) => {
                setTplCatId(id);
                const cat = tplCategories.find((c) => String(c.id) === id);
                setTplTagId(cat?.tags[0] ? String(cat.tags[0].id) : '');
              }}
              options={[
                { value: '', label: '分类（可选）' },
                ...tplCategories.map((c) => ({
                  value: String(c.id),
                  label: c.name,
                })),
              ]}
            />
            <SelectField
              ariaLabel="模板标签"
              disabled={!tplCatId}
              value={tplTagId}
              onChange={setTplTagId}
              options={[
                { value: '', label: '细分标签' },
                ...(tplCategories.find((c) => String(c.id) === tplCatId)?.tags ?? []).map((t) => ({
                  value: String(t.id),
                  label: t.name,
                })),
              ]}
            />
          </div>

          <SelectField
            ariaLabel="模板渠道"
            value={tplPmId}
            onChange={setTplPmId}
            options={[
              { value: '', label: '支付渠道（可选）' },
              ...paymentMethods.map((pm) => ({
                value: String(pm.id),
                label: pm.name,
              })),
            ]}
          />

          <input
            type="text"
            aria-label="默认备注"
            placeholder="默认备注（可选）"
            value={tplDesc}
            onChange={(e) => setTplDesc(e.target.value)}
            className="warm-input"
          />
        </div>
      </SheetDialog>

      {/* CSV Import Preview Dialog */}
      <SheetDialog
        open={Boolean(importPreview)}
        onClose={() => {
          setImportPreview(null);
          setImportCsvText('');
        }}
        title="CSV 账单导入预览"
        subtitle={importFileName || undefined}
        maxWidthClass="min-[840px]:max-w-[540px]"
        busy={importBusy}
        footer={
          <div className="flex items-center gap-2">
            <Button
              variant="secondary"
              disabled={importBusy}
              onClick={() => {
                setImportPreview(null);
                setImportCsvText('');
              }}
            >
              取消
            </Button>
            <Button
              variant="primary"
              loading={importBusy}
              disabled={!importPreview || importPreview.valid_rows === 0}
              onClick={() => void handleConfirmImportCSV()}
            >
              确认导入 {importPreview?.valid_rows ?? 0} 笔
            </Button>
          </div>
        }
      >
        {importPreview ? (
          <div className="flex flex-col gap-3.5">
            <div className="grid grid-cols-3 gap-2.5 rounded-[var(--ui-radius-ctrl)] bg-[var(--ui-surface-subtle)] p-3 text-center">
              <div>
                <div className="text-[11px] text-[var(--ui-text-muted)]">总行数</div>
                <div className="num mt-0.5 text-[16px] font-semibold text-[var(--ui-text-primary)]">
                  {importPreview.total_rows}
                </div>
              </div>
              <div>
                <div className="text-[11px] text-[var(--ui-text-muted)]">可导入</div>
                <div className="num mt-0.5 text-[16px] font-semibold" style={{ color: 'var(--fin-income)' }}>
                  {importPreview.valid_rows}
                </div>
              </div>
              <div>
                <div className="text-[11px] text-[var(--ui-text-muted)]">跳过异常</div>
                <div
                  className="num mt-0.5 text-[16px] font-semibold"
                  style={{
                    color:
                      importPreview.skipped_rows > 0
                        ? 'var(--ui-status-danger-fg)'
                        : 'var(--ui-text-secondary)',
                  }}
                >
                  {importPreview.skipped_rows}
                </div>
              </div>
            </div>

            {importPreview.created_categories.length > 0 ? (
              <div className="flex flex-wrap items-center gap-1.5 text-[12px] text-[var(--ui-text-secondary)]">
                <span className="text-[var(--ui-text-muted)]">将自动创建分类：</span>
                {importPreview.created_categories.map((name) => (
                  <Badge key={name} tone="accent">
                    {name}
                  </Badge>
                ))}
              </div>
            ) : null}

            {importPreview.errors.length > 0 ? (
              <div className="rounded-[var(--ui-radius-ctrl)] border border-[var(--ui-status-danger-border)] bg-[var(--ui-status-danger-bg)] p-2.5 text-[12px] text-[var(--ui-status-danger-fg)]">
                {importPreview.errors.slice(0, 5).map((err) => (
                  <div key={`${err.row}-${err.reason}`}>
                    第 {err.row} 行：{err.reason}
                  </div>
                ))}
                {importPreview.errors.length > 5 ? (
                  <div className="mt-1 opacity-80">另有 {importPreview.errors.length - 5} 处异常行已跳过</div>
                ) : null}
              </div>
            ) : null}

            {importPreview.preview.length > 0 ? (
              <div className="rounded-[var(--ui-radius-ctrl)] border border-[var(--ui-border-subtle)]">
                <div className="border-b border-[var(--ui-border-subtle)] bg-[var(--ui-surface-subtle)] px-3 py-1.5 text-[11px] font-medium text-[var(--ui-text-muted)]">
                  前 {importPreview.preview.length} 笔样例预览
                </div>
                <ul className="warm-list">
                  {importPreview.preview.map((row) => (
                    <li key={row.row} className="flex items-center justify-between gap-2 px-3 py-2 text-[12px]">
                      <div className="min-w-0 flex-1">
                        <div className="truncate font-medium text-[var(--ui-text-primary)]">
                          {row.description}
                        </div>
                        <div className="truncate text-[11px] text-[var(--ui-text-muted)]">
                          {row.category} · {row.tag} · {row.payment_method}
                        </div>
                      </div>
                      <span
                        className="num shrink-0 font-semibold"
                        style={{
                          color: row.amount < 0 ? 'var(--fin-expense)' : 'var(--fin-income)',
                        }}
                      >
                        {row.amount >= 0 ? '+' : '−'}¥
                        {formatMoney(Math.abs(row.amount), { sign: 'none', withCurrency: false })}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
          </div>
        ) : null}
      </SheetDialog>

      {/* Delete Confirm */}
      <ConfirmDialog
        open={Boolean(pendingDelete)}
        title="确认删除"
        message={pendingDelete ? `确定删除「${pendingDelete.name}」？该操作不可撤销。` : ''}
        confirmLabel="删除"
        destructive
        busy={deleting}
        onCancel={() => setPendingDelete(null)}
        onConfirm={handleConfirmDelete}
      />

      {/* Logout Confirm */}
      <ConfirmDialog
        open={logoutOpen}
        title="锁定账本"
        message="退出当前会话后，下次访问需重新输入管理员密码。"
        confirmLabel="锁定"
        onCancel={() => setLogoutOpen(false)}
        onConfirm={async () => {
          setLogoutOpen(false);
          await logout();
        }}
      />
    </div>
  );
};
