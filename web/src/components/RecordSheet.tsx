import { useEffect, useMemo, useRef, useState } from 'react';
import type { FC, FormEvent } from 'react';
import { api } from '../lib/api';
import type { Category, PaymentMethod } from '../lib/api';
import { fromLocalInputValue, toLocalInputValue } from '../lib/format';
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
import { useAppShell } from './AppShell';
import type { RecordDraft } from './AppShell';
import {
  Button,
  PickerSheet,
  SegmentedControl,
  SheetDialog,
} from './primitives';
import type { PickerOption } from './primitives';
import {
  AlertTriangleIcon,
  CalendarIcon,
  ChevronRightIcon,
  CloseIcon,
  PlusIcon,
} from './Icons';

type PickerTarget = 'category' | 'tag' | 'targetChannel' | 'sourceChannel' | null;

const TYPE_ITEMS = [
  { key: 'expense' as const, label: '支出' },
  { key: 'income' as const, label: '收入' },
  { key: 'transfer' as const, label: '转账' },
  { key: 'repayment' as const, label: '还款' },
];

const EXTERNAL_SOURCE_VALUE = 0;

function filterCategoriesByType(type: RecordType, categories: Category[]): Category[] {
  if (type === 'income') {
    return categories.filter((c) => c.type === 'income');
  }
  if (type === 'expense') {
    return categories.filter((c) => c.type === 'expense');
  }
  return [];
}

function defaultCategoryFor(type: RecordType, categories: Category[]): Category | null {
  const pool = filterCategoriesByType(type, categories);
  return pool[0] ?? null;
}

function defaultChannelSelection(type: RecordType, channels: PaymentMethod[]): {
  targetId: number | null;
  sourceId: number | null;
} {
  const targets = targetChannels(type, channels);
  if (type === 'transfer') {
    const first = targets[0]?.id ?? null;
    const second = targets[1]?.id ?? null;
    return { sourceId: first, targetId: second };
  }
  if (type === 'repayment') {
    const liability = targets[0]?.id ?? null;
    const asset = sourceChannels('repayment', channels)[0]?.id ?? null;
    return { targetId: liability, sourceId: asset };
  }
  return { targetId: targets[0]?.id ?? null, sourceId: null };
}

function toneForRecordType(type: RecordType): string {
  switch (type) {
    case 'income':
      return 'var(--tone-income)';
    case 'transfer':
      return 'var(--tone-transfer)';
    case 'repayment':
      return 'var(--tone-repay)';
    default:
      return 'var(--tone-expense)';
  }
}

