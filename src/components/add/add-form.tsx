'use client';

import React, { useEffect, useState } from 'react';
import { clsx } from 'clsx';
import { Plus, Gift } from 'lucide-react';
import { Dialog } from '@/components/ui/dialog';
import { useApp, type AddFormPreset } from '@/context/AppContext';
import { useTranslation } from '@/context/LanguageContext';
import { interpolate } from '@/lib/i18n/translator';
import { userTodayCalendarDateKey } from '@/lib/calendar-date';
import { RfCodeField } from '@/components/rf/rf-code-field';
import {
  REPEAT_CHOICES,
  addFormTarget,
  canSaveForAddForm,
  defaultAddFormCategory,
  parseAmountInput,
  readLastCategory,
  rememberLastCategory,
  savingsLinkBody,
  type AddFormGoalChoice,
  type AddFormKind,
  type RepeatValue,
} from '@/lib/add-form';
import { apiFetch } from '@/lib/api-client';

const FIELD =
  'w-full min-h-11 px-3 py-2 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-950/50 text-base sm:text-sm text-zinc-900 dark:text-white focus:outline-hidden focus:ring-2 focus:ring-indigo-500';
const LABEL = 'block text-xs font-semibold text-zinc-700 dark:text-zinc-300 mb-1.5';

/* The one add form: mounted once by the app layout, opened by every add button via openAddForm(). */
export function AddForm() {
  const { addForm } = useApp();
  if (!addForm) return null;
  return <AddFormDialog preset={addForm} />;
}

/* One option of a segmented choice: a radio in a 44px pill. */
function Choice<T extends string>({
  name,
  value,
  current,
  onSelect,
  children,
  testId,
}: {
  name: string;
  value: T;
  current: T;
  onSelect: (v: T) => void;
  children: React.ReactNode;
  testId: string;
}) {
  const checked = value === current;
  return (
    <label
      data-test={testId}
      className={clsx(
        'min-h-11 px-3 inline-flex items-center justify-center rounded-xl text-sm font-bold text-center cursor-pointer transition-colors border has-focus-visible:ring-2 has-focus-visible:ring-indigo-500',
        checked
          ? 'bg-indigo-600 border-indigo-600 text-white shadow-xs'
          : 'bg-white dark:bg-zinc-900 border-zinc-200 dark:border-zinc-700 text-zinc-700 dark:text-zinc-200 hover:bg-zinc-50 dark:hover:bg-zinc-800'
      )}
    >
      <input type="radio" name={name} value={value} checked={checked} onChange={() => onSelect(value)} className="sr-only" />
      {children}
    </label>
  );
}

