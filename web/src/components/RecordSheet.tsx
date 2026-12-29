import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import type { FC } from 'react';
import { z } from 'zod';
import { api } from '../lib/api';
import type { TransactionTemplate } from '../lib/api';
import { fromLocalInputValue, formatMoney, toLocalInputValue } from '../lib/format';
import {
  categoryHasTags,
  parseFee,
  parsePositiveAmount,
  repaymentReady,
  resolveRecordDescription,
  sourceChannels,
  targetChannels,
  transferReady,
} from '../pages/recordRules';
import type { RecordType } from '../pages/recordRules';
import { useLedger } from '../state/LedgerContext';
import { useMobileClient } from '../state/MobileClientContext';
import { useAppShell } from './AppShell';
import type { RecordDraft } from './AppShell';
import { BookmarkIcon, ChevronDownIcon, CloseIcon, PlusIcon } from './Icons';
import { Button, CapsuleTabs, PickerSheet, SheetDialog } from './primitives';

const RECORD_TYPE_OPTIONS: Array<{ value: RecordType; label: string }> = [
  { value: 'expense', label: '支出' },
  { value: 'income', label: '收入' },
  { value: 'transfer', label: '转账' },
  { value: 'repayment', label: '还款' },
];

const amountSchema = z
  .string()
  .refine((v) => parsePositiveAmount(v) !== null, { message: '请输入大于 0 的金额' });

const feeSchema = z
  .string()
  .refine((v) => parseFee(v) !== null, { message: '手续费不能为负数' });

function nowLocalInput(): string {
  return toLocalInputValue(new Date().toISOString());
}

