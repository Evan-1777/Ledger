import { useMemo, useRef, useState } from 'react';
import type { FC, ChangeEvent, FormEvent } from 'react';
import {
  Bookmark,
  ChevronDown,
  Database,
  DollarSign,
  Download,
  Lock,
  Plus,
  RefreshCw,
  Tag,
  Trash2,
  Upload,
  Wallet,
} from 'lucide-react';
import { Button, SegmentedControl } from '../ui';
import type { SegmentedOption } from '../ui';
import { api } from '../lib/api';
import type { Category, CSVImportResult, PaymentMethod } from '../lib/api';
import { formatMoney } from '../lib/format';
import { isMyGoPlatform } from '../native/mygo';
import { lifecycle } from '../native/lifecycle';
import { useLedger } from '../state/LedgerContext';
import { usePreferences } from '../state/PreferencesContext';
import type { ThemeMode } from '../state/PreferencesContext';
import { useSession } from '../state/SessionContext';
import { useAppShell } from '../components/AppShell';
import { MobileClientSettings } from '../components/MobileClientSettings';
import {
  ConfirmDialog,
  FittedSheet,
  MobileHeader,
  SectionLabel,
  SettingRow,
  SwitchRow,
} from '../components/primitives';

const THEME_OPTIONS: readonly SegmentedOption<ThemeMode>[] = [
  { id: 'system', label: '跟随系统' },
  { id: 'light', label: '浅色' },
  { id: 'dark', label: '深色' },
];

const CAT_TYPE_OPTIONS: readonly SegmentedOption<'expense' | 'income'>[] = [
  { id: 'expense', label: '支出分类' },
  { id: 'income', label: '收入分类' },
];

const APP_VERSION = import.meta.env.VITE_APP_VERSION || '1.1.0beta2';

