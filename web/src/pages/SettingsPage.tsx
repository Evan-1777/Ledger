import { useMemo, useRef, useState } from 'react';
import type { FC, ChangeEvent, FormEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowLeft,
  Bookmark,
  ChevronDown,
  ChevronRight,
  Database,
  DollarSign,
  Download,
  EyeOff,
  Lock,
  PieChart,
  Plus,
  RefreshCw,
  Tag,
  Trash2,
  Upload,
  Wallet,
} from 'lucide-react';
import { Button, Input, SegmentedControl } from '../ui';
import type { SegmentedOption } from '../ui';
import { api } from '../lib/api';
import type { BudgetProgress, Category, CSVImportResult, PaymentMethod } from '../lib/api';
import { formatMoney } from '../lib/format';
import { isMyGoPlatform } from '../native/mygo';
import { useLedger } from '../state/LedgerContext';
import { useMobileClient } from '../state/MobileClientContext';
import { usePreferences } from '../state/PreferencesContext';
import { useSession } from '../state/SessionContext';
import { useAppShell } from '../components/AppShell';
import { AppearancePicker } from '../components/ledger/AppearancePicker';
import { MobileClientSettings } from '../components/MobileClientSettings';
import {
  ConfirmDialog,
  FittedSheet,
  SwitchRow,
} from '../components/primitives';

const CAT_TYPE_OPTIONS: readonly SegmentedOption<'expense' | 'income'>[] = [
  { id: 'expense', label: '支出分类' },
  { id: 'income', label: '收入分类' },
];

const APP_VERSION = import.meta.env.VITE_APP_VERSION || '1.1.0beta2';