export const RecordSheet: FC = () => {
  const ledger = useLedger();
  const shell = useAppShell();
  const {
    recordSheetOpen: open,
    editingTransaction,
    recordDraft,
    closeRecordSheet,
    clearRecordDraft,
    navigateToSettings,
  } = shell;
  const { categories, paymentMethods } = ledger;

  const [recordType, setRecordType] = useState<RecordType>('expense');
  const [amountStr, setAmountStr] = useState('');
  const [feeStr, setFeeStr] = useState('');
  const [feeExpanded, setFeeExpanded] = useState(false);
  const [description, setDescription] = useState('');
  const [categoryId, setCategoryId] = useState<number | null>(null);
  const [tagId, setTagId] = useState<number | null>(null);
  const [paymentMethodId, setPaymentMethodId] = useState<number | null>(null);
  const [sourcePaymentMethodId, setSourcePaymentMethodId] = useState<number | null>(null);
  const [transactedAt, setTransactedAt] = useState('');
  const [activePicker, setActivePicker] = useState<PickerTarget>(null);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const submittingRef = useRef(false);
  const wasOpenRef = useRef(false);
  const amountInputRef = useRef<HTMLInputElement>(null);

  // Initialize form strictly on closed -> open transition to avoid clobbering IME input on background config refreshes.
  useEffect(() => {
    const justOpened = open && !wasOpenRef.current;
    wasOpenRef.current = open;
    if (!justOpened) return;

    setError(null);
    setActivePicker(null);
    submittingRef.current = false;
    setSubmitting(false);

    if (editingTransaction) {
      const txType = (editingTransaction.type || 'expense') as RecordType;
      setRecordType(txType);
      setAmountStr(String(Math.abs(editingTransaction.amount)));
      const feeVal = editingTransaction.fee ?? 0;
      setFeeStr(feeVal > 0 ? String(feeVal) : '');
      setFeeExpanded(txType === 'transfer' && feeVal > 0);
      setDescription(editingTransaction.description ?? '');
      setCategoryId(editingTransaction.category_id || null);
      setTagId(editingTransaction.tag_id || null);
      setPaymentMethodId(editingTransaction.payment_method_id || null);
      setSourcePaymentMethodId(editingTransaction.source_payment_method_id ?? null);
      setTransactedAt(
        editingTransaction.transacted_at
          ? toLocalInputValue(editingTransaction.transacted_at)
          : toLocalInputValue(new Date().toISOString())
      );
    } else if (recordDraft) {
      const draftType = recordDraft.type;
      setRecordType(draftType);
      setAmountStr(recordDraft.amount);
      setFeeStr(recordDraft.fee);
      setFeeExpanded(Boolean(recordDraft.feeExpanded || recordDraft.fee));
      setDescription(recordDraft.description);

      // Reconcile category & tag against latest config (user may have just created a tag in Settings)
      if (draftType === 'expense' || draftType === 'income') {
        const pool = filterCategoriesByType(draftType, categories);
        const matchedCat =
          pool.find((c) => c.id === recordDraft.categoryId) ?? pool[0] ?? null;
        setCategoryId(matchedCat?.id ?? null);
        const matchedTag =
          matchedCat?.tags.find((t) => t.id === recordDraft.tagId) ??
          matchedCat?.tags[0] ??
          null;
        setTagId(matchedTag?.id ?? null);
      } else {
        setCategoryId(null);
        setTagId(null);
      }

      // Reconcile channels against latest config (user may have just added a liability/asset channel)
      const targets = targetChannels(draftType, paymentMethods);
      const defaults = defaultChannelSelection(draftType, paymentMethods);
      const nextTarget =
        targets.find((c) => c.id === recordDraft.paymentMethodId)?.id ?? defaults.targetId;
      let nextSource: number | null = null;
      if (draftType === 'transfer') {
        const sources = sourceChannels('transfer', paymentMethods, nextTarget);
        nextSource =
          sources.find((c) => c.id === recordDraft.sourcePaymentMethodId)?.id ??
          sources[0]?.id ??
          null;
      } else if (draftType === 'repayment') {
        const assets = sourceChannels('repayment', paymentMethods);
        if (recordDraft.sourcePaymentMethodId === null) {
          nextSource = null;
        } else {
          nextSource =
            assets.find((c) => c.id === recordDraft.sourcePaymentMethodId)?.id ??
            assets[0]?.id ??
            null;
        }
      }
      setPaymentMethodId(nextTarget);
      setSourcePaymentMethodId(nextSource);
      setTransactedAt(recordDraft.transactedAt || toLocalInputValue(new Date().toISOString()));
    } else {
      const initialType: RecordType = 'expense';
      const defaultCat = defaultCategoryFor(initialType, categories);
      const defaults = defaultChannelSelection(initialType, paymentMethods);
      setRecordType(initialType);
      setAmountStr('');
      setFeeStr('');
      setFeeExpanded(false);
      setDescription('');
      setCategoryId(defaultCat?.id ?? null);
      setTagId(defaultCat?.tags[0]?.id ?? null);
      setPaymentMethodId(defaults.targetId);
      setSourcePaymentMethodId(defaults.sourceId);
      setTransactedAt(toLocalInputValue(new Date().toISOString()));
    }

    if (editingTransaction || window.matchMedia?.('(pointer: coarse)').matches) {
      return;
    }

    // Focus amount input after SheetDialog mounts on desktop create mode
    const raf = requestAnimationFrame(() => {
      amountInputRef.current?.focus();
    });
    return () => cancelAnimationFrame(raf);
  }, [open, editingTransaction, recordDraft, categories, paymentMethods]);

  const visibleCategories = useMemo(
    () => filterCategoriesByType(recordType, categories),
    [recordType, categories]
  );

  const selectedCategory = useMemo(
    () => visibleCategories.find((c) => c.id === categoryId) ?? null,
    [visibleCategories, categoryId]
  );

  const selectedTag = useMemo(
    () => selectedCategory?.tags.find((t) => t.id === tagId) ?? null,
    [selectedCategory, tagId]
  );

  const availableTargetChannels = useMemo(
    () => targetChannels(recordType, paymentMethods),
    [recordType, paymentMethods]
  );

  const availableSourceChannels = useMemo(
    () =>
      sourceChannels(
        recordType,
        paymentMethods,
        recordType === 'transfer' ? undefined : null
      ),
    [recordType, paymentMethods]
  );

  const selectedTargetChannel = useMemo(
    () => paymentMethods.find((c) => c.id === paymentMethodId) ?? null,
    [paymentMethods, paymentMethodId]
  );

  const selectedSourceChannel = useMemo(
    () => paymentMethods.find((c) => c.id === sourcePaymentMethodId) ?? null,
    [paymentMethods, sourcePaymentMethodId]
  );

  const isExpenseOrIncome = recordType === 'expense' || recordType === 'income';
  const missingCategory = isExpenseOrIncome && visibleCategories.length === 0;
  const missingTags =
    isExpenseOrIncome && Boolean(selectedCategory) && !categoryHasTags(selectedCategory);
  const missingTransferChannels =
    recordType === 'transfer' && !transferReady(paymentMethods);
  const missingLiabilityChannel =
    recordType === 'repayment' && !repaymentReady(paymentMethods);
  const missingBasicChannel =
    isExpenseOrIncome && availableTargetChannels.length === 0;

  const isBlocked =
    missingCategory ||
    missingTags ||
    missingTransferChannels ||
    missingLiabilityChannel ||
    missingBasicChannel;

  const buildCurrentDraft = (): RecordDraft => ({
    type: recordType,
    amount: amountStr,
    fee: feeStr,
    feeExpanded,
    description,
    categoryId,
    tagId,
    paymentMethodId,
    sourcePaymentMethodId,
    transactedAt,
  });

  const handleSwitchType = (nextType: RecordType) => {
    if (editingTransaction || nextType === recordType) return;
    setRecordType(nextType);
    setError(null);
    setActivePicker(null);

    if (nextType === 'expense' || nextType === 'income') {
      const nextCat = defaultCategoryFor(nextType, categories);
      setCategoryId(nextCat?.id ?? null);
      setTagId(nextCat?.tags[0]?.id ?? null);
    } else {
      setCategoryId(null);
      setTagId(null);
    }

    if (nextType !== 'transfer') {
      setFeeExpanded(false);
      setFeeStr('');
    }

    const defaults = defaultChannelSelection(nextType, paymentMethods);
    setPaymentMethodId(defaults.targetId);
    setSourcePaymentMethodId(defaults.sourceId);
  };

  const handleAmountChange = (val: string) => {
    setError(null);
    if (!editingTransaction) {
      if (val.startsWith('+')) {
        handleSwitchType('income');
        val = val.slice(1);
      } else if (val.startsWith('-')) {
        handleSwitchType('expense');
        val = val.slice(1);
      }
    }
    if (/^\d*\.?\d*$/.test(val)) {
      setAmountStr(val);
    }
  };

  const handleFeeChange = (val: string) => {
    setError(null);
    if (/^\d*\.?\d*$/.test(val)) {
      setFeeStr(val);
    }
  };

  const handleSelectCategory = (nextCatId: number) => {
    setCategoryId(nextCatId);
    const cat = visibleCategories.find((c) => c.id === nextCatId);
    setTagId(cat?.tags[0]?.id ?? null);
    setError(null);
  };

  const handleSelectSourceChannel = (nextId: number) => {
    setError(null);
    if (recordType === 'repayment' && nextId === EXTERNAL_SOURCE_VALUE) {
      setSourcePaymentMethodId(null);
      return;
    }
    setSourcePaymentMethodId(nextId);
    if (recordType === 'transfer' && nextId === paymentMethodId) {
      const alt = availableTargetChannels.find((c) => c.id !== nextId);
      setPaymentMethodId(alt?.id ?? null);
    }
  };

  const handleSelectTargetChannel = (nextId: number) => {
    setError(null);
    setPaymentMethodId(nextId);
    if (recordType === 'transfer' && nextId === sourcePaymentMethodId) {
      const alt = availableSourceChannels.find((c) => c.id !== nextId);
      setSourcePaymentMethodId(alt?.id ?? null);
    }
  };

  const handleJumpToSettings = (section: 'categories' | 'channels') => {
    navigateToSettings(section, { preserveDraft: buildCurrentDraft() });
  };

  const handleSubmit = async (e?: FormEvent) => {
    e?.preventDefault();
    if (submittingRef.current || isBlocked) return;

    const parsedAmount = parsePositiveAmount(amountStr);
    if (parsedAmount === null) {
      setError('请输入大于 0 的有效金额');
      amountInputRef.current?.focus();
      return;
    }

    let finalFee: number | undefined = undefined;
    if (recordType === 'transfer') {
      if (feeExpanded && feeStr.trim()) {
        const parsedFee = parseFee(feeStr);
        if (parsedFee === null) {
          setError('请输入非负的有效手续费');
          return;
        }
        finalFee = parsedFee;
      } else {
        finalFee = 0;
      }

      if (!sourcePaymentMethodId || !paymentMethodId) {
        setError('请选择转出与转入资产账户');
        return;
      }
      if (sourcePaymentMethodId === paymentMethodId) {
        setError('转出账户与转入账户不能相同');
        return;
      }
    } else if (recordType === 'repayment') {
      if (!paymentMethodId) {
        setError('请选择还入负债账户');
        return;
      }
    } else {
      if (!selectedCategory) {
        setError('请选择分类');
        return;
      }
      if (!categoryHasTags(selectedCategory) || !selectedTag) {
        setError('当前分类暂无标签，请先前往设置添加标签');
        return;
      }
      if (!paymentMethodId) {
        setError(recordType === 'income' ? '请选择存入账户' : '请选择支付账户');
        return;
      }
    }

    let finalCategoryId = categoryId ?? 0;
    let finalTagId = tagId ?? 0;
    if (recordType === 'transfer') {
      const sysCat = categories.find((c) => c.name === '账户转账');
      finalCategoryId = sysCat?.id ?? 0;
      finalTagId = sysCat?.tags[0]?.id ?? 0;
    } else if (recordType === 'repayment') {
      const sysCat = categories.find((c) => c.name === '债务偿还');
      finalCategoryId = sysCat?.id ?? 0;
      finalTagId = sysCat?.tags[0]?.id ?? 0;
    }

    const finalTransactedAt = transactedAt ? fromLocalInputValue(transactedAt) : '';
    if (transactedAt && !finalTransactedAt) {
      setError('请输入有效的记账时间');
      return;
    }

    const finalDescription = resolveRecordDescription({
      type: recordType,
      rawDescription: description,
      categoryName: selectedCategory?.name,
      tagName: selectedTag?.name,
    });

    const payload = {
      type: recordType,
      amount: recordType === 'expense' ? -parsedAmount : parsedAmount,
      fee: finalFee,
      description: finalDescription,
      payment_method_id: paymentMethodId!,
      source_payment_method_id:
        recordType === 'transfer'
          ? sourcePaymentMethodId!
          : recordType === 'repayment' && sourcePaymentMethodId
            ? sourcePaymentMethodId
            : undefined,
      category_id: finalCategoryId,
      tag_id: finalTagId,
      transacted_at: finalTransactedAt || new Date().toISOString(),
    };

    submittingRef.current = true;
    setSubmitting(true);
    setError(null);

    try {
      if (editingTransaction) {
        await api.updateTransaction(editingTransaction.id, payload);
        ledger.showToast('success', '账单已更新');
      } else {
        await api.createTransaction(payload);
        ledger.showToast('success', '已记录');
      }
      clearRecordDraft();
      closeRecordSheet();
      void ledger.onTransactionMutated();
    } catch (err) {
      setError(err instanceof Error ? err.message : '保存失败，请检查网络后重试');
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  };

  const categoryOptions: PickerOption<number>[] = useMemo(
    () =>
      visibleCategories.map((cat) => ({
        value: cat.id,
        label: cat.name,
        subtitle:
          cat.tags.length > 0
            ? cat.tags
                .slice(0, 4)
                .map((t) => t.name)
                .join(' · ') + (cat.tags.length > 4 ? ` 等 ${cat.tags.length} 项` : '')
            : '暂无标签',
      })),
    [visibleCategories]
  );

  const tagOptions: PickerOption<number>[] = useMemo(
    () =>
      (selectedCategory?.tags ?? []).map((t) => ({
        value: t.id,
        label: t.name,
      })),
    [selectedCategory]
  );

  const targetChannelOptions: PickerOption<number>[] = useMemo(
    () =>
      availableTargetChannels.map((ch) => ({
        value: ch.id,
        label: ch.name,
        subtitle: ch.type === 'liability' ? '负债账户' : '资产账户',
        disabled: recordType === 'transfer' && ch.id === sourcePaymentMethodId,
      })),
    [availableTargetChannels, recordType, sourcePaymentMethodId]
  );

  const sourceChannelOptions: PickerOption<number>[] = useMemo(() => {
    const base: PickerOption<number>[] = availableSourceChannels.map((ch) => ({
      value: ch.id,
      label: ch.name,
      subtitle: '资产账户',
      disabled: recordType === 'transfer' && ch.id === paymentMethodId,
    }));
    if (recordType === 'repayment') {
      return [
        {
          value: EXTERNAL_SOURCE_VALUE,
          label: '外部 / 未记录资金',
          subtitle: '不扣减资产渠道余额',
        },
        ...base,
      ];
    }
    return base;
  }, [availableSourceChannels, recordType, paymentMethodId]);

  const descriptionPlaceholder = useMemo(() => {
    if (recordType === 'transfer') return '留空自动填写「账户转账」';
    if (recordType === 'repayment') return '留空自动填写「债务偿还」';
    const fallback = selectedTag?.name || selectedCategory?.name;
    return fallback ? `留空自动填写「${fallback}」` : '用途说明（可选）';
  }, [recordType, selectedCategory, selectedTag]);

  const accentColor = toneForRecordType(recordType);

  return (
    <>
      <SheetDialog
        open={open}
        onClose={closeRecordSheet}
        title={editingTransaction ? '编辑账单' : '记一笔'}
        locked={submitting}
        footer={
          <div className="flex items-center gap-3">
            <Button
              type="button"
              variant="secondary"
              size="lg"
              disabled={submitting}
              onClick={closeRecordSheet}
              className="min-w-[100px]"
            >
              取消
            </Button>
            <Button
              type="submit"
              form="record-sheet-form"
              variant="primary"
              size="lg"
              loading={submitting}
              disabled={isBlocked || submitting}
              className="flex-1 min-w-0"
            >
              {editingTransaction ? '保存修改' : '保存'}
            </Button>
          </div>
        }
      >
        <form
          id="record-sheet-form"
          onSubmit={(e) => void handleSubmit(e)}
          className="px-5 py-4 space-y-4"
          noValidate
        >
          {/* Type segmented switcher */}
          <SegmentedControl
            items={TYPE_ITEMS}
            value={recordType}
            onChange={(key) => handleSwitchType(key as RecordType)}
            disabled={Boolean(editingTransaction) || submitting}
            className="w-full"
            ariaLabel="交易类型"
          />

          {/* Primary amount block */}
          <div className="rounded-2xl bg-[var(--bg-grouped)] border border-[var(--separator)] px-4 py-3.5 transition-shadow focus-within:border-[var(--accent)] focus-within:ring-2 focus-within:ring-[var(--accent-soft)]">
            <div className="flex items-center justify-between gap-2 mb-1">
              <label
                htmlFor="record-amount-input"
                className="text-[12.5px] font-medium text-[var(--label-secondary)]"
              >
                金额
              </label>
              {recordType === 'transfer' && !feeExpanded && (
                <button
                  type="button"
                  onClick={() => setFeeExpanded(true)}
                  disabled={submitting}
                  className="inline-flex items-center gap-1 text-[12.5px] font-medium text-[var(--accent)] hover:opacity-80 transition-opacity cursor-pointer"
                >
                  <PlusIcon size={13} />
                  <span>手续费</span>
                </button>
              )}
            </div>
            <div className="flex items-baseline gap-1.5">
              <span
                aria-hidden="true"
                style={{ color: accentColor }}
                className="text-[24px] font-semibold select-none"
              >
                ¥
              </span>
              <input
                ref={amountInputRef}
                id="record-amount-input"
                type="text"
                inputMode="decimal"
                autoComplete="off"
                placeholder="0.00"
                value={amountStr}
                disabled={submitting}
                onChange={(e) => handleAmountChange(e.target.value)}
                style={{ color: accentColor }}
                className="w-full bg-transparent border-0 outline-none focus-visible:outline-none text-[32px] leading-[1.15] font-semibold tracking-[-0.02em] tabular-nums placeholder:text-[var(--label-tertiary)]"
              />
            </div>

            {recordType === 'transfer' && feeExpanded && (
              <div className="mt-3 pt-3 border-t border-[var(--separator)] flex items-center gap-2">
                <label
                  htmlFor="record-fee-input"
                  className="text-[13px] font-medium text-[var(--label-secondary)] flex-shrink-0"
                >
                  手续费
                </label>
                <div className="flex-1 flex items-baseline gap-1 bg-[var(--bg-surface)] rounded-xl px-3 py-1.5 border border-[var(--separator)]">
                  <span className="text-[13px] text-[var(--label-secondary)]">¥</span>
                  <input
                    id="record-fee-input"
                    type="text"
                    inputMode="decimal"
                    autoComplete="off"
                    placeholder="0.00"
                    value={feeStr}
                    disabled={submitting}
                    onChange={(e) => handleFeeChange(e.target.value)}
                    className="w-full bg-transparent border-0 outline-none text-[16px] lg:text-[15px] font-medium text-[var(--label-primary)] tabular-nums placeholder:text-[var(--label-tertiary)]"
                  />
                </div>
                <button
                  type="button"
                  aria-label="收起手续费"
                  disabled={submitting}
                  onClick={() => {
                    setFeeStr('');
                    setFeeExpanded(false);
                  }}
                  className="w-8 h-8 rounded-full flex items-center justify-center text-[var(--label-secondary)] hover:bg-[var(--bg-fill)] transition-colors cursor-pointer"
                >
                  <CloseIcon size={15} />
                </button>
              </div>
            )}
          </div>

          {/* Prerequisite blockers with direct Settings jump preserving draft */}
          {missingCategory && (
            <GuardBanner
              message={`暂无${recordType === 'income' ? '收入' : '支出'}分类`}
              actionLabel="前往分类设置"
              onAction={() => handleJumpToSettings('categories')}
            />
          )}

          {missingTags && selectedCategory && (
            <GuardBanner
              message={`「${selectedCategory.name}」下暂无细分标签，无法提交`}
              actionLabel="前往添加标签"
              onAction={() => handleJumpToSettings('categories')}
            />
          )}

          {missingTransferChannels && (
            <GuardBanner
              message="转账需要至少 2 个资产账户"
              actionLabel="前往账户设置"
              onAction={() => handleJumpToSettings('channels')}
            />
          )}

          {missingLiabilityChannel && (
            <GuardBanner
              message="暂无负债账户，无法记录还款"
              actionLabel="去添加负债账户"
              onAction={() => handleJumpToSettings('channels')}
            />
          )}

          {missingBasicChannel && (
            <GuardBanner
              message={recordType === 'income' ? '暂无资产账户' : '暂无可用支付账户'}
              actionLabel="前往账户设置"
              onAction={() => handleJumpToSettings('channels')}
            />
          )}

          {/* Grouped form fields */}
          <div className="rounded-2xl bg-[var(--bg-surface)] border border-[var(--separator)] divide-y divide-[var(--separator)] overflow-hidden">
            {isExpenseOrIncome && (
              <>
                <PickerRow
                  label="分类"
                  value={selectedCategory?.name ?? '请选择分类'}
                  placeholder={!selectedCategory}
                  disabled={submitting || visibleCategories.length === 0}
                  onClick={() => setActivePicker('category')}
                />
                <PickerRow
                  label="细分标签"
                  value={
                    selectedTag?.name ??
                    (missingTags ? '暂无标签' : '请选择标签')
                  }
                  placeholder={!selectedTag}
                  disabled={submitting || !selectedCategory || missingTags}
                  onClick={() => setActivePicker('tag')}
                />
                <PickerRow
                  label={recordType === 'income' ? '存入账户' : '支付账户'}
                  value={selectedTargetChannel?.name ?? '请选择账户'}
                  placeholder={!selectedTargetChannel}
                  disabled={submitting || availableTargetChannels.length === 0}
                  onClick={() => setActivePicker('targetChannel')}
                />
              </>
            )}

            {recordType === 'transfer' && (
              <>
                <PickerRow
                  label="转出账户"
                  value={selectedSourceChannel?.name ?? '请选择转出账户'}
                  placeholder={!selectedSourceChannel}
                  disabled={submitting || missingTransferChannels}
                  onClick={() => setActivePicker('sourceChannel')}
                />
                <PickerRow
                  label="转入账户"
                  value={selectedTargetChannel?.name ?? '请选择转入账户'}
                  placeholder={!selectedTargetChannel}
                  disabled={submitting || missingTransferChannels}
                  onClick={() => setActivePicker('targetChannel')}
                />
              </>
            )}

            {recordType === 'repayment' && (
              <>
                <PickerRow
                  label="还入负债"
                  value={selectedTargetChannel?.name ?? '请选择负债账户'}
                  placeholder={!selectedTargetChannel}
                  disabled={submitting || missingLiabilityChannel}
                  onClick={() => setActivePicker('targetChannel')}
                />
                <PickerRow
                  label="转出资金"
                  value={selectedSourceChannel?.name ?? '外部 / 未记录资金'}
                  placeholder={false}
                  disabled={submitting || missingLiabilityChannel}
                  onClick={() => setActivePicker('sourceChannel')}
                />
              </>
            )}

            {/* Description */}
            <div className="flex items-center gap-3 px-4 min-h-[48px]">
              <label
                htmlFor="record-description-input"
                className="w-[74px] flex-shrink-0 text-[14px] font-medium text-[var(--label-secondary)]"
              >
                用途说明
              </label>
              <input
                id="record-description-input"
                type="text"
                value={description}
                disabled={submitting}
                placeholder={descriptionPlaceholder}
                onChange={(e) => {
                  setDescription(e.target.value);
                  setError(null);
                }}
                className="flex-1 min-w-0 bg-transparent border-0 outline-none text-[16px] lg:text-[15px] text-[var(--label-primary)] placeholder:text-[var(--label-tertiary)] py-2.5 text-right"
              />
            </div>

            {/* Transacted at */}
            <div className="flex items-center gap-3 px-4 min-h-[48px]">
              <label
                htmlFor="record-time-input"
                className="w-[74px] flex-shrink-0 text-[14px] font-medium text-[var(--label-secondary)] inline-flex items-center gap-1"
              >
                <CalendarIcon size={14} />
                <span>时间</span>
              </label>
              <div className="flex-1 min-w-0 flex justify-end">
                <input
                  id="record-time-input"
                  type="datetime-local"
                  value={transactedAt}
                  disabled={submitting}
                  onChange={(e) => {
                    setTransactedAt(e.target.value);
                    setError(null);
                  }}
                  className="w-auto max-w-full bg-transparent border-0 outline-none text-[16px] lg:text-[15px] text-[var(--label-primary)] tabular-nums py-2.5 text-right"
                />
              </div>
            </div>
          </div>

          {error && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-xl px-3.5 py-2.5 bg-[var(--tone-expense-soft)] text-[var(--tone-expense)] text-[13px] font-medium"
            >
              <AlertTriangleIcon size={16} className="flex-shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}
        </form>
      </SheetDialog>

      {/* Sub-pickers registered on top of RecordSheet in OverlayStack */}
      <PickerSheet<number>
        open={activePicker === 'category'}
        onClose={() => setActivePicker(null)}
        title="选择分类"
        options={categoryOptions}
        value={categoryId}
        onSelect={handleSelectCategory}
        emptyLabel="暂无可用分类"
      />

      <PickerSheet<number>
        open={activePicker === 'tag'}
        onClose={() => setActivePicker(null)}
        title={selectedCategory ? `选择「${selectedCategory.name}」标签` : '选择标签'}
        options={tagOptions}
        value={tagId}
        onSelect={(id) => {
          setTagId(id);
          setError(null);
        }}
        emptyLabel="该分类暂无标签"
      />

      <PickerSheet<number>
        open={activePicker === 'targetChannel'}
        onClose={() => setActivePicker(null)}
        title={
          recordType === 'transfer'
            ? '选择转入账户'
            : recordType === 'repayment'
              ? '选择还入负债账户'
              : recordType === 'income'
                ? '选择存入账户'
                : '选择支付账户'
        }
        options={targetChannelOptions}
        value={paymentMethodId}
        onSelect={handleSelectTargetChannel}
        emptyLabel="暂无可选账户"
      />

      <PickerSheet<number>
        open={activePicker === 'sourceChannel'}
        onClose={() => setActivePicker(null)}
        title={recordType === 'repayment' ? '选择转出资金' : '选择转出账户'}
        options={sourceChannelOptions}
        value={
          recordType === 'repayment' && sourcePaymentMethodId === null
            ? EXTERNAL_SOURCE_VALUE
            : sourcePaymentMethodId
        }
        onSelect={handleSelectSourceChannel}
        emptyLabel="暂无可选资产账户"
      />
    </>
  );
};

interface PickerRowProps {
  label: string;
  value: string;
  placeholder?: boolean;
  disabled?: boolean;
  onClick: () => void;
}

const PickerRow: FC<PickerRowProps> = ({
  label,
  value,
  placeholder = false,
  disabled = false,
  onClick,
}) => (
  <button
    type="button"
    disabled={disabled}
    onClick={onClick}
    aria-label={label}
    className="w-full min-h-[48px] px-4 py-2.5 flex items-center justify-between gap-3 text-left transition-colors hover:bg-[var(--bg-fill)] active:bg-[var(--bg-fill-hover)] cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
  >
    <span className="text-[14px] font-medium text-[var(--label-secondary)] flex-shrink-0">
      {label}
    </span>
    <span className="min-w-0 flex items-center gap-1">
      <span
        className={`text-[15px] truncate ${
          placeholder
            ? 'text-[var(--label-tertiary)]'
            : 'font-medium text-[var(--label-primary)]'
        }`}
      >
        {value}
      </span>
      <ChevronRightIcon size={16} className="text-[var(--label-tertiary)] flex-shrink-0" />
    </span>
  </button>
);

interface GuardBannerProps {
  message: string;
  actionLabel: string;
  onAction: () => void;
}

const GuardBanner: FC<GuardBannerProps> = ({ message, actionLabel, onAction }) => (
  <div
    role="status"
    className="flex items-center justify-between gap-3 rounded-2xl px-3.5 py-3 bg-[var(--tone-warning-soft)] border border-[var(--separator)]"
  >
    <div className="flex items-center gap-2 min-w-0 text-[13px] font-medium text-[var(--label-primary)]">
      <AlertTriangleIcon size={16} className="text-[var(--tone-warning)] flex-shrink-0" />
      <span className="leading-snug">{message}</span>
    </div>
    <Button type="button" variant="secondary" size="sm" onClick={onAction} className="flex-shrink-0">
      {actionLabel}
    </Button>
  </div>
);