export const SettingsPage: FC = () => {
  const { logout } = useSession();
  const { themeMode, setThemeMode, assetsHidden, setAssetsHidden } = usePreferences();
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
  const { scrolled } = useAppShell();

  const isMyGo = isMyGoPlatform();

  // Sub-sheet states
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
    <div className="mobile-dock-clearance">
      <MobileHeader title="设置" scrolled={scrolled} />

      <div className="flex flex-col gap-5 px-4 pt-1">
        {/* Appearance & Preferences */}
        <section aria-label="外观与偏好">
          <SectionLabel title="外观与偏好" />
          <div className="surface-group">
            <div className="flex flex-col gap-2 px-4 py-3">
              <span className="text-[14px] font-medium text-[var(--ui-text-primary)]">
                主题外观
              </span>
              <SegmentedControl
                ariaLabel="主题外观"
                options={THEME_OPTIONS}
                value={themeMode}
                onValueChange={(next) => {
                  lifecycle.impactLight();
                  setThemeMode(next);
                }}
                pageLevel
                size="sm"
              />
            </div>
            <SwitchRow
              label="隐藏资产金额"
              description="在资产页默认遮蔽余额与净资产数字"
              checked={assetsHidden}
              onCheckedChange={setAssetsHidden}
            />
          </div>
        </section>

        {/* MyGo Android Client Section (only rendered on MyGo) */}
        <MobileClientSettings />

        {/* Ledger Configuration */}
        <section aria-label="账本配置">
          <SectionLabel title="账本配置" />
          <div className="surface-group">
            <SettingRow
              icon={<Tag size={15} />}
              label="分类与标签"
              value={`${nonSystemCategories.length} 分类 · ${totalTagsCount} 标签`}
              onClick={() => setCatSheetOpen(true)}
            />
            <SettingRow
              icon={<Wallet size={15} />}
              label="支付账户"
              value={`${paymentMethods.length} 个`}
              onClick={() => setAccountSheetOpen(true)}
            />
            <SettingRow
              icon={<Bookmark size={15} />}
              label="记账模板"
              value={`${templates.length} 个`}
              onClick={() => setTemplateSheetOpen(true)}
            />
            <SettingRow
              icon={<DollarSign size={15} />}
              label="美元汇率"
              value={`¥${exchangeRate.usd_cny.toFixed(4)}`}
              onClick={() => {
                setRateStr(exchangeRate.usd_cny.toFixed(4));
                setRateSheetOpen(true);
              }}
            />
          </div>
        </section>

        {/* Data & Backup */}
        <section aria-label="数据与备份">
          <SectionLabel title="数据与备份" />
          <div className="surface-group">
            <SettingRow
              icon={<Upload size={15} />}
              label="导入 CSV 账单"
              onClick={() => {
                setImportPreview(null);
                setImportSheetOpen(true);
              }}
            />
            <SettingRow
              icon={<Download size={15} />}
              label="导出与热备份"
              value="CSV / JSON / DB"
              onClick={() => setExportSheetOpen(true)}
            />
          </div>
        </section>

        {/* Security (hidden in MyGo offline-first mode) */}
        {!isMyGo && (
          <section aria-label="安全">
            <SectionLabel title="安全" />
            <div className="surface-group">
              <SettingRow
                icon={<Lock size={15} />}
                label="锁定账本"
                danger
                onClick={() => setLockConfirmOpen(true)}
              />
            </div>
          </section>
        )}

        {/* Quiet Version Footer */}
        <footer className="pb-2 text-center text-[12px] text-[var(--ui-text-quaternary)] tabular-nums">
          版本 v{APP_VERSION}
        </footer>
      </div>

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
            <label className="inline-flex items-center gap-2 text-[12px] text-[var(--ui-text-muted)]">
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
                        className={`shrink-0 text-[var(--ui-text-muted)] transition-transform ${
                          expanded ? 'rotate-180' : ''
                        }`}
                        aria-hidden="true"
                      />
                      <span className="truncate text-[14px] font-medium text-[var(--ui-text-primary)]">
                        {cat.name}
                      </span>
                      <span className="text-[11px] text-[var(--ui-text-muted)] tabular-nums">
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
                            className="inline-flex items-center gap-1 rounded-full bg-[var(--ui-surface-panel)] py-1 pl-2.5 pr-1.5 text-[12px] text-[var(--ui-text-primary)]"
                          >
                            <span>{tag.name}</span>
                            <button
                              type="button"
                              aria-label={`删除标签 ${tag.name}`}
                              onClick={() => void handleDeleteTag(tag.id)}
                              className="inline-flex h-4 w-4 items-center justify-center rounded-full text-[var(--ui-text-muted)] hover:text-[var(--ui-status-danger-fg)]"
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

          <div className="surface-group divide-y divide-[var(--ui-border-hairline)]">
            {paymentMethods.map((pm) => (
              <div key={pm.id} className="flex items-center justify-between gap-2 px-4 py-2.5">
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <span className="truncate text-[14px] font-medium">{pm.name}</span>
                    <span className="soft-tag">{pm.type === 'asset' ? '资产' : '负债'}</span>
                  </div>
                  <div className="text-[12px] text-[var(--ui-text-muted)] tabular-nums">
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
            <p className="m-0 py-6 text-center text-[13px] text-[var(--ui-text-muted)]">
              暂无模板，可在记一笔面板中点击「存为模板」
            </p>
          ) : (
            <div className="surface-group divide-y divide-[var(--ui-border-hairline)]">
              {templates.map((tpl) => (
                <div key={tpl.id} className="flex items-center justify-between gap-2 px-4 py-2.5">
                  <div className="min-w-0">
                    <div className="truncate text-[14px] font-medium">{tpl.name}</div>
                    <div className="text-[12px] text-[var(--ui-text-muted)] tabular-nums">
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
            <p className="m-0 text-[12px] text-[var(--ui-text-muted)]">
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
              <div className="font-medium text-[var(--ui-text-primary)]">
                预检通过 {importPreview.valid_rows} / {importPreview.total_rows} 行
                {importPreview.skipped_rows > 0 ? `（跳过 ${importPreview.skipped_rows} 行）` : ''}
              </div>
              {importPreview.created_categories.length > 0 && (
                <div className="text-[var(--ui-text-muted)]">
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

          <div className="flex justify-end gap-2">
            <Button
              variant="subtle"
              size="md"
              disabled={!csvText.trim() || importBusy}
              loading={importBusy && !importPreview}
              onClick={() => void handleDryRunImport()}
            >
              预检数据
            </Button>
            {importPreview && importPreview.valid_rows > 0 && (
              <Button
                variant="solid"
                size="md"
                loading={importBusy}
                onClick={() => void handleConfirmImport()}
              >
                导入 {importPreview.valid_rows} 笔
              </Button>
            )}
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
        <div className="surface-group mb-2">
          <SettingRow
            icon={<Download size={15} />}
            label="导出 CSV 账单"
            value={exportBusy === 'csv' ? '导出中…' : '.csv'}
            onClick={() => void handleExport('csv')}
          />
          <SettingRow
            icon={<Download size={15} />}
            label="导出 JSON 全量快照"
            value={exportBusy === 'json' ? '导出中…' : '.json'}
            onClick={() => void handleExport('json')}
          />
          <SettingRow
            icon={<Database size={15} />}
            label="下载 SQLite 数据库热备份"
            value={exportBusy === 'db' ? '导出中…' : '.db'}
            onClick={() => void handleExport('db')}
          />
        </div>
      </FittedSheet>

      <ConfirmDialog
        open={lockConfirmOpen}
        title="锁定账本"
        description="将退出当前登录状态，下次进入需要重新输入管理员密码。"
        confirmLabel="锁定"
        danger
        onConfirm={() => {
          setLockConfirmOpen(false);
          void logout();
        }}
        onClose={() => setLockConfirmOpen(false)}
      />

      <ConfirmDialog
        open={deleteCatTarget !== null}
        title="删除分类"
        description={
          deleteCatTarget
            ? `删除分类「${deleteCatTarget.name}」及其下属标签？已被账单引用的分类无法删除。`
            : ''
        }
        confirmLabel="删除"
        danger
        busy={catBusy}
        onConfirm={() => void handleDeleteCategory()}
        onClose={() => setDeleteCatTarget(null)}
      />

      <ConfirmDialog
        open={deletePmTarget !== null}
        title="删除账户"
        description={
          deletePmTarget
            ? `删除账户「${deletePmTarget.name}」？已被账单引用的账户无法删除。`
            : ''
        }
        confirmLabel="删除"
        danger
        busy={accBusy}
        onConfirm={() => void handleDeleteAccount()}
        onClose={() => setDeletePmTarget(null)}
      />
    </div>
  );
};