export const SettingsPage: FC = () => {
  const { serverKey, logout } = useSession();
  const queryClient = useQueryClient();
  const {
    themeMode,
    setThemeMode,
    assetsHidden,
    setAssetsHidden,
    defaultPaymentMethodId,
    setDefaultPaymentMethodId,
  } = usePreferences();
  const {
    categories,
    paymentMethods,
    templates,
    exchangeRate,
    exchangeRateSaving,
    updateExchangeRate,
    syncExchangeRate,
    onConfigMutated,
    onTemplatesMutated,
    onTransactionMutated,
    showToast,
  } = useLedger();
  const mobileClient = useMobileClient();
  const { closeSettings } = useAppShell();

  const isMyGo = isMyGoPlatform();

  // Shared monthly budget query (same queryKey as StatsPage)
  const budgetsQuery = useQuery<BudgetProgress[]>({
    queryKey: ['ledger', serverKey, 'budgets'],
    queryFn: () => api.getBudgets(),
  });
  const totalBudget = useMemo(
    () => (budgetsQuery.data ?? []).find((b) => b.category_id === null) ?? null,
    [budgetsQuery.data]
  );

  // Sub-sheet states
  const [budgetSheetOpen, setBudgetSheetOpen] = useState(false);
  const [budgetInput, setBudgetInput] = useState('');
  const [budgetSaving, setBudgetSaving] = useState(false);

  const [catSheetOpen, setCatSheetOpen] = useState(false);
  const [accountSheetOpen, setAccountSheetOpen] = useState(false);
  const [templateSheetOpen, setTemplateSheetOpen] = useState(false);
  const [rateSheetOpen, setRateSheetOpen] = useState(false);
  const [importSheetOpen, setImportSheetOpen] = useState(false);
  const [exportSheetOpen, setExportSheetOpen] = useState(false);
  const [lockConfirmOpen, setLockConfirmOpen] = useState(false);

  // Category & Tag management state
  const [catTab, setCatTab] = useState<'expense' | 'income'>('expense');
  const [expandedCatId, setExpandedCatId] = useState<number | null>(null);
  const [newCatName, setNewCatName] = useState('');
  const [newCatExclude, setNewCatExclude] = useState(false);
  const [newTagMap, setNewTagMap] = useState<Record<number, string>>({});
  const [catBusy, setCatBusy] = useState(false);
  const [deleteCatTarget, setDeleteCatTarget] = useState<Category | null>(null);

  // Account management state
  const [newAccName, setNewAccName] = useState('');
  const [newAccType, setNewAccType] = useState<'asset' | 'liability'>('asset');
  const [newAccInit, setNewAccInit] = useState('0');
  const [newAccLimit, setNewAccLimit] = useState('0');
  const [accBusy, setAccBusy] = useState(false);
  const [deletePmTarget, setDeletePmTarget] = useState<PaymentMethod | null>(null);

  // Exchange rate
  const [rateStr, setRateStr] = useState('');

  // CSV Import
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [csvText, setCsvText] = useState('');
  const [importPreview, setImportPreview] = useState<CSVImportResult | null>(null);
  const [importBusy, setImportBusy] = useState(false);

  // Export busy
  const [exportBusy, setExportBusy] = useState<'csv' | 'json' | 'db' | null>(null);

  const visibleCategories = useMemo(
    () => categories.filter((c) => c.type === catTab),
    [categories, catTab]
  );

  const nonSystemCategories = useMemo(
    () => categories.filter((c) => c.type !== 'system'),
    [categories]
  );
  const totalTagsCount = useMemo(
    () => nonSystemCategories.reduce((sum, c) => sum + c.tags.length, 0),
    [nonSystemCategories]
  );

  const resolvedDefaultPmId =
    defaultPaymentMethodId ??
    (mobileClient.enabled && mobileClient.settings.default_payment_method_id > 0
      ? mobileClient.settings.default_payment_method_id
      : null);

  const defaultPmLabel =
    paymentMethods.find((p) => p.id === resolvedDefaultPmId)?.name ??
    paymentMethods[0]?.name ??
    '未设置';

  const handleDefaultAccountChange = (nextId: number) => {
    const normalized = nextId > 0 ? nextId : null;
    setDefaultPaymentMethodId(normalized);
    if (mobileClient.enabled) {
      void mobileClient
        .updateSettings({ default_payment_method_id: normalized ?? 0 })
        .catch(() => {});
    }
    const label = paymentMethods.find((p) => p.id === normalized)?.name;
    if (label) showToast('success', `默认账户已设为 ${label}`);
  };

  const handleSaveMonthlyBudget = async (e: FormEvent) => {
    e.preventDefault();
    const val = Number(budgetInput.trim());
    if (!Number.isFinite(val) || val <= 0) {
      showToast('error', '请输入大于 0 的预算金额');
      return;
    }
    setBudgetSaving(true);
    try {
      const next = await api.upsertBudget({
        category_id: null,
        amount: Math.round(val * 100) / 100,
      });
      queryClient.setQueryData(['ledger', serverKey, 'budgets'], next);
      setBudgetSheetOpen(false);
      showToast('success', '预算已更新');
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : '保存预算失败');
    } finally {
      setBudgetSaving(false);
    }
  };

  // Category CRUD
  const handleCreateCategory = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = newCatName.trim();
    if (!trimmed || catBusy) return;
    setCatBusy(true);
    try {
      await api.createCategory(trimmed, visibleCategories.length + 1, catTab, newCatExclude);
      setNewCatName('');
      setNewCatExclude(false);
      await onConfigMutated();
      showToast('success', `分类「${trimmed}」已添加`);
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : '添加分类失败');
    } finally {
      setCatBusy(false);
    }
  };

  const handleToggleExclude = async (cat: Category) => {
    if (catBusy) return;
    setCatBusy(true);
    try {
      await api.updateCategory(
        cat.id,
        cat.name,
        cat.sort_order,
        cat.type === 'system' ? undefined : cat.type,
        !cat.exclude_from_stats
      );
      await onConfigMutated();
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : '更新分类失败');
    } finally {
      setCatBusy(false);
    }
  };

  const handleDeleteCategory = async () => {
    if (!deleteCatTarget || catBusy) return;
    setCatBusy(true);
    try {
      await api.deleteCategory(deleteCatTarget.id);
      setDeleteCatTarget(null);
      await onConfigMutated();
      showToast('success', '分类已删除');
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : '该分类已有账单引用，无法删除');
    } finally {
      setCatBusy(false);
    }
  };

  const handleAddTag = async (cat: Category) => {
    const raw = (newTagMap[cat.id] ?? '').trim();
    if (!raw || catBusy) return;
    setCatBusy(true);
    try {
      await api.createTag(cat.id, raw, cat.tags.length + 1);
      setNewTagMap((prev) => ({ ...prev, [cat.id]: '' }));
      await onConfigMutated();
      showToast('success', `标签「${raw}」已添加`);
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : '添加标签失败');
    } finally {
      setCatBusy(false);
    }
  };

  const handleDeleteTag = async (tagId: number) => {
    if (catBusy) return;
    setCatBusy(true);
    try {
      await api.deleteTag(tagId);
      await onConfigMutated();
      showToast('success', '标签已删除');
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : '该标签已有账单引用，无法删除');
    } finally {
      setCatBusy(false);
    }
  };

  // Account CRUD
  const handleCreateAccount = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = newAccName.trim();
    if (!trimmed || accBusy) return;
    setAccBusy(true);
    try {
      await api.createPaymentMethod(
        trimmed,
        paymentMethods.length + 1,
        newAccType,
        Number(newAccInit || '0') || 0,
        newAccType === 'liability' ? Number(newAccLimit || '0') || 0 : 0
      );
      setNewAccName('');
      setNewAccInit('0');
      setNewAccLimit('0');
      await onConfigMutated();
      showToast('success', `账户「${trimmed}」已添加`);
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : '添加账户失败');
    } finally {
      setAccBusy(false);
    }
  };

  const handleDeleteAccount = async () => {
    if (!deletePmTarget || accBusy) return;
    setAccBusy(true);
    try {
      await api.deletePaymentMethod(deletePmTarget.id);
      setDeletePmTarget(null);
      await onConfigMutated();
      showToast('success', '账户已删除');
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : '该账户已有账单引用，无法删除');
    } finally {
      setAccBusy(false);
    }
  };

  // Template Delete
  const handleDeleteTemplate = async (id: number, name: string) => {
    try {
      await api.deleteTemplate(id);
      await onTemplatesMutated();
      showToast('success', `模板「${name}」已删除`);
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : '删除模板失败');
    }
  };

  // CSV Import Handlers
  const handleFilePick = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    setCsvText(text);
    setImportPreview(null);
    e.target.value = '';
  };

  const handleDryRunImport = async () => {
    if (!csvText.trim() || importBusy) return;
    setImportBusy(true);
    try {
      const res = await api.importTransactionsCSV(csvText, { dryRun: true });
      setImportPreview(res);
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : '预检失败');
    } finally {
      setImportBusy(false);
    }
  };

  const handleConfirmImport = async () => {
    if (!csvText.trim() || importBusy) return;
    setImportBusy(true);
    try {
      const res = await api.importTransactionsCSV(csvText, { dryRun: false });
      showToast('success', `成功导入 ${res.imported} 笔账单`);
      setCsvText('');
      setImportPreview(null);
      setImportSheetOpen(false);
      await Promise.all([onConfigMutated(), onTransactionMutated()]);
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : '导入失败');
    } finally {
      setImportBusy(false);
    }
  };

  // Export Handler
  const handleExport = async (kind: 'csv' | 'json' | 'db') => {
    if (exportBusy) return;
    setExportBusy(kind);
    try {
      const filename = await api.downloadExport(kind);
      showToast('success', `已导出 ${filename}`);
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : '导出失败');
    } finally {
      setExportBusy(null);
    }
  };

  return (
    <>
      <header className="ld-header ld-back">
        <Button autoFocus iconOnly variant="ghost" aria-label="返回" onClick={closeSettings}>
          <ArrowLeft aria-hidden="true" />
        </Button>
        <h1>设置</h1>
      </header>

      <div className="ld-scroll ld-settings no-scrollbar">
        {/* Visual 3-card Appearance Picker (matches Demo Settings) */}
        <AppearancePicker value={themeMode} onChange={setThemeMode} />

        {/* Quick Ledger Preferences (Default Account + Monthly Budget) */}
        <section aria-label="记账偏好">
          <h2>记账</h2>
          <label className="ld-default">
            <Wallet aria-hidden="true" />
            默认账户
            <span className="ld-end">{defaultPmLabel}</span>
            <ChevronDown aria-hidden="true" />
            <select
              aria-label="默认账户"
              value={resolvedDefaultPmId ?? paymentMethods[0]?.id ?? 0}
              onChange={(e) => handleDefaultAccountChange(Number(e.target.value))}
            >
              {paymentMethods.length === 0 && <option value={0}>暂无账户</option>}
              {paymentMethods.map((pm) => (
                <option key={pm.id} value={pm.id}>
                  {pm.name}
                </option>
              ))}
            </select>
          </label>
          <Button
            className="ld-row"
            variant="ghost"
            onClick={() => {
              setBudgetInput(totalBudget ? String(totalBudget.amount) : '');
              setBudgetSheetOpen(true);
            }}
          >
            <PieChart aria-hidden="true" />
            <span className="ld-label">每月预算</span>
            <span className="tabular-nums">
              {totalBudget ? formatMoney(totalBudget.amount, { sign: 'none' }) : '未设置'}
            </span>
            <ChevronRight aria-hidden="true" />
          </Button>
        </section>

        {/* Privacy (shared with AssetsPage via PreferencesContext) */}
        <section aria-label="隐私">
          <h2>隐私</h2>
          <div className="ld-privacy">
            <EyeOff aria-hidden="true" />
            <SwitchRow
              label="隐藏资产金额"
              checked={assetsHidden}
              onCheckedChange={setAssetsHidden}
            />
          </div>
        </section>

        {/* MyGo Android Client Settings (only rendered on MyGo) */}
        {isMyGo && (
          <div className="mt-6">
            <MobileClientSettings />
          </div>
        )}

        {/* Ledger Configuration */}
        <section aria-label="账本配置">
          <h2>账本配置</h2>
          <Button className="ld-row" variant="ghost" onClick={() => setCatSheetOpen(true)}>
            <Tag aria-hidden="true" />
            <span className="ld-label">分类与标签</span>
            <span className="tabular-nums">
              {nonSystemCategories.length} 分类 · {totalTagsCount} 标签
            </span>
            <ChevronRight aria-hidden="true" />
          </Button>
          <Button className="ld-row" variant="ghost" onClick={() => setAccountSheetOpen(true)}>
            <Wallet aria-hidden="true" />
            <span className="ld-label">支付账户</span>
            <span className="tabular-nums">{paymentMethods.length} 个</span>
            <ChevronRight aria-hidden="true" />
          </Button>
          <Button className="ld-row" variant="ghost" onClick={() => setTemplateSheetOpen(true)}>
            <Bookmark aria-hidden="true" />
            <span className="ld-label">记账模板</span>
            <span className="tabular-nums">{templates.length} 个</span>
            <ChevronRight aria-hidden="true" />
          </Button>
          <Button
            className="ld-row"
            variant="ghost"
            onClick={() => {
              setRateStr(exchangeRate.usd_cny.toFixed(4));
              setRateSheetOpen(true);
            }}
          >
            <DollarSign aria-hidden="true" />
            <span className="ld-label">美元汇率</span>
            <span className="tabular-nums">¥{exchangeRate.usd_cny.toFixed(4)}</span>
            <ChevronRight aria-hidden="true" />
          </Button>
        </section>

        {/* Data & Backup */}
        <section aria-label="数据与备份">
          <h2>数据与备份</h2>
          <Button
            className="ld-row"
            variant="ghost"
            onClick={() => {
              setImportPreview(null);
              setImportSheetOpen(true);
            }}
          >
            <Upload aria-hidden="true" />
            <span className="ld-label">导入 CSV 账单</span>
            <ChevronRight aria-hidden="true" />
          </Button>
          <Button className="ld-row" variant="ghost" onClick={() => setExportSheetOpen(true)}>
            <Download aria-hidden="true" />
            <span className="ld-label">导出与热备份</span>
            <span>CSV / JSON / DB</span>
            <ChevronRight aria-hidden="true" />
          </Button>
        </section>

        {/* Security (hidden in MyGo offline-first mode) */}
        {!isMyGo && (
          <section aria-label="安全">
            <h2>安全</h2>
            <Button
              className="ld-row"
              variant="ghost"
              onClick={() => setLockConfirmOpen(true)}
            >
              <Lock className="text-[var(--ui-status-danger-fg)]" aria-hidden="true" />
              <span className="ld-label text-[var(--ui-status-danger-fg)]">锁定账本</span>
              <ChevronRight aria-hidden="true" />
            </Button>
          </section>
        )}

        <footer className="pt-8 pb-2 text-center text-[12px] text-[var(--ui-text-quaternary)] tabular-nums">
          版本 v{APP_VERSION}
        </footer>
      </div>

      {/* Sub-sheet: Monthly Budget */}
      <FittedSheet
        open={budgetSheetOpen}
        onClose={() => setBudgetSheetOpen(false)}
        title="每月预算"
        locked={budgetSaving}
      >
        <form onSubmit={(e) => void handleSaveMonthlyBudget(e)} className="flex flex-col gap-3 pb-2">
          <Input
            aria-label="每月预算（元）"
            type="number"
            min={1}
            step={0.01}
            required
            max={9999999}
            inputMode="decimal"
            placeholder="例如 5000"
            value={budgetInput}
            onChange={(e) => setBudgetInput(e.target.value)}
          />
          <Button variant="solid" type="submit" className="ld-save" loading={budgetSaving}>
            保存预算
          </Button>
        </form>
      </FittedSheet>

      {/* Sub-sheet: Categories & Tags */}
      <FittedSheet
        open={catSheetOpen}
        onClose={() => setCatSheetOpen(false)}
        title="分类与标签"
        locked={catBusy}
      >
        <div className="flex flex-col gap-4 pb-2">
          <SegmentedControl
            ariaLabel="分类类型"
            options={CAT_TYPE_OPTIONS}
            value={catTab}
            onValueChange={(next) => {
              setCatTab(next);
              setExpandedCatId(null);
            }}
            pageLevel
            size="sm"
          />

          <form onSubmit={(e) => void handleCreateCategory(e)} className="flex flex-col gap-2">
            <div className="flex items-center gap-2">
              <input
                type="text"
                placeholder={`新建${catTab === 'expense' ? '支出' : '收入'}分类`}
                value={newCatName}
                onChange={(e) => setNewCatName(e.target.value)}
                className="mobile-input !min-h-[38px] flex-1"
              />
              <Button type="submit" variant="solid" size="sm" loading={catBusy}>
                <Plus size={14} aria-hidden="true" />
                添加
              </Button>
            </div>
            <label className="inline-flex items-center gap-2 text-[12px] text-[var(--muted)]">
              <input
                type="checkbox"
                checked={newCatExclude}
                onChange={(e) => setNewCatExclude(e.target.checked)}
                className="h-4 w-4 accent-[var(--ui-accent-solid)]"
              />
              不计入收支统计
            </label>
          </form>

          <div className="surface-group">
            {visibleCategories.map((cat) => {
              const expanded = expandedCatId === cat.id;
              return (
                <div key={cat.id} className="group-row-divider">
                  <div className="flex items-center gap-2 px-4 py-2.5">
                    <button
                      type="button"
                      onClick={() => setExpandedCatId(expanded ? null : cat.id)}
                      className="flex min-w-0 flex-1 items-center gap-2 text-left"
                    >
                      <ChevronDown
                        size={14}
                        className={`shrink-0 text-[var(--muted)] transition-transform ${
                          expanded ? 'rotate-180' : ''
                        }`}
                        aria-hidden="true"
                      />
                      <span className="truncate text-[14px] font-medium text-[var(--ink)]">
                        {cat.name}
                      </span>
                      <span className="text-[11px] text-[var(--muted)] tabular-nums">
                        {cat.tags.length}
                      </span>
                      {cat.exclude_from_stats && <span className="soft-tag">不计统计</span>}
                    </button>
                    <Button
                      variant="ghost"
                      size="xs"
                      iconOnly
                      aria-label={`删除分类 ${cat.name}`}
                      onClick={() => setDeleteCatTarget(cat)}
                    >
                      <Trash2 size={14} aria-hidden="true" />
                    </Button>
                  </div>

                  {expanded && (
                    <div className="flex flex-col gap-2.5 bg-[var(--ui-surface-canvas)] px-4 py-3 hairline-t">
                      <label className="inline-flex items-center gap-2 text-[12px] text-[var(--ui-text-secondary)]">
                        <input
                          type="checkbox"
                          checked={Boolean(cat.exclude_from_stats)}
                          onChange={() => void handleToggleExclude(cat)}
                          className="h-4 w-4 accent-[var(--ui-accent-solid)]"
                        />
                        此分类账单不计入收支统计
                      </label>

                      <div className="flex flex-wrap gap-1.5">
                        {cat.tags.map((tag) => (
                          <span
                            key={tag.id}
                            className="inline-flex items-center gap-1 rounded-full bg-[var(--ui-surface-panel)] py-1 pl-2.5 pr-1.5 text-[12px] text-[var(--ink)]"
                          >
                            <span>{tag.name}</span>
                            <button
                              type="button"
                              aria-label={`删除标签 ${tag.name}`}
                              onClick={() => void handleDeleteTag(tag.id)}
                              className="inline-flex h-4 w-4 items-center justify-center rounded-full text-[var(--muted)] hover:text-[var(--ui-status-danger-fg)]"
                            >
                              ×
                            </button>
                          </span>
                        ))}
                      </div>

                      <div className="flex items-center gap-2">
                        <input
                          type="text"
                          placeholder="输入新标签名"
                          value={newTagMap[cat.id] ?? ''}
                          onChange={(e) =>
                            setNewTagMap((prev) => ({ ...prev, [cat.id]: e.target.value }))
                          }
                          className="mobile-input !min-h-[36px] flex-1"
                        />
                        <Button
                          variant="subtle"
                          size="xs"
                          loading={catBusy}
                          onClick={() => void handleAddTag(cat)}
                        >
                          加标签
                        </Button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </FittedSheet>

      {/* Sub-sheet: Accounts */}
      <FittedSheet
        open={accountSheetOpen}
        onClose={() => setAccountSheetOpen(false)}
        title="支付账户"
        locked={accBusy}
      >
        <div className="flex flex-col gap-4 pb-2">
          <form onSubmit={(e) => void handleCreateAccount(e)} className="flex flex-col gap-2.5">
            <div className="grid grid-cols-2 gap-2">
              <input
                type="text"
                placeholder="账户名称"
                value={newAccName}
                onChange={(e) => setNewAccName(e.target.value)}
                className="mobile-input !min-h-[38px]"
              />
              <select
                value={newAccType}
                onChange={(e) => setNewAccType(e.target.value as 'asset' | 'liability')}
                className="mobile-select !min-h-[38px]"
              >
                <option value="asset">资产账户</option>
                <option value="liability">信用/负债</option>
              </select>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <input
                type="text"
                inputMode="decimal"
                placeholder={newAccType === 'asset' ? '初始余额' : '初始欠款'}
                value={newAccInit}
                onChange={(e) => setNewAccInit(e.target.value.replace(/[^\d.-]/g, ''))}
                className="mobile-input !min-h-[38px] tabular-nums"
              />
              {newAccType === 'liability' ? (
                <input
                  type="text"
                  inputMode="decimal"
                  placeholder="授信额度"
                  value={newAccLimit}
                  onChange={(e) => setNewAccLimit(e.target.value.replace(/[^\d.]/g, ''))}
                  className="mobile-input !min-h-[38px] tabular-nums"
                />
              ) : (
                <Button type="submit" variant="solid" size="sm" loading={accBusy}>
                  添加账户
                </Button>
              )}
            </div>
            {newAccType === 'liability' && (
              <Button type="submit" variant="solid" size="sm" loading={accBusy} className="self-end">
                添加负债账户
              </Button>
            )}
          </form>

          <div className="surface-group divide-y divide-[var(--line)]">
            {paymentMethods.map((pm) => (
              <div key={pm.id} className="flex items-center justify-between gap-2 px-4 py-2.5">
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <span className="truncate text-[14px] font-medium">{pm.name}</span>
                    <span className="soft-tag">{pm.type === 'asset' ? '资产' : '负债'}</span>
                  </div>
                  <div className="text-[12px] text-[var(--muted)] tabular-nums">
                    初始 {formatMoney(pm.initial_balance, { sign: 'none' })}
                    {pm.type === 'liability' && pm.credit_limit > 0
                      ? ` · 额度 ${formatMoney(pm.credit_limit, { sign: 'none' })}`
                      : ''}
                  </div>
                </div>
                <Button
                  variant="ghost"
                  size="xs"
                  iconOnly
                  aria-label={`删除账户 ${pm.name}`}
                  onClick={() => setDeletePmTarget(pm)}
                >
                  <Trash2 size={14} aria-hidden="true" />
                </Button>
              </div>
            ))}
          </div>
        </div>
      </FittedSheet>

      {/* Sub-sheet: Templates */}
      <FittedSheet
        open={templateSheetOpen}
        onClose={() => setTemplateSheetOpen(false)}
        title="记账模板"
      >
        <div className="flex flex-col gap-3 pb-2">
          {templates.length === 0 ? (
            <p className="m-0 py-6 text-center text-[13px] text-[var(--muted)]">
              暂无模板，可在记一笔面板中点击「存为模板」
            </p>
          ) : (
            <div className="surface-group divide-y divide-[var(--line)]">
              {templates.map((tpl) => (
                <div key={tpl.id} className="flex items-center justify-between gap-2 px-4 py-2.5">
                  <div className="min-w-0">
                    <div className="truncate text-[14px] font-medium">{tpl.name}</div>
                    <div className="text-[12px] text-[var(--muted)] tabular-nums">
                      {tpl.amount > 0 ? formatMoney(tpl.amount, { sign: 'none' }) : '不限金额'}
                      {tpl.category_name ? ` · ${tpl.category_name}` : ''}
                      {tpl.payment_method_name ? ` · ${tpl.payment_method_name}` : ''}
                    </div>
                  </div>
                  <Button
                    variant="ghost"
                    size="xs"
                    iconOnly
                    aria-label={`删除模板 ${tpl.name}`}
                    onClick={() => void handleDeleteTemplate(tpl.id, tpl.name)}
                  >
                    <Trash2 size={14} aria-hidden="true" />
                  </Button>
                </div>
              ))}
            </div>
          )}
        </div>
      </FittedSheet>

      {/* Sub-sheet: Exchange Rate */}
      <FittedSheet
        open={rateSheetOpen}
        onClose={() => setRateSheetOpen(false)}
        title="美元兑人民币汇率"
        locked={exchangeRateSaving}
      >
        <div className="flex flex-col gap-4 pb-2">
          <div className="flex items-center gap-2">
            <span className="text-[14px] text-[var(--ui-text-secondary)]">1 USD = ¥</span>
            <input
              type="text"
              inputMode="decimal"
              value={rateStr}
              onChange={(e) => setRateStr(e.target.value.replace(/[^\d.]/g, ''))}
              className="mobile-input flex-1 tabular-nums"
            />
          </div>
          {exchangeRate.updated_at && (
            <p className="m-0 text-[12px] text-[var(--muted)]">
              最近更新：{exchangeRate.updated_at.slice(0, 16).replace('T', ' ')}
            </p>
          )}
          <div className="flex items-center justify-between gap-2">
            <Button
              variant="subtle"
              size="sm"
              loading={exchangeRateSaving}
              onClick={async () => {
                const ok = await syncExchangeRate();
                if (ok) setRateSheetOpen(false);
              }}
            >
              <RefreshCw size={14} aria-hidden="true" />
              在线同步
            </Button>
            <Button
              variant="solid"
              size="md"
              loading={exchangeRateSaving}
              onClick={async () => {
                const n = Number(rateStr);
                if (!Number.isFinite(n) || n < 1 || n > 100) {
                  showToast('error', '汇率需在 1 至 100 之间');
                  return;
                }
                const ok = await updateExchangeRate(n);
                if (ok) setRateSheetOpen(false);
              }}
            >
              保存
            </Button>
          </div>
        </div>
      </FittedSheet>

      {/* Sub-sheet: CSV Import */}
      <FittedSheet
        open={importSheetOpen}
        onClose={() => setImportSheetOpen(false)}
        title="导入 CSV 账单"
        locked={importBusy}
      >
        <div className="flex flex-col gap-3.5 pb-2">
          <input
            ref={fileInputRef}
            type="file"
            accept=".csv,text/csv"
            className="hidden"
            onChange={(e) => void handleFilePick(e)}
          />
          <Button
            variant="subtle"
            size="sm"
            onClick={() => fileInputRef.current?.click()}
            className="self-start"
          >
            <Upload size={14} aria-hidden="true" />
            选择 CSV 文件
          </Button>
          <textarea
            rows={5}
            placeholder="或直接粘贴 CSV 内容（支持本应用导出的账单格式）"
            value={csvText}
            onChange={(e) => {
              setCsvText(e.target.value);
              setImportPreview(null);
            }}
            className="mobile-textarea"
          />

          {importPreview && (
            <div className="surface-panel flex flex-col gap-1.5 p-3 text-[12px]">
              <div className="font-medium text-[var(--ink)]">
                预检通过 {importPreview.valid_rows} / {importPreview.total_rows} 行
                {importPreview.skipped_rows > 0 ? `（跳过 ${importPreview.skipped_rows} 行）` : ''}
              </div>
              {importPreview.created_categories.length > 0 && (
                <div className="text-[var(--muted)]">
                  将自动建分类：{importPreview.created_categories.join('、')}
                </div>
              )}
              {importPreview.errors.slice(0, 3).map((err) => (
                <div key={err.row} className="text-[var(--ui-status-danger-fg)]">
                  第 {err.row} 行：{err.reason}
                </div>
              ))}
            </div>
          )}

          <div className="flex justify-end gap-2 pt-2 hairline-t">
            <Button
              variant="subtle"
              size="md"
              disabled={!csvText.trim() || importBusy}
              loading={importBusy && !importPreview}
              onClick={() => void handleDryRunImport()}
            >
              预检校验
            </Button>
            <Button
              variant="solid"
              size="md"
              disabled={!csvText.trim() || importBusy}
              loading={importBusy && Boolean(importPreview)}
              onClick={() => void handleConfirmImport()}
            >
              确认导入
            </Button>
          </div>
        </div>
      </FittedSheet>

      {/* Sub-sheet: Export & Hot Backup */}
      <FittedSheet
        open={exportSheetOpen}
        onClose={() => setExportSheetOpen(false)}
        title="导出与热备份"
        locked={exportBusy !== null}
      >
        <div className="flex flex-col gap-2 pb-2">
          <Button
            variant="ghost"
            className="ld-row"
            loading={exportBusy === 'csv'}
            onClick={() => void handleExport('csv')}
          >
            <Download aria-hidden="true" />
            <span className="ld-label">
              导出 CSV 账单
              <small>UTF-8 编码，兼容 Excel 与重新导入</small>
            </span>
          </Button>
          <Button
            variant="ghost"
            className="ld-row"
            loading={exportBusy === 'json'}
            onClick={() => void handleExport('json')}
          >
            <Download aria-hidden="true" />
            <span className="ld-label">
              导出 JSON 全量快照
              <small>包含账单、分类、账户、订阅与模板</small>
            </span>
          </Button>
          <Button
            variant="ghost"
            className="ld-row"
            loading={exportBusy === 'db'}
            onClick={() => void handleExport('db')}
          >
            <Database aria-hidden="true" />
            <span className="ld-label">
              下载 SQLite 热备份
              <small>一致性数据库文件，可直接恢复</small>
            </span>
          </Button>
        </div>
      </FittedSheet>

      {/* Confirmations */}
      <ConfirmDialog
        open={deleteCatTarget !== null}
        title="删除分类"
        description={deleteCatTarget ? `删除分类「${deleteCatTarget.name}」？若已被账单引用将无法删除。` : ''}
        confirmLabel="删除"
        danger
        busy={catBusy}
        onConfirm={() => void handleDeleteCategory()}
        onClose={() => setDeleteCatTarget(null)}
      />

      <ConfirmDialog
        open={deletePmTarget !== null}
        title="删除账户"
        description={deletePmTarget ? `删除账户「${deletePmTarget.name}」？若已被账单引用将无法删除。` : ''}
        confirmLabel="删除"
        danger
        busy={accBusy}
        onConfirm={() => void handleDeleteAccount()}
        onClose={() => setDeletePmTarget(null)}
      />

      <ConfirmDialog
        open={lockConfirmOpen}
        title="锁定账本"
        description="退出当前会话并返回密码解锁页？"
        confirmLabel="锁定"
        danger
        onConfirm={() => {
          setLockConfirmOpen(false);
          void logout();
        }}
        onClose={() => setLockConfirmOpen(false)}
      />
    </>
  );
};