function AddFormDialog({ preset }: { preset: AddFormPreset }) {
  const { t } = useTranslation();
  const { closeAddForm, activeWalletId, walletData, currentUser, refreshWallet, showToast, openAddMoney } = useApp();
  const categories = walletData?.categories ?? [];
  const currency = walletData?.wallet.currency || 'EUR';
  const isViewer = walletData?.userRole === 'VIEWER';

  const [kind, setKind] = useState<AddFormKind>(preset.kind ?? 'DONE');
  const [repeat, setRepeat] = useState<RepeatValue>(preset.repeat ?? 'NONE');
  const [amount, setAmount] = useState('');
  const [title, setTitle] = useState('');
  const [categoryId, setCategoryId] = useState(() =>
    activeWalletId ? defaultAddFormCategory(readLastCategory(activeWalletId), categories) : ''
  );
  const [date, setDate] = useState(preset.date ?? userTodayCalendarDateKey());
  const [rfCode, setRfCode] = useState('');
  const [wantsGoal, setWantsGoal] = useState(false);
  const [goalChoice, setGoalChoice] = useState<AddFormGoalChoice>({ mode: 'NEW' });
  const [newGoalName, setNewGoalName] = useState('');
  const [goals, setGoals] = useState<Array<{ id: string; name: string }>>([]);
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const target = addFormTarget(kind, repeat);
  /* Only a one-off payment dated in a later month can be saved for (the linking API's own rule). */
  const canSaveFor = canSaveForAddForm(kind, repeat, date, userTodayCalendarDateKey());

  /* Goals for the picker, loaded when the option is turned on. */
  useEffect(() => {
    if (!wantsGoal || !activeWalletId) return;
    let cancelled = false;
    apiFetch(`/api/wallets/${activeWalletId}/savings`, {
      headers: currentUser ? { 'x-user-id': currentUser.id } : {},
      credentials: 'include',
    })
      .then((res) => (res.ok ? res.json() : null))
      .then((json) => {
        if (cancelled || !json) return;
        setGoals((json.buckets ?? []).map((b: { id: string; name: string }) => ({ id: b.id, name: b.name })));
      })
      .catch(() => {
        /* the picker simply offers "new goal" if the list cannot be loaded */
      });
    return () => {
      cancelled = true;
    };
  }, [wantsGoal, activeWalletId, currentUser]);

  const post = (path: string, body: Record<string, unknown>) =>
    apiFetch(path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(currentUser ? { 'x-user-id': currentUser.id } : {}) },
      credentials: 'include',
      body: JSON.stringify({ walletId: activeWalletId, ...body }),
    });

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting || !activeWalletId) return;
    const value = parseAmountInput(amount);
    if (value === null) return setError(t('addForm.errorAmount'));
    if (!date) return setError(t('addForm.errorDate'));

    /* A title is optional so a phone expense is amount → save: fall back to the category, then a plain word. */
    const category = categories.find((c) => c.id === categoryId);
    const finalTitle =
      title.trim() || category?.name || t(kind === 'DONE' ? 'addForm.titleFallbackDone' : 'addForm.titleFallbackToPay');
    const common = { title: finalTitle.slice(0, 120), amount: value, categoryId: categoryId || null };

    setError(null);
    setIsSubmitting(true);
    try {
      const res =
        target === 'EXPENSE'
          ? await post('/api/expenses', { ...common, date })
          : target === 'PLANNED'
            ? await post('/api/planned-expenses', { ...common, expectedDate: date, rfCode: rfCode || null })
            : await post('/api/invoices', {
                ...common,
                type: 'BILL',
                dueDate: date,
                isRecurring: true,
                recurrenceInterval: repeat,
                reminderDaysBefore: 3,
                rfCode: rfCode || null,
              });
      if (!res.ok) {
        setError(t(res.status === 403 ? 'addForm.errorForbidden' : 'addForm.errorGeneric'));
        return;
      }

      /* Saving for the payment is a second step: create it, then link it to the chosen (or a new) goal. */
      const linkBody =
        target === 'PLANNED' && canSaveFor && wantsGoal
          ? savingsLinkBody(goalChoice, newGoalName || finalTitle)
          : null;
      let linked = false;
      if (linkBody) {
        const created = await res.json().catch(() => null);
        const plannedId = created?.plannedExpense?.id;
        if (typeof plannedId === 'string') {
          const linkRes = await post(`/api/planned-expenses/${plannedId}/savings`, linkBody);
          linked = linkRes.ok;
        }
        if (!linked) showToast(t('addForm.errorSavings'));
      }

      rememberLastCategory(activeWalletId, categoryId);
      showToast(
        interpolate(
          t(
            linked
              ? 'addForm.addedPlannedSaved'
              : target === 'EXPENSE'
                ? 'addForm.addedDone'
                : target === 'PLANNED'
                  ? 'addForm.addedPlanned'
                  : 'addForm.addedRepeating'
          ),
          { title: finalTitle }
        )
      );
      closeAddForm();
      await refreshWallet();
    } catch (err) {
      console.error('Failed to add:', err);
      setError(t('addForm.errorGeneric'));
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <Dialog
      fitVisualViewport
      onClose={closeAddForm}
      dismissible={!isSubmitting}
      onSubmit={handleSubmit}
      title={t('addForm.title')}
      icon={
        <div className="size-10 rounded-xl flex items-center justify-center border bg-indigo-50 dark:bg-indigo-950/50 text-indigo-600 dark:text-indigo-400 border-indigo-200 dark:border-indigo-800/50">
          <Plus className="w-5 h-5" aria-hidden="true" />
        </div>
      }
      footer={
        <button
          type="submit"
          data-test="add-form-save"
          disabled={isSubmitting || isViewer}
          className="px-5 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-base sm:text-sm font-bold shadow-md shadow-indigo-600/20 cursor-pointer transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
        >
          {isSubmitting ? t('addForm.saving') : t('addForm.save')}
        </button>
      }
    >
      <div data-test="add-form" className="space-y-4">
        <fieldset>
          <legend className="sr-only">{t('addForm.kindLabel')}</legend>
          <div className="grid grid-cols-2 gap-2">
            <Choice name="add-kind" value="DONE" current={kind} onSelect={setKind} testId="add-form-kind-done">
              {t('addForm.kindDone')}
            </Choice>
            <Choice name="add-kind" value="TO_PAY" current={kind} onSelect={setKind} testId="add-form-kind-pay">
              {t('addForm.kindToPay')}
            </Choice>
          </div>
        </fieldset>

        <div>
          <label htmlFor="add-form-amount" className={LABEL}>
            {t('addForm.amountLabel')} ({currency})
          </label>
          <input
            id="add-form-amount"
            data-test="add-form-amount"
            type="text"
            inputMode="decimal"
            autoComplete="off"
            autoFocus
            enterKeyHint="done"
            placeholder="0,00"
            value={amount}
            onChange={(e) => {
              setAmount(e.target.value);
              if (error) setError(null);
            }}
            className={`${FIELD} text-xl sm:text-lg font-extrabold tabular-nums`}
          />
        </div>

        <div>
          <label htmlFor="add-form-title" className={LABEL}>
            {t('addForm.titleLabel')}
          </label>
          <input
            id="add-form-title"
            data-test="add-form-title"
            type="text"
            maxLength={120}
            enterKeyHint="done"
            placeholder={t('addForm.titlePlaceholder')}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            className={FIELD}
          />
        </div>

        {/* Stacked, not side by side: a native date field needs the full width at 320px */}
        <div>
          <label htmlFor="add-form-category" className={LABEL}>
            {t('addForm.categoryLabel')}
          </label>
          <select
            id="add-form-category"
            data-test="add-form-category"
            value={categoryId}
            onChange={(e) => setCategoryId(e.target.value)}
            className={FIELD}
          >
            <option value="">{t('expenses.generalCategory')}</option>
            {categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label htmlFor="add-form-date" className={LABEL}>
            {t(kind === 'DONE' ? 'addForm.dateLabelDone' : 'addForm.dateLabelToPay')}
          </label>
          <input
            id="add-form-date"
            data-test="add-form-date"
            type="date"
            required
            value={date}
            onChange={(e) => setDate(e.target.value)}
            className={FIELD}
          />
        </div>

        {kind === 'TO_PAY' && (
          <fieldset data-test="add-form-repeat">
            <legend className={LABEL}>{t('addForm.repeatLabel')}</legend>
            <div className="grid grid-cols-2 gap-2">
              {REPEAT_CHOICES.map((c) => (
                <Choice
                  key={c.value}
                  name="add-repeat"
                  value={c.value}
                  current={repeat}
                  onSelect={setRepeat}
                  testId={`add-form-repeat-${c.value.toLowerCase()}`}
                >
                  {t(`addForm.repeat.${c.value}`)}
                </Choice>
              ))}
            </div>
            {repeat !== 'NONE' && <p className="mt-2 text-xs text-zinc-500 dark:text-zinc-400">{t('addForm.repeatHint')}</p>}
          </fieldset>
        )}

        {kind === 'TO_PAY' && (
          <RfCodeField
            value={rfCode}
            onChange={setRfCode}
            onExtractAmount={(found) => {
              if (!amount) setAmount(String(found));
            }}
          />
        )}

        {/* Saving for a future payment: one-off, Θα πληρωθεί, in a later month (the linking rule). */}
        {canSaveFor && (
          <fieldset data-test="add-form-goal" className="space-y-2">
            <legend className={LABEL}>{t('addForm.goalLabel')}</legend>
            <label
              className={`flex items-center gap-2.5 min-h-11 px-3 py-2 rounded-xl border transition-colors cursor-pointer ${
                wantsGoal
                  ? 'border-emerald-500 bg-emerald-50/70 dark:bg-emerald-950/30 text-emerald-900 dark:text-emerald-100'
                  : 'border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-950/50 text-zinc-800 dark:text-zinc-200'
              }`}
            >
              <input
                type="checkbox"
                data-test="add-form-goal-toggle"
                checked={wantsGoal}
                onChange={(e) => setWantsGoal(e.target.checked)}
                className="size-4 accent-emerald-600 shrink-0"
              />
              <span className="text-sm font-semibold">{t('addForm.goalOption')}</span>
            </label>
            {wantsGoal && (
              <div className="space-y-2 pl-1">
                {goals.length > 0 && (
                  <select
                    data-test="add-form-goal-select"
                    aria-label={t('addForm.goalLabel')}
                    value={goalChoice.mode === 'EXISTING' ? goalChoice.bucketId : '__new'}
                    onChange={(e) =>
                      setGoalChoice(
                        e.target.value === '__new'
                          ? { mode: 'NEW' }
                          : { mode: 'EXISTING', bucketId: e.target.value }
                      )
                    }
                    className={FIELD}
                  >
                    <option value="__new">{t('addForm.goalNew')}</option>
                    {goals.map((g) => (
                      <option key={g.id} value={g.id}>
                        {g.name}
                      </option>
                    ))}
                  </select>
                )}
                {(goals.length === 0 || goalChoice.mode === 'NEW') && (
                  <input
                    type="text"
                    data-test="add-form-goal-name"
                    maxLength={60}
                    placeholder={t('addForm.goalNamePlaceholder')}
                    value={newGoalName}
                    onChange={(e) => setNewGoalName(e.target.value)}
                    className={FIELD}
                  />
                )}
                <p className="text-xs text-zinc-500 dark:text-zinc-400">{t('addForm.goalHint')}</p>
              </div>
            )}
          </fieldset>
        )}

        {!isViewer && (
          /* Outside money has its own single dialog; hand over instead of stacking two sheets. */
          <button
            type="button"
            data-test="add-form-add-money"
            onClick={() => openAddMoney()}
            className="w-full min-h-11 inline-flex items-center justify-center gap-2 rounded-xl border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/70 dark:bg-emerald-950/30 text-sm font-bold text-emerald-700 dark:text-emerald-400 hover:bg-emerald-100 dark:hover:bg-emerald-950/60 transition-colors cursor-pointer"
          >
            <Gift className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>{t('addMoney.action')}</span>
          </button>
        )}

        {isViewer && (
          <p role="alert" className="text-xs text-rose-600 dark:text-rose-400 font-medium">
            {t('addForm.errorForbidden')}
          </p>
        )}
        {error && (
          <p role="alert" data-test="add-form-error" className="text-xs text-rose-600 dark:text-rose-400 font-medium break-words">
            {error}
          </p>
        )}
      </div>
    </Dialog>
  );
}
