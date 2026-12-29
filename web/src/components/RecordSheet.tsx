import { useEffect, useId, useMemo, useRef, useState } from 'react';
import type { FC, FormEvent } from 'react';
import { BookmarkPlus, Calendar, Check, ChevronDown } from 'lucide-react';
import { Button, SegmentedControl } from '../ui';
import type { SegmentedOption } from '../ui';
import { api } from '../lib/api';
import type { TransactionTemplate } from '../lib/api';
import { fromLocalInputValue, toLocalInputValue } from '../lib/format';
import { lifecycle } from '../native/lifecycle';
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
import { FittedSheet } from './primitives';

const TYPE_OPTIONS: readonly SegmentedOption<RecordType>[] = [
  { id: 'expense', label: '支出' },
  { id: 'income', label: '收入' },
  { id: 'transfer', label: '转账' },
  { id: 'repayment', label: '还款' },
];

export const RecordSheet: FC = () => {
  const { recordSheetOpen, recordIntent, closeRecordSheet } = useAppShell();
  const {
    categories,
    paymentMethods,
    templates,
    showToast,
    onTransactionMutated,
    onTemplatesMutated,
  } = useLedger();
  const mobileClient = useMobileClient();

  const amountId = useId();
  const descId = useId();
  const feeId = useId();
  const dateId = useId();
  const tplNameId = useId();
  const amountRef = useRef<HTMLInputElement>(null);

  const [type, setType] = useState<RecordType>('expense');
  const [amountStr, setAmountStr] = useState('');
  const [feeStr, setFeeStr] = useState('');
  const [description, setDescription] = useState('');
  const [categoryId, setCategoryId] = useState<number>(0);
  const [tagId, setTagId] = useState<number>(0);
  const [paymentMethodId, setPaymentMethodId] = useState<number>(0);
  const [sourcePaymentMethodId, setSourcePaymentMethodId] = useState<number>(0);
  const [transactedAt, setTransactedAt] = useState<string>('');
  const [showTimeInput, setShowTimeInput] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  // Inline save-as-template toggle
  const [showTemplatePrompt, setShowTemplatePrompt] = useState(false);
  const [templateName, setTemplateName] = useState('');
  const [savingTemplate, setSavingTemplate] = useState(false);

  const isEdit = recordIntent?.mode === 'edit';

  const filteredCategories = useMemo(() => {
    if (type === 'expense') return categories.filter((c) => c.type === 'expense');
    if (type === 'income') return categories.filter((c) => c.type === 'income');
    return [];
  }, [categories, type]);

  const systemCategory = useMemo(
    () => categories.find((c) => c.type === 'system') ?? categories[0] ?? null,
    [categories]
  );

  const selectedCategory = useMemo(
    () => filteredCategories.find((c) => c.id === categoryId) ?? null,
    [filteredCategories, categoryId]
  );

  const targets = useMemo(() => targetChannels(type, paymentMethods), [type, paymentMethods]);
  const sources = useMemo(
    () => sourceChannels(type, paymentMethods, paymentMethodId),
    [type, paymentMethods, paymentMethodId]
  );

  const canTransfer = useMemo(() => transferReady(paymentMethods), [paymentMethods]);
  const canRepay = useMemo(() => repaymentReady(paymentMethods), [paymentMethods]);

  // Initialize form whenever sheet opens
  useEffect(() => {
    if (!recordSheetOpen || !recordIntent) return;
    setFieldErrors({});
    setShowTemplatePrompt(false);
    setTemplateName('');

    if (recordIntent.mode === 'edit' || recordIntent.mode === 'duplicate') {
      const tx = recordIntent.transaction;
      setType(tx.type);
      setAmountStr(Math.abs(tx.amount).toFixed(2));
      setFeeStr(tx.fee && tx.fee > 0 ? tx.fee.toFixed(2) : '');
      setDescription(tx.description ?? '');
      setCategoryId(tx.category_id);
      setTagId(tx.tag_id);
      setPaymentMethodId(tx.payment_method_id);
      setSourcePaymentMethodId(tx.source_payment_method_id ?? 0);
      if (recordIntent.mode === 'edit') {
        setTransactedAt(toLocalInputValue(tx.transacted_at));
        setShowTimeInput(true);
      } else {
        setTransactedAt('');
        setShowTimeInput(false);
      }
      return;
    }

    // Create mode
    const defaultType: RecordType =
      recordIntent.presetType ??
      (mobileClient.enabled ? mobileClient.settings.default_entry_type : 'expense');
    const resolvedType: RecordType =
      defaultType === 'transfer' && !canTransfer
        ? 'expense'
        : defaultType === 'repayment' && !canRepay
          ? 'expense'
          : defaultType;

    setType(resolvedType);
    setAmountStr('');
    setFeeStr('');
    setDescription('');
    setTransactedAt('');
    setShowTimeInput(false);

    const matchingCats = categories.filter(
      (c) => c.type === (resolvedType === 'income' ? 'income' : 'expense')
    );
    const firstCat = matchingCats[0];
    setCategoryId(firstCat?.id ?? 0);
    setTagId(firstCat?.tags?.[0]?.id ?? 0);

    const tgt = targetChannels(resolvedType, paymentMethods);
    const preferredPmId =
      recordIntent.presetPaymentMethodId ||
      (mobileClient.enabled ? mobileClient.settings.default_payment_method_id : 0);
    const initialTarget =
      tgt.find((p) => p.id === preferredPmId)?.id ?? tgt[0]?.id ?? 0;
    setPaymentMethodId(initialTarget);

    const src = sourceChannels(resolvedType, paymentMethods, initialTarget);
    const initialSource =
      src.find((p) => p.id === recordIntent.presetSourcePaymentMethodId)?.id ?? src[0]?.id ?? 0;
    setSourcePaymentMethodId(initialSource);
  }, [
    recordSheetOpen,
    recordIntent,
    categories,
    paymentMethods,
    canTransfer,
    canRepay,
    mobileClient.enabled,
    mobileClient.settings.default_entry_type,
    mobileClient.settings.default_payment_method_id,
  ]);

  // Keep category / tag / channel selections valid when switching type
  const handleTypeChange = (nextType: RecordType) => {
    lifecycle.impactLight();
    setType(nextType);
    setFieldErrors({});

    if (nextType === 'expense' || nextType === 'income') {
      const cats = categories.filter((c) => c.type === nextType);
      const nextCat = cats.find((c) => c.id === categoryId) ?? cats[0];
      setCategoryId(nextCat?.id ?? 0);
      setTagId(
        nextCat?.tags.find((t) => t.id === tagId)?.id ?? nextCat?.tags?.[0]?.id ?? 0
      );
    }

    const nextTargets = targetChannels(nextType, paymentMethods);
    const nextTargetId =
      nextTargets.find((p) => p.id === paymentMethodId)?.id ?? nextTargets[0]?.id ?? 0;
    setPaymentMethodId(nextTargetId);

    const nextSources = sourceChannels(nextType, paymentMethods, nextTargetId);
    const nextSourceId =
      nextSources.find((p) => p.id === sourcePaymentMethodId)?.id ?? nextSources[0]?.id ?? 0;
    setSourcePaymentMethodId(nextSourceId);
  };

  const applyTemplate = (tpl: TransactionTemplate) => {
    lifecycle.impactLight();
    setType(tpl.type);
    setAmountStr(tpl.amount > 0 ? Math.abs(tpl.amount).toFixed(2) : '');
    setFeeStr(tpl.fee && tpl.fee > 0 ? tpl.fee.toFixed(2) : '');
    setDescription(tpl.description || tpl.name);
    if (tpl.category_id) setCategoryId(tpl.category_id);
    if (tpl.tag_id) setTagId(tpl.tag_id);
    if (tpl.payment_method_id) setPaymentMethodId(tpl.payment_method_id);
    if (tpl.source_payment_method_id) setSourcePaymentMethodId(tpl.source_payment_method_id);
    setFieldErrors({});
  };

  const validateAndBuildPayload = () => {
    const errors: Record<string, string> = {};
    const parsedAmount = parsePositiveAmount(amountStr);
    if (parsedAmount === null) {
      errors.amount = '请输入大于 0 的金额';
    }

    const parsedFee = type === 'transfer' ? parseFee(feeStr) : 0;
    if (parsedFee === null) {
      errors.fee = '手续费不能为负数';
    }

    if (type === 'transfer' && !canTransfer) {
      errors.channel = '至少需要两个资产账户才能转账';
    } else if (type === 'repayment' && !canRepay) {
      errors.channel = '请先在设置中添加负债账户';
    }

    let resolvedCategoryId = categoryId;
    let resolvedTagId = tagId;

    if (type === 'expense' || type === 'income') {
      const cat = filteredCategories.find((c) => c.id === categoryId);
      if (!cat) {
        errors.category = '请选择分类';
      } else if (!categoryHasTags(cat)) {
        errors.tag = '该分类暂无标签，请先在设置中添加';
      } else if (!cat.tags.some((t) => t.id === tagId)) {
        errors.tag = '请选择标签';
      }
    } else {
      const sys = systemCategory;
      resolvedCategoryId = sys?.id ?? 0;
      resolvedTagId = sys?.tags?.[0]?.id ?? 0;
      if (!resolvedCategoryId || !resolvedTagId) {
        errors.category = '缺少系统分类配置';
      }
    }

    if (!paymentMethodId) {
      errors.channel = type === 'repayment' ? '请选择还款账户' : '请选择账户';
    }
    if ((type === 'transfer' || type === 'repayment') && !sourcePaymentMethodId) {
      errors.source = '请选择转出账户';
    }
    if (type === 'transfer' && sourcePaymentMethodId === paymentMethodId) {
      errors.source = '转出与转入账户不能相同';
    }

    setFieldErrors(errors);
    if (Object.keys(errors).length > 0) {
      if (errors.amount) amountRef.current?.focus();
      return null;
    }

    const cat = filteredCategories.find((c) => c.id === resolvedCategoryId);
    const tag = cat?.tags.find((t) => t.id === resolvedTagId);
    const finalDesc = resolveRecordDescription({
      type,
      rawDescription: description,
      categoryName: cat?.name,
      tagName: tag?.name,
    });

    const isoTime = transactedAt ? fromLocalInputValue(transactedAt) : undefined;
    return {
      type,
      amount: parsedAmount!,
      fee: type === 'transfer' ? (parsedFee ?? 0) : undefined,
      description: finalDesc,
      payment_method_id: paymentMethodId,
      source_payment_method_id:
        type === 'transfer' || type === 'repayment' ? sourcePaymentMethodId : undefined,
      category_id: resolvedCategoryId,
      tag_id: resolvedTagId,
      transacted_at: isoTime || undefined,
    };
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    const payload = validateAndBuildPayload();
    if (!payload) return;

    setSubmitting(true);
    try {
      if (recordIntent?.mode === 'edit') {
        await api.updateTransaction(recordIntent.transaction.id, payload);
        showToast('success', '账单已更新');
      } else {
        await api.createTransaction(payload);
        showToast('success', '已入账');
      }
      lifecycle.impactSuccess();
      await onTransactionMutated();
      closeRecordSheet();
    } catch (err) {
      lifecycle.impactError();
      showToast('error', err instanceof Error ? err.message : '保存失败，请重试');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSaveTemplate = async () => {
    if (savingTemplate) return;
    const parsedAmount = parsePositiveAmount(amountStr) ?? 0;
    const cat = filteredCategories.find((c) => c.id === categoryId);
    const tag = cat?.tags.find((t) => t.id === tagId);
    const name = (templateName.trim() || description.trim() || tag?.name || cat?.name || '').trim();
    if (!name) {
      showToast('error', '请填写模板名称或用途说明');
      return;
    }

    setSavingTemplate(true);
    try {
      await api.createTemplate({
        name,
        type,
        amount: parsedAmount,
        fee: type === 'transfer' ? (parseFee(feeStr) ?? 0) : 0,
        description: description.trim() || name,
        payment_method_id: paymentMethodId || null,
        source_payment_method_id:
          type === 'transfer' || type === 'repayment' ? sourcePaymentMethodId || null : null,
        category_id: type === 'expense' || type === 'income' ? categoryId || null : null,
        tag_id: type === 'expense' || type === 'income' ? tagId || null : null,
        sort_order: templates.length + 1,
      });
      await onTemplatesMutated();
      setShowTemplatePrompt(false);
      setTemplateName('');
      showToast('success', `模板「${name}」已保存`);
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : '保存模板失败');
    } finally {
      setSavingTemplate(false);
    }
  };

  const title =
    recordIntent?.mode === 'edit'
      ? '编辑账单'
      : recordIntent?.mode === 'duplicate'
        ? '再记一笔'
        : '记一笔';

  return (
    <FittedSheet
      open={recordSheetOpen}
      onClose={closeRecordSheet}
      title={title}
      locked={submitting}
      testId="record-sheet"
    >
      <form
        onSubmit={(e) => void handleSubmit(e)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && e.nativeEvent.isComposing) {
            e.preventDefault();
          }
        }}
        className="flex flex-col gap-4 pb-2"
        noValidate
      >
        {/* Type segmented control */}
        <SegmentedControl
          ariaLabel="记账类型"
          options={TYPE_OPTIONS}
          value={type}
          onValueChange={handleTypeChange}
          pageLevel
          size="sm"
        />

        {/* Quick template strip in create mode */}
        {!isEdit && templates.length > 0 && (
          <div className="-mx-1 flex items-center gap-1.5 overflow-x-auto px-1 pb-0.5 no-scrollbar">
            {templates.map((tpl) => (
              <button
                key={tpl.id}
                type="button"
                onClick={() => applyTemplate(tpl)}
                className="chip-pill shrink-0 !min-h-[28px] !px-2.5 !text-[12px]"
              >
                <span>{tpl.name}</span>
                {tpl.amount > 0 && (
                  <span className="tabular-nums text-[var(--ui-text-muted)]">
                    ¥{Math.abs(tpl.amount).toFixed(0)}
                  </span>
                )}
              </button>
            ))}
          </div>
        )}

        {/* Prominent amount input */}
        <div className="flex flex-col gap-1">
          <label htmlFor={amountId} className="sr-only">
            金额
          </label>
          <div
            className="flex items-baseline gap-2 rounded-[14px] bg-[var(--ui-surface-subtle)] px-3.5 py-2.5"
            style={{
              boxShadow: fieldErrors.amount
                ? '0 0 0 1px var(--ui-status-danger-fg)'
                : '0 0 0 0.5px var(--ui-border-hairline)',
            }}
          >
            <span className="text-[20px] font-medium text-[var(--ui-text-muted)]">¥</span>
            <input
              ref={amountRef}
              id={amountId}
              aria-label="金额"
              type="text"
              inputMode="decimal"
              autoFocus={!isEdit}
              placeholder="0.00"
              value={amountStr}
              aria-invalid={Boolean(fieldErrors.amount)}
              onChange={(e) => {
                const v = e.target.value.replace(/[^\d.]/g, '');
                setAmountStr(v);
                if (fieldErrors.amount) {
                  setFieldErrors((prev) => ({ ...prev, amount: '' }));
                }
              }}
              className="w-full min-w-0 border-0 bg-transparent p-0 font-[var(--ui-font-display)] text-[28px] font-medium leading-9 text-[var(--ui-text-primary)] tabular-nums outline-none placeholder:text-[var(--ui-text-quaternary)]"
            />
          </div>
          {fieldErrors.amount && (
            <p role="alert" className="m-0 text-[12px] text-[var(--ui-status-danger-fg)]">
              {fieldErrors.amount}
            </p>
          )}
        </div>

        {/* Category & Tag two-tap pills for expense / income */}
        {(type === 'expense' || type === 'income') && (
          <div className="flex flex-col gap-3">
            <div className="flex flex-col gap-1.5">
              <span className="text-[12px] font-medium text-[var(--ui-text-muted)]">分类</span>
              <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="分类">
                {filteredCategories.map((cat) => {
                  const active = cat.id === categoryId;
                  return (
                    <button
                      key={cat.id}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      data-active={active ? 'true' : 'false'}
                      onClick={() => {
                        lifecycle.impactLight();
                        setCategoryId(cat.id);
                        setTagId(cat.tags[0]?.id ?? 0);
                        setFieldErrors((prev) => ({ ...prev, category: '', tag: '' }));
                      }}
                      className="chip-pill"
                    >
                      {cat.name}
                    </button>
                  );
                })}
              </div>
              {fieldErrors.category && (
                <p role="alert" className="m-0 text-[12px] text-[var(--ui-status-danger-fg)]">
                  {fieldErrors.category}
                </p>
              )}
            </div>

            {selectedCategory && (
              <div className="flex flex-col gap-1.5">
                <span className="text-[12px] font-medium text-[var(--ui-text-muted)]">标签</span>
                {selectedCategory.tags.length === 0 ? (
                  <p className="m-0 text-[12px] text-[var(--ui-status-warning-fg)]">
                    该分类下暂无标签，请先在设置中新建
                  </p>
                ) : (
                  <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="标签">
                    {selectedCategory.tags.map((tag) => {
                      const active = tag.id === tagId;
                      return (
                        <button
                          key={tag.id}
                          type="button"
                          role="radio"
                          aria-checked={active}
                          data-active={active ? 'true' : 'false'}
                          onClick={() => {
                            lifecycle.impactLight();
                            setTagId(tag.id);
                            setFieldErrors((prev) => ({ ...prev, tag: '' }));
                          }}
                          className="chip-pill !min-h-[30px] !text-[12px]"
                        >
                          {tag.name}
                        </button>
                      );
                    })}
                  </div>
                )}
                {fieldErrors.tag && (
                  <p role="alert" className="m-0 text-[12px] text-[var(--ui-status-danger-fg)]">
                    {fieldErrors.tag}
                  </p>
                )}
              </div>
            )}
          </div>
        )}

        {/* Payment method selectors */}
        {type === 'expense' || type === 'income' ? (
          <div className="flex flex-col gap-1.5">
            <span className="text-[12px] font-medium text-[var(--ui-text-muted)]">
              {type === 'income' ? '收款账户' : '支付账户'}
            </span>
            <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="账户">
              {targets.map((pm) => {
                const active = pm.id === paymentMethodId;
                return (
                  <button
                    key={pm.id}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    data-active={active ? 'true' : 'false'}
                    onClick={() => {
                      lifecycle.impactLight();
                      setPaymentMethodId(pm.id);
                      setFieldErrors((prev) => ({ ...prev, channel: '' }));
                    }}
                    className="chip-pill"
                  >
                    {pm.name}
                  </button>
                );
              })}
            </div>
            {fieldErrors.channel && (
              <p role="alert" className="m-0 text-[12px] text-[var(--ui-status-danger-fg)]">
                {fieldErrors.channel}
              </p>
            )}
          </div>
        ) : (
          <div className="flex flex-col gap-3">
            <div className="grid grid-cols-2 gap-2.5">
              <div className="flex flex-col gap-1">
                <label className="text-[12px] font-medium text-[var(--ui-text-muted)]">
                  转出账户
                </label>
                <select
                  aria-label="转出账户"
                  value={sourcePaymentMethodId}
                  onChange={(e) => {
                    setSourcePaymentMethodId(Number(e.target.value));
                    setFieldErrors((prev) => ({ ...prev, source: '' }));
                  }}
                  className="mobile-select"
                >
                  {sources.length === 0 && <option value={0}>无可用账户</option>}
                  {sources.map((pm) => (
                    <option key={pm.id} value={pm.id}>
                      {pm.name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="flex flex-col gap-1">
                <label className="text-[12px] font-medium text-[var(--ui-text-muted)]">
                  {type === 'repayment' ? '还款账户' : '转入账户'}
                </label>
                <select
                  aria-label={type === 'repayment' ? '还款账户' : '转入账户'}
                  value={paymentMethodId}
                  onChange={(e) => {
                    const nextTarget = Number(e.target.value);
                    setPaymentMethodId(nextTarget);
                    if (type === 'transfer' && nextTarget === sourcePaymentMethodId) {
                      const alt = sourceChannels('transfer', paymentMethods, nextTarget)[0];
                      if (alt) setSourcePaymentMethodId(alt.id);
                    }
                    setFieldErrors((prev) => ({ ...prev, channel: '', source: '' }));
                  }}
                  className="mobile-select"
                >
                  {targets.length === 0 && <option value={0}>无可用账户</option>}
                  {targets.map((pm) => (
                    <option key={pm.id} value={pm.id}>
                      {pm.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            {(fieldErrors.source || fieldErrors.channel) && (
              <p role="alert" className="m-0 text-[12px] text-[var(--ui-status-danger-fg)]">
                {fieldErrors.source || fieldErrors.channel}
              </p>
            )}

            {type === 'transfer' && (
              <div className="flex flex-col gap-1">
                <label htmlFor={feeId} className="text-[12px] font-medium text-[var(--ui-text-muted)]">
                  手续费（选填）
                </label>
                <input
                  id={feeId}
                  type="text"
                  inputMode="decimal"
                  placeholder="0.00"
                  value={feeStr}
                  onChange={(e) => setFeeStr(e.target.value.replace(/[^\d.]/g, ''))}
                  className="mobile-input tabular-nums"
                />
                {fieldErrors.fee && (
                  <p role="alert" className="m-0 text-[12px] text-[var(--ui-status-danger-fg)]">
                    {fieldErrors.fee}
                  </p>
                )}
              </div>
            )}
          </div>
        )}

        {/* Description & Time */}
        <div className="flex flex-col gap-2">
          <div className="flex items-center gap-2">
            <label htmlFor={descId} className="sr-only">
              用途说明
            </label>
            <input
              id={descId}
              aria-label="用途说明"
              type="text"
              placeholder="用途说明（选填）"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              className="mobile-input flex-1"
            />
            <button
              type="button"
              onClick={() => setShowTimeInput((v) => !v)}
              aria-expanded={showTimeInput}
              className="chip-pill shrink-0 !min-h-[42px] !rounded-[10px] !px-3"
            >
              <Calendar size={14} strokeWidth={1.6} aria-hidden="true" />
              <span>{transactedAt ? '已设时间' : '现在'}</span>
              <ChevronDown size={13} strokeWidth={1.6} aria-hidden="true" />
            </button>
          </div>

          {showTimeInput && (
            <div className="flex flex-col gap-1">
              <label htmlFor={dateId} className="text-[12px] text-[var(--ui-text-muted)]">
                交易时间
              </label>
              <input
                id={dateId}
                type="datetime-local"
                value={transactedAt}
                onChange={(e) => setTransactedAt(e.target.value)}
                className="mobile-input tabular-nums"
              />
            </div>
          )}
        </div>

        {/* Optional inline save-as-template input */}
        {showTemplatePrompt && (
          <div className="flex items-center gap-2 rounded-[12px] bg-[var(--ui-surface-subtle)] p-2.5">
            <label htmlFor={tplNameId} className="sr-only">
              模板名称
            </label>
            <input
              id={tplNameId}
              type="text"
              placeholder="输入模板名称，如「工作日午餐」"
              value={templateName}
              onChange={(e) => setTemplateName(e.target.value)}
              className="mobile-input !min-h-[36px] flex-1"
            />
            <Button
              type="button"
              variant="solid"
              size="sm"
              loading={savingTemplate}
              onClick={() => void handleSaveTemplate()}
            >
              <Check size={14} aria-hidden="true" />
              保存
            </Button>
          </div>
        )}

        {/* Sticky footer actions */}
        <div className="flex items-center justify-between gap-2 pt-2 hairline-t">
          <div className="flex items-center gap-1.5">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={submitting}
              onClick={() => setShowTemplatePrompt((v) => !v)}
            >
              <BookmarkPlus size={15} strokeWidth={1.6} aria-hidden="true" />
              存为模板
            </Button>
          </div>
          <div className="flex items-center gap-2">
            <Button
              type="button"
              variant="subtle"
              size="md"
              disabled={submitting}
              onClick={closeRecordSheet}
            >
              取消
            </Button>
            <Button type="submit" variant="solid" size="md" loading={submitting}>
              保存
            </Button>
          </div>
        </div>
      </form>
    </FittedSheet>
  );
};