export const RecordSheet: FC = () => {
  const {
    categories,
    paymentMethods,
    templates,
    onTransactionMutated,
    onTemplatesMutated,
    showToast,
  } = useLedger();
  const {
    recordSheetOpen,
    editingTransaction,
    recordDraft,
    closeRecordSheet,
    clearRecordDraft,
    navigateToSettings,
  } = useAppShell();
  const mobileClient = useMobileClient();

  const isEdit = Boolean(editingTransaction);

  const [type, setType] = useState<RecordType>('expense');
  const [amount, setAmount] = useState('');
  const [fee, setFee] = useState('');
  const [feeExpanded, setFeeExpanded] = useState(false);
  const [description, setDescription] = useState('');
  const [categoryId, setCategoryId] = useState<number | null>(null);
  const [tagId, setTagId] = useState<number | null>(null);
  const [paymentMethodId, setPaymentMethodId] = useState<number | null>(null);
  const [sourcePaymentMethodId, setSourcePaymentMethodId] = useState<number | null>(null);
  const [transactedAt, setTransactedAt] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});

  // Save-as-template inline state
  const [savingTemplate, setSavingTemplate] = useState(false);
  const [templatePromptOpen, setTemplatePromptOpen] = useState(false);
  const [templateName, setTemplateName] = useState('');

  // Pickers
  const [picker, setPicker] = useState<'category' | 'tag' | 'target' | 'source' | null>(null);

  const submitLockRef = useRef(false);
  const amountInputRef = useRef<HTMLInputElement | null>(null);
  const amountId = useId();
  const descId = useId();
  const feeId = useId();
  const timeId = useId();

  const availableCategories = useMemo(
    () => categories.filter((c) => c.type === type),
    [categories, type]
  );

  const selectedCategory = useMemo(
    () => availableCategories.find((c) => c.id === categoryId) ?? null,
    [availableCategories, categoryId]
  );

  const selectedTag = useMemo(
    () => selectedCategory?.tags.find((t) => t.id === tagId) ?? null,
    [selectedCategory, tagId]
  );

  const targets = useMemo(
    () => targetChannels(type, paymentMethods),
    [type, paymentMethods]
  );

  const sources = useMemo(
    () => sourceChannels(type, paymentMethods, paymentMethodId),
    [type, paymentMethods, paymentMethodId]
  );

  const selectedTarget = useMemo(
    () => targets.find((p) => p.id === paymentMethodId) ?? null,
    [targets, paymentMethodId]
  );

  const selectedSource = useMemo(
    () => sources.find((p) => p.id === sourcePaymentMethodId) ?? null,
    [sources, sourcePaymentMethodId]
  );

  // Single open transition initialization (never resets on background config refresh)
  const wasOpenRef = useRef(false);
  useEffect(() => {
    const justOpened = recordSheetOpen && !wasOpenRef.current;
    wasOpenRef.current = recordSheetOpen;
    if (!justOpened) return;

    setErrors({});
    setPicker(null);
    setTemplatePromptOpen(false);
    setTemplateName('');

    if (editingTransaction) {
      const txType = editingTransaction.type;
      setType(txType);
      setAmount(Math.abs(editingTransaction.amount).toFixed(2));
      const txFee = editingTransaction.fee ?? 0;
      setFee(txFee > 0 ? txFee.toFixed(2) : '');
      setFeeExpanded(txFee > 0);
      setDescription(editingTransaction.description);
      setCategoryId(editingTransaction.category_id);
      setTagId(editingTransaction.tag_id);
      setPaymentMethodId(editingTransaction.payment_method_id);
      setSourcePaymentMethodId(editingTransaction.source_payment_method_id ?? null);
      setTransactedAt(toLocalInputValue(editingTransaction.transacted_at));
      return;
    }

    if (recordDraft) {
      setType(recordDraft.type);
      setAmount(recordDraft.amount);
      setFee(recordDraft.fee);
      setFeeExpanded(Boolean(recordDraft.feeExpanded || recordDraft.fee));
      setDescription(recordDraft.description);
      setCategoryId(recordDraft.categoryId);
      setTagId(recordDraft.tagId);
      setPaymentMethodId(recordDraft.paymentMethodId);
      setSourcePaymentMethodId(recordDraft.sourcePaymentMethodId);
      setTransactedAt(recordDraft.transactedAt || nowLocalInput());
      return;
    }

    const defaultType: RecordType = mobileClient.enabled
      ? mobileClient.settings.default_entry_type
      : 'expense';
    const defaultCats = categories.filter((c) => c.type === defaultType);
    const firstCat = defaultCats.find((c) => c.tags.length > 0) ?? defaultCats[0] ?? null;
    const defaultTargets = targetChannels(defaultType, paymentMethods);
    const preferredPmId = mobileClient.enabled
      ? mobileClient.settings.default_payment_method_id
      : 0;
    const chosenTarget =
      (preferredPmId > 0 ? defaultTargets.find((p) => p.id === preferredPmId) : undefined) ??
      defaultTargets[0] ??
      null;
    const defaultSources = sourceChannels(defaultType, paymentMethods, chosenTarget?.id ?? null);

    setType(defaultType);
    setAmount('');
    setFee('');
    setFeeExpanded(false);
    setDescription('');
    setCategoryId(firstCat?.id ?? null);
    setTagId(firstCat?.tags[0]?.id ?? null);
    setPaymentMethodId(chosenTarget?.id ?? null);
    setSourcePaymentMethodId(defaultType === 'transfer' ? (defaultSources[0]?.id ?? null) : null);
    setTransactedAt(nowLocalInput());

    // Focus amount input on desktop new record only if user has not already focused another input
    if (typeof window !== 'undefined' && window.innerWidth >= 840) {
      const raf = window.requestAnimationFrame(() => {
        const active = document.activeElement;
        if (
          active instanceof HTMLInputElement ||
          active instanceof HTMLTextAreaElement ||
          active instanceof HTMLSelectElement
        ) {
          return;
        }
        amountInputRef.current?.focus({ preventScroll: true });
      });
      return () => window.cancelAnimationFrame(raf);
    }
  }, [
    recordSheetOpen,
    editingTransaction,
    recordDraft,
    categories,
    paymentMethods,
    mobileClient.enabled,
    mobileClient.settings.default_entry_type,
    mobileClient.settings.default_payment_method_id,
  ]);

  // Incremental fallback if config arrives after sheet opens
  useEffect(() => {
    if (!recordSheetOpen || editingTransaction) return;
    if ((type === 'expense' || type === 'income') && !categoryId && availableCategories.length > 0) {
      const cat = availableCategories.find((c) => c.tags.length > 0) ?? availableCategories[0];
      setCategoryId(cat.id);
      setTagId(cat.tags[0]?.id ?? null);
    }
    if (!paymentMethodId && targets.length > 0) {
      setPaymentMethodId(targets[0].id);
    }
    if (type === 'transfer' && !sourcePaymentMethodId && sources.length > 0) {
      setSourcePaymentMethodId(sources[0].id);
    }
  }, [
    recordSheetOpen,
    editingTransaction,
    type,
    categoryId,
    paymentMethodId,
    sourcePaymentMethodId,
    availableCategories,
    targets,
    sources,
  ]);

  const handleTypeChange = (nextType: RecordType) => {
    if (isEdit) return;
    setType(nextType);
    setErrors({});

    const nextTargets = targetChannels(nextType, paymentMethods);
    const keepTarget = nextTargets.some((c) => c.id === paymentMethodId);
    const resolvedTarget = keepTarget ? paymentMethodId : nextTargets[0]?.id ?? null;
    setPaymentMethodId(resolvedTarget);

    if (nextType === 'transfer') {
      const nextSources = sourceChannels('transfer', paymentMethods, resolvedTarget);
      setSourcePaymentMethodId(nextSources[0]?.id ?? null);
    } else if (nextType === 'repayment') {
      const nextSources = sourceChannels('repayment', paymentMethods, resolvedTarget);
      setSourcePaymentMethodId(nextSources[0]?.id ?? null);
    } else {
      setSourcePaymentMethodId(null);
      setFee('');
      setFeeExpanded(false);
    }

    if (nextType === 'expense' || nextType === 'income') {
      const cats = categories.filter((c) => c.type === nextType);
      const firstCat = cats.find((c) => c.tags.length > 0) ?? cats[0] ?? null;
      setCategoryId(firstCat?.id ?? null);
      setTagId(firstCat?.tags[0]?.id ?? null);
    } else {
      setCategoryId(null);
      setTagId(null);
    }
  };

  const applyTemplate = (tpl: TransactionTemplate) => {
    setErrors({});
    setType(tpl.type);
    setAmount(tpl.amount > 0 ? tpl.amount.toFixed(2) : '');
    const tplFee = tpl.fee ?? 0;
    setFee(tplFee > 0 ? tplFee.toFixed(2) : '');
    setFeeExpanded(tplFee > 0);
    setDescription(tpl.description || tpl.name);

    const nextTargets = targetChannels(tpl.type, paymentMethods);
    const validTarget =
      tpl.payment_method_id && nextTargets.some((c) => c.id === tpl.payment_method_id)
        ? tpl.payment_method_id
        : nextTargets[0]?.id ?? null;
    setPaymentMethodId(validTarget);

    if (tpl.type === 'transfer' || tpl.type === 'repayment') {
      const nextSources = sourceChannels(tpl.type, paymentMethods, validTarget);
      const validSource =
        tpl.source_payment_method_id &&
        nextSources.some((c) => c.id === tpl.source_payment_method_id)
          ? tpl.source_payment_method_id
          : nextSources[0]?.id ?? null;
      setSourcePaymentMethodId(validSource);
      setCategoryId(null);
      setTagId(null);
    } else {
      setSourcePaymentMethodId(null);
      const cats = categories.filter((c) => c.type === tpl.type);
      const matchedCat =
        (tpl.category_id && cats.find((c) => c.id === tpl.category_id)) ||
        cats.find((c) => c.tags.length > 0) ||
        cats[0] ||
        null;
      setCategoryId(matchedCat?.id ?? null);
      const matchedTag =
        (matchedCat && tpl.tag_id && matchedCat.tags.find((t) => t.id === tpl.tag_id)) ||
        matchedCat?.tags[0] ||
        null;
      setTagId(matchedTag?.id ?? null);
    }
  };

  const currentDraft = useCallback(
    (): RecordDraft => ({
      type,
      amount,
      fee,
      feeExpanded,
      description,
      categoryId,
      tagId,
      paymentMethodId,
      sourcePaymentMethodId,
      transactedAt,
    }),
    [type, amount, fee, feeExpanded, description, categoryId, tagId, paymentMethodId, sourcePaymentMethodId, transactedAt]
  );

  const openPickerSafe = (target: 'category' | 'tag' | 'target' | 'source') => {
    if (document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }
    setPicker(target);
  };

  const canTransfer = transferReady(paymentMethods);
  const canRepay = repaymentReady(paymentMethods);
  const missingTagBlock =
    (type === 'expense' || type === 'income') &&
    selectedCategory !== null &&
    !categoryHasTags(selectedCategory);

  const handleSaveAsTemplate = async () => {
    const name = templateName.trim() || description.trim() || selectedTag?.name || selectedCategory?.name || '';
    if (!name) {
      showToast('error', '请先输入模板名称');
      return;
    }
    setSavingTemplate(true);
    try {
      await api.createTemplate({
        name,
        type,
        amount: parsePositiveAmount(amount) ?? 0,
        fee: type === 'transfer' ? parseFee(fee) ?? 0 : 0,
        description: description.trim() || name,
        payment_method_id: paymentMethodId,
        source_payment_method_id: sourcePaymentMethodId,
        category_id: type === 'expense' || type === 'income' ? categoryId : null,
        tag_id: type === 'expense' || type === 'income' ? tagId : null,
        sort_order: templates.length + 1,
      });
      await onTemplatesMutated();
      setTemplatePromptOpen(false);
      setTemplateName('');
      showToast('success', `已存为模板「${name}」`);
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : '保存模板失败');
    } finally {
      setSavingTemplate(false);
    }
  };

  const handleSubmit = async () => {
    if (submitLockRef.current) return;
    const nextErrors: Record<string, string> = {};

    const amtCheck = amountSchema.safeParse(amount);
    if (!amtCheck.success) {
      nextErrors.amount = amtCheck.error.issues[0]?.message ?? '请输入有效金额';
    }
    if (type === 'transfer') {
      const feeCheck = feeSchema.safeParse(fee);
      if (!feeCheck.success) {
        nextErrors.fee = feeCheck.error.issues[0]?.message ?? '手续费无效';
      }
      if (!sourcePaymentMethodId) nextErrors.source = '请选择转出账户';
      if (!paymentMethodId) nextErrors.target = '请选择转入账户';
      if (sourcePaymentMethodId && paymentMethodId && sourcePaymentMethodId === paymentMethodId) {
        nextErrors.target = '转出与转入账户不能相同';
      }
    } else if (type === 'repayment') {
      if (!paymentMethodId) nextErrors.target = '请选择还款负债账户';
    } else {
      if (!categoryId) nextErrors.category = '请选择分类';
      if (!tagId) nextErrors.tag = '请选择细分标签';
      if (!paymentMethodId) nextErrors.target = '请选择支付渠道';
    }

    if (Object.keys(nextErrors).length > 0) {
      setErrors(nextErrors);
      if (nextErrors.amount) amountInputRef.current?.focus();
      return;
    }

    const parsedAmount = parsePositiveAmount(amount)!;
    const parsedFee = type === 'transfer' ? parseFee(fee) ?? 0 : 0;
    const resolvedDesc = resolveRecordDescription({
      type,
      rawDescription: description,
      categoryName: selectedCategory?.name,
      tagName: selectedTag?.name,
    });
    const isoTime = transactedAt ? fromLocalInputValue(transactedAt) : new Date().toISOString();

    submitLockRef.current = true;
    setSubmitting(true);
    try {
      const payload = {
        type,
        amount: parsedAmount,
        fee: parsedFee,
        description: resolvedDesc,
        payment_method_id: paymentMethodId!,
        source_payment_method_id:
          type === 'transfer' || type === 'repayment'
            ? sourcePaymentMethodId ?? undefined
            : undefined,
        category_id: type === 'expense' || type === 'income' ? categoryId! : 0,
        tag_id: type === 'expense' || type === 'income' ? tagId! : 0,
        transacted_at: isoTime || undefined,
      };

      if (editingTransaction) {
        await api.updateTransaction(editingTransaction.id, payload);
        showToast('success', '账单已更新');
      } else {
        await api.createTransaction(payload);
        showToast('success', '已记录');
      }
      clearRecordDraft();
      closeRecordSheet();
      await onTransactionMutated();
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : '保存失败');
    } finally {
      submitLockRef.current = false;
      setSubmitting(false);
    }
  };

  const toneColor =
    type === 'income'
      ? 'var(--fin-income)'
      : type === 'transfer'
        ? 'var(--fin-transfer)'
        : type === 'repayment'
          ? 'var(--fin-repay)'
          : 'var(--fin-expense)';

  return (
    <>
      <SheetDialog
        open={recordSheetOpen}
        onClose={closeRecordSheet}
        title={isEdit ? '编辑账单' : '记一笔'}
        busy={submitting}
        initialFocus={false}
        footer={
          <div className="flex w-full items-center justify-between gap-2">
            {!isEdit ? (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  setTemplateName(description.trim() || selectedTag?.name || '');
                  setTemplatePromptOpen((p) => !p);
                }}
                disabled={submitting}
              >
                <BookmarkIcon size={14} />
                存为模板
              </Button>
            ) : (
              <span />
            )}
            <div className="flex items-center gap-2">
              <Button variant="ghost" size="sm" onClick={closeRecordSheet} disabled={submitting}>
                取消
              </Button>
              <Button
                variant="primary"
                size="sm"
                loading={submitting}
                disabled={
                  missingTagBlock ||
                  (type === 'transfer' && !canTransfer) ||
                  (type === 'repayment' && !canRepay)
                }
                onClick={() => void handleSubmit()}
              >
                {isEdit ? '保存更改' : '保存'}
              </Button>
            </div>
          </div>
        }
      >
        <div className="flex flex-col gap-4">
          {/* Type Switcher */}
          <CapsuleTabs
            value={type}
            onChange={handleTypeChange}
            options={RECORD_TYPE_OPTIONS}
            ariaLabel="账单类型"
            fullWidth
            disabled={isEdit}
          />

          {/* Quick Templates Strip (create mode only, when templates exist) */}
          {!isEdit && templates.length > 0 ? (
            <div className="flex flex-col gap-1.5">
              <div className="text-[12px] font-medium text-[var(--ui-text-muted)]">常用模板</div>
              <div className="flex flex-wrap gap-1.5">
                {templates.map((tpl) => {
                  const dotColor =
                    tpl.type === 'income'
                      ? 'var(--fin-income)'
                      : tpl.type === 'transfer'
                        ? 'var(--fin-transfer)'
                        : tpl.type === 'repayment'
                          ? 'var(--fin-repay)'
                          : 'var(--fin-expense)';
                  const typeLabel =
                    tpl.type === 'income'
                      ? '收入'
                      : tpl.type === 'transfer'
                        ? '转账'
                        : tpl.type === 'repayment'
                          ? '还款'
                          : '支出';
                  return (
                    <button
                      key={tpl.id}
                      type="button"
                      onClick={() => applyTemplate(tpl)}
                      title={`${tpl.name}（${typeLabel}）`}
                      className="inline-flex h-7 items-center gap-1.5 rounded-[var(--ui-radius-pill)] bg-[var(--ui-surface-subtle)] px-2.5 text-[12px] font-medium text-[var(--ui-text-primary)] transition-colors hover:bg-[var(--ui-surface-interactive-hover)] cursor-pointer"
                    >
                      <span
                        aria-hidden="true"
                        className="h-1.5 w-1.5 shrink-0 rounded-full"
                        style={{ backgroundColor: dotColor }}
                      />
                      <span className="sr-only">{typeLabel}模板：</span>
                      <span>{tpl.name}</span>
                      {tpl.amount > 0 ? (
                        <span className="num text-[11px] text-[var(--ui-text-muted)]">
                          ¥{formatMoney(tpl.amount, { sign: 'none', withCurrency: false })}
                        </span>
                      ) : null}
                    </button>
                  );
                })}
              </div>
            </div>
          ) : null}

          {/* Save-as-Template Inline Panel */}
          {templatePromptOpen ? (
            <div className="flex flex-wrap items-center gap-2 rounded-[var(--ui-radius-ctrl)] bg-[var(--ui-surface-subtle)] p-2.5">
              <input
                type="text"
                placeholder="模板名称"
                value={templateName}
                onChange={(e) => setTemplateName(e.target.value)}
                className="mono-input flex-1 min-w-[160px]"
              />
              <Button size="sm" variant="primary" loading={savingTemplate} onClick={() => void handleSaveAsTemplate()}>
                保存模板
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setTemplatePromptOpen(false)}>
                取消
              </Button>
            </div>
          ) : null}

          {/* Guard banners for transfer / repayment prerequisites */}
          {type === 'transfer' && !canTransfer ? (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-[var(--ui-radius-ctrl)] border border-[var(--ui-status-warning-border)] bg-[var(--ui-status-warning-bg)] px-3.5 py-2.5 text-[13px] text-[var(--ui-status-warning-fg)]">
              <span>至少需要 2 个资产渠道才可记转账</span>
              <Button
                size="sm"
                variant="secondary"
                onClick={() => navigateToSettings('channels', { preserveDraft: currentDraft() })}
              >
                去添加渠道
              </Button>
            </div>
          ) : null}

          {type === 'repayment' && !canRepay ? (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-[var(--ui-radius-ctrl)] border border-[var(--ui-status-warning-border)] bg-[var(--ui-status-warning-bg)] px-3.5 py-2.5 text-[13px] text-[var(--ui-status-warning-fg)]">
              <span>暂无负债渠道</span>
              <Button
                size="sm"
                variant="secondary"
                onClick={() => navigateToSettings('channels', { preserveDraft: currentDraft() })}
              >
                去添加负债渠道
              </Button>
            </div>
          ) : null}

          {/* Amount Card (recessed subtle surface, 0.5px hairline) */}
          <div className="mono-subtle-card px-4 py-3.5">
            <div className="flex items-center justify-between">
              <label htmlFor={amountId} className="text-[12px] font-medium text-[var(--ui-text-muted)]">
                金额
              </label>
              {type === 'transfer' && !feeExpanded ? (
                <button
                  type="button"
                  onClick={() => setFeeExpanded(true)}
                  className="inline-flex items-center gap-1 text-[12px] font-medium text-[var(--ui-text-secondary)] hover:text-[var(--ui-text-primary)] cursor-pointer"
                >
                  <PlusIcon size={12} />
                  手续费
                </button>
              ) : null}
            </div>
            <div className="mt-1.5 flex items-baseline gap-1.5">
              <span className="text-[20px] font-medium" style={{ color: toneColor }}>
                ¥
              </span>
              <input
                ref={amountInputRef}
                id={amountId}
                type="text"
                inputMode="decimal"
                placeholder="0.00"
                value={amount}
                aria-invalid={Boolean(errors.amount)}
                aria-describedby={errors.amount ? `${amountId}-err` : undefined}
                onChange={(e) => {
                  const v = e.target.value;
                  if (/^\d*\.?\d{0,2}$/.test(v)) {
                    setAmount(v);
                    if (errors.amount) setErrors((prev) => ({ ...prev, amount: '' }));
                  }
                }}
                className="num w-full bg-transparent text-[28px] font-medium leading-none tracking-[-0.02em] outline-none placeholder:text-[var(--ui-text-muted)]/50"
                style={{ color: toneColor }}
              />
            </div>
            {errors.amount ? (
              <p id={`${amountId}-err`} className="mt-1.5 text-[12px] text-[var(--ui-status-danger-fg)]">
                {errors.amount}
              </p>
            ) : null}

            {type === 'transfer' && feeExpanded ? (
              <div className="mt-3 flex items-center gap-2 border-t border-[var(--ui-border-subtle)] pt-2.5">
                <label htmlFor={feeId} className="shrink-0 text-[12px] text-[var(--ui-text-muted)]">
                  手续费 ¥
                </label>
                <input
                  id={feeId}
                  type="text"
                  inputMode="decimal"
                  placeholder="0.00"
                  value={fee}
                  onChange={(e) => {
                    const v = e.target.value;
                    if (/^\d*\.?\d{0,2}$/.test(v)) {
                      setFee(v);
                      if (errors.fee) setErrors((prev) => ({ ...prev, fee: '' }));
                    }
                  }}
                  className="num flex-1 bg-transparent text-[14px] font-medium text-[var(--ui-text-primary)] outline-none"
                />
                <button
                  type="button"
                  aria-label="移除手续费"
                  onClick={() => {
                    setFee('');
                    setFeeExpanded(false);
                  }}
                  className="inline-flex h-6 w-6 items-center justify-center rounded-full text-[var(--ui-text-muted)] hover:bg-[var(--ui-surface-interactive-hover)] cursor-pointer"
                >
                  <CloseIcon size={13} />
                </button>
              </div>
            ) : null}
          </div>

          {/* Category & Tag selectors (expense / income only) */}
          {type === 'expense' || type === 'income' ? (
            <div className="grid grid-cols-2 gap-3">
              <div className="flex flex-col gap-1">
                <span className="text-[12px] font-medium text-[var(--ui-text-muted)]">分类</span>
                <button
                  type="button"
                  aria-label="分类"
                  onClick={() => openPickerSafe('category')}
                  className="flex h-9 items-center justify-between gap-2 rounded-[var(--ui-radius-ctrl)] border border-[var(--ui-border-default)] bg-[var(--ui-surface-elevated)] px-3 text-left text-[13.5px] text-[var(--ui-text-primary)] hover:border-[var(--ui-border-strong)] max-[599px]:h-11 cursor-pointer"
                >
                  <span className="truncate">{selectedCategory?.name ?? '选择分类'}</span>
                  <ChevronDownIcon size={14} className="shrink-0 text-[var(--ui-text-muted)]" />
                </button>
                {errors.category ? (
                  <p className="text-[12px] text-[var(--ui-status-danger-fg)]">{errors.category}</p>
                ) : null}
              </div>

              <div className="flex flex-col gap-1">
                <span className="text-[12px] font-medium text-[var(--ui-text-muted)]">细分标签</span>
                <button
                  type="button"
                  aria-label="细分标签"
                  disabled={!selectedCategory || selectedCategory.tags.length === 0}
                  onClick={() => openPickerSafe('tag')}
                  className="flex h-9 items-center justify-between gap-2 rounded-[var(--ui-radius-ctrl)] border border-[var(--ui-border-default)] bg-[var(--ui-surface-elevated)] px-3 text-left text-[13.5px] text-[var(--ui-text-primary)] hover:border-[var(--ui-border-strong)] disabled:bg-[var(--ui-surface-subtle)] disabled:text-[var(--ui-text-muted)] disabled:cursor-not-allowed max-[599px]:h-11 cursor-pointer"
                >
                  <span className="truncate">{selectedTag?.name ?? '选择标签'}</span>
                  <ChevronDownIcon size={14} className="shrink-0 text-[var(--ui-text-muted)]" />
                </button>
                {errors.tag ? (
                  <p className="text-[12px] text-[var(--ui-status-danger-fg)]">{errors.tag}</p>
                ) : null}
              </div>
            </div>
          ) : null}

          {missingTagBlock ? (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-[var(--ui-radius-ctrl)] border border-[var(--ui-status-warning-border)] bg-[var(--ui-status-warning-bg)] px-3.5 py-2.5 text-[13px] text-[var(--ui-status-warning-fg)]">
              <span>「{selectedCategory?.name}」尚未添加细分标签</span>
              <Button
                size="sm"
                variant="secondary"
                onClick={() => navigateToSettings('categories', { preserveDraft: currentDraft() })}
              >
                去添加标签
              </Button>
            </div>
          ) : null}

          {/* Payment Channel Selectors */}
          <div className={type === 'transfer' || type === 'repayment' ? 'grid grid-cols-2 gap-3' : 'flex flex-col gap-1'}>
            {type === 'transfer' || type === 'repayment' ? (
              <div className="flex flex-col gap-1">
                <span className="text-[12px] font-medium text-[var(--ui-text-muted)]">
                  {type === 'transfer' ? '转出账户' : '付款账户（可选）'}
                </span>
                <button
                  type="button"
                  aria-label={type === 'transfer' ? '转出账户' : '付款账户'}
                  onClick={() => openPickerSafe('source')}
                  className="flex h-9 items-center justify-between gap-2 rounded-[var(--ui-radius-ctrl)] border border-[var(--ui-border-default)] bg-[var(--ui-surface-elevated)] px-3 text-left text-[13.5px] text-[var(--ui-text-primary)] hover:border-[var(--ui-border-strong)] max-[599px]:h-11 cursor-pointer"
                >
                  <span className="truncate">
                    {selectedSource?.name ?? (type === 'repayment' ? '外部资金' : '选择账户')}
                  </span>
                  <ChevronDownIcon size={14} className="shrink-0 text-[var(--ui-text-muted)]" />
                </button>
                {errors.source ? (
                  <p className="text-[12px] text-[var(--ui-status-danger-fg)]">{errors.source}</p>
                ) : null}
              </div>
            ) : null}

            <div className="flex flex-col gap-1">
              <span className="text-[12px] font-medium text-[var(--ui-text-muted)]">
                {type === 'transfer'
                  ? '转入账户'
                  : type === 'repayment'
                    ? '目标负债账户'
                    : type === 'income'
                      ? '入账账户'
                      : '支付渠道'}
              </span>
              <button
                type="button"
                aria-label={
                  type === 'transfer'
                    ? '转入账户'
                    : type === 'repayment'
                      ? '目标负债账户'
                      : type === 'income'
                        ? '入账账户'
                        : '支付渠道'
                }
                onClick={() => openPickerSafe('target')}
                className="flex h-9 items-center justify-between gap-2 rounded-[var(--ui-radius-ctrl)] border border-[var(--ui-border-default)] bg-[var(--ui-surface-elevated)] px-3 text-left text-[13.5px] text-[var(--ui-text-primary)] hover:border-[var(--ui-border-strong)] max-[599px]:h-11 cursor-pointer"
              >
                <span className="truncate">{selectedTarget?.name ?? '选择渠道'}</span>
                <ChevronDownIcon size={14} className="shrink-0 text-[var(--ui-text-muted)]" />
              </button>
              {errors.target ? (
                <p className="text-[12px] text-[var(--ui-status-danger-fg)]">{errors.target}</p>
              ) : null}
            </div>
          </div>

          {/* Description & Time */}
          <div className="grid grid-cols-1 gap-3 min-[600px]:grid-cols-2">
            <div className="flex flex-col gap-1">
              <label htmlFor={descId} className="text-[12px] font-medium text-[var(--ui-text-muted)]">
                用途说明
              </label>
              <input
                id={descId}
                type="text"
                placeholder={selectedTag?.name || '选填'}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                className="mono-input"
              />
            </div>

            <div className="flex flex-col gap-1">
              <label htmlFor={timeId} className="text-[12px] font-medium text-[var(--ui-text-muted)]">
                时间
              </label>
              <input
                id={timeId}
                type="datetime-local"
                value={transactedAt}
                onChange={(e) => setTransactedAt(e.target.value)}
                className="mono-input num text-right min-[600px]:text-left"
              />
            </div>
          </div>
        </div>
      </SheetDialog>

      {/* Sub-pickers */}
      <PickerSheet
        open={picker === 'category'}
        onClose={() => setPicker(null)}
        title="选择分类"
        value={categoryId}
        options={availableCategories.map((c) => ({
          value: c.id,
          label: c.name,
          description: c.tags.map((t) => t.name).slice(0, 4).join(' · ') || '暂无标签',
        }))}
        onSelect={(id) => {
          setCategoryId(id);
          const cat = availableCategories.find((c) => c.id === id);
          setTagId(cat?.tags[0]?.id ?? null);
          setErrors((prev) => ({ ...prev, category: '', tag: '' }));
        }}
      />

      <PickerSheet
        open={picker === 'tag'}
        onClose={() => setPicker(null)}
        title="选择细分标签"
        value={tagId}
        options={(selectedCategory?.tags ?? []).map((t) => ({
          value: t.id,
          label: t.name,
        }))}
        onSelect={(id) => {
          setTagId(id);
          setErrors((prev) => ({ ...prev, tag: '' }));
        }}
      />

      <PickerSheet
        open={picker === 'target'}
        onClose={() => setPicker(null)}
        title={type === 'transfer' ? '选择转入账户' : type === 'repayment' ? '选择负债账户' : '选择支付渠道'}
        value={paymentMethodId}
        options={targets.map((pm) => ({
          value: pm.id,
          label: pm.name,
          badge: pm.type === 'liability' ? '负债' : undefined,
        }))}
        onSelect={(id) => {
          setPaymentMethodId(id);
          if (type === 'transfer' && sourcePaymentMethodId === id) {
            const alt = sourceChannels('transfer', paymentMethods, id);
            setSourcePaymentMethodId(alt[0]?.id ?? null);
          }
          setErrors((prev) => ({ ...prev, target: '' }));
        }}
      />

      <PickerSheet
        open={picker === 'source'}
        onClose={() => setPicker(null)}
        title={type === 'transfer' ? '选择转出账户' : '选择付款账户'}
        value={sourcePaymentMethodId ?? 0}
        options={[
          ...(type === 'repayment' ? [{ value: 0, label: '外部资金' }] : []),
          ...sources.map((pm) => ({
            value: pm.id,
            label: pm.name,
          })),
        ]}
        onSelect={(id) => {
          setSourcePaymentMethodId(id === 0 ? null : id);
          setErrors((prev) => ({ ...prev, source: '' }));
        }}
      />
    </>
  );
};
