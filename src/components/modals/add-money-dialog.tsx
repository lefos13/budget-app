'use client';

import React, { useEffect, useState } from 'react';
import { Gift } from 'lucide-react';
import { Dialog } from '@/components/ui/dialog';
import { useApp, type AddMoneyPreset } from '@/context/AppContext';
import { useTranslation } from '@/context/LanguageContext';
import { interpolate } from '@/lib/i18n/translator';
import { translateApiError } from '@/lib/i18n/api-errors';
import { formatCurrency, formatDate } from '@/lib/formatters';
import { getMonthBounds } from '@/lib/month';
import { parseAmountInput } from '@/lib/add-form';
import { addMoneyRequest, type AddMoneyDestination } from '@/lib/add-money';
import { canAddMoney } from '@/lib/roles';
import { apiFetch } from '@/lib/api-client';

const FIELD =
  'w-full min-h-11 px-3 py-2 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-950/50 text-base sm:text-sm text-zinc-900 dark:text-white focus:outline-hidden focus:ring-2 focus:ring-indigo-500';
const LABEL = 'block text-xs font-semibold text-zinc-700 dark:text-zinc-300 mb-1.5';

/* Mounted once by the app layout; every "Πρόσθεσε χρήματα" button opens it through openAddMoney(). */
export function AddMoneyDialog() {
  const { addMoney } = useApp();
  if (!addMoney) return null;
  return <AddMoneyDialogPanel preset={addMoney} />;
}

/* One option of the destination choice: a radio in a 44px pill. */
function Choice({
  checked,
  onSelect,
  testId,
  children,
}: {
  checked: boolean;
  onSelect: () => void;
  testId: string;
  children: React.ReactNode;
}) {
  return (
    <label
      data-test={testId}
      data-selected={checked ? 'true' : 'false'}
      className={`min-h-11 px-3 py-2 inline-flex items-center justify-center rounded-xl text-sm font-bold leading-tight text-center cursor-pointer border has-focus-visible:ring-2 has-focus-visible:ring-indigo-500 ${
        checked
          ? 'bg-indigo-600 border-indigo-600 text-white shadow-xs'
          : 'bg-white dark:bg-zinc-900 border-zinc-200 dark:border-zinc-700 text-zinc-700 dark:text-zinc-200 hover:bg-zinc-50 dark:hover:bg-zinc-800'
      }`}
    >
      <input type="radio" name="add-money-target" checked={checked} onChange={onSelect} className="sr-only" />
      {children}
    </label>
  );
}

/*
 * ONE dialog for outside money: «Για αυτόν τον μήνα» writes a month bonus, «Στην αποταμίευση» writes a
 * budget-neutral savings adjustment-in (General or a chosen goal). `destination` is the request
 * destination: MONTH, or GENERAL/GOAL to mean the savings destination without/with a chosen goal.
 */
function AddMoneyDialogPanel({ preset }: { preset: AddMoneyPreset }) {
  const { t, dateLocale } = useTranslation();
  const { closeAddMoney, activeWalletId, walletData, currentUser, selectedMonth, refreshWallet, showToast } = useApp();
  const currency = walletData?.wallet.currency || 'EUR';
  const monthLabel = formatDate(getMonthBounds(selectedMonth).start, 'MMMM yyyy', dateLocale);
  const canWrite = canAddMoney(walletData?.userRole);

  const [destination, setDestination] = useState<AddMoneyDestination>(preset.destination ?? 'MONTH');
  const [amount, setAmount] = useState('');
  const [description, setDescription] = useState('');
  const [goalId, setGoalId] = useState(preset.bucketId ?? '');
  const [generalId, setGeneralId] = useState<string | null>(null);
  const [goals, setGoals] = useState<Array<{ id: string; name: string }>>([]);
  const [targetsLoaded, setTargetsLoaded] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const isSavings = destination !== 'MONTH';

  /* Savings targets (General + active goals) are loaded the first time the savings destination is shown. */
  useEffect(() => {
    if (!isSavings || targetsLoaded || !activeWalletId) return;
    let cancelled = false;
    apiFetch(`/api/wallets/${activeWalletId}/savings`, {
      headers: currentUser ? { 'x-user-id': currentUser.id } : {},
      credentials: 'include',
    })
      .then((res) => (res.ok ? res.json() : null))
      .then((json) => {
        if (cancelled || !json) return;
        setGeneralId(json.general?.id ?? null);
        setGoals(
          (json.buckets ?? [])
            .filter((b: { status: string }) => b.status === 'ACTIVE')
            .map((b: { id: string; name: string }) => ({ id: b.id, name: b.name }))
        );
        setTargetsLoaded(true);
      })
      .catch(() => {
        if (!cancelled) setTargetsLoaded(true);
      });
    return () => {
      cancelled = true;
    };
  }, [isSavings, targetsLoaded, activeWalletId, currentUser]);

  const parsed = parseAmountInput(amount);
  /* One caption field: a month label or a savings note, whichever the chosen destination stores. */
  const request = addMoneyRequest({
    walletId: activeWalletId ?? '',
    destination,
    amount: parsed ?? 0,
    month: selectedMonth,
    label: description,
    note: description,
    generalId,
    goalId,
  });
  const canSubmit = canWrite && request !== null && !isSubmitting;

  /* «Στην αποταμίευση» keeps the goal the user last picked, otherwise it starts on General. */
  const chooseSavings = () => setDestination(goalId ? 'GOAL' : 'GENERAL');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!request || isSubmitting) return;
    setErrorMessage(null);
    setIsSubmitting(true);
    try {
      const res = await apiFetch(request.path, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(currentUser ? { 'x-user-id': currentUser.id } : {}),
        },
        credentials: 'include',
        body: JSON.stringify(request.body),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setErrorMessage(translateApiError(json?.error, res.status, t));
        return;
      }
      showToast(
        interpolate(t(isSavings ? 'addMoney.addedSavingsToast' : 'addMoney.addedMonthToast'), {
          amount: formatCurrency(parsed ?? 0, currency),
          month: monthLabel,
        })
      );
      await refreshWallet();
      closeAddMoney();
    } catch {
      setErrorMessage(t('addMoney.errorGeneric'));
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <Dialog
      fitVisualViewport
      onClose={closeAddMoney}
      dismissible={!isSubmitting}
      onSubmit={handleSubmit}
      size="sm"
      title={t('addMoney.title')}
      description={interpolate(t(isSavings ? 'addMoney.savingsHint' : 'addMoney.monthHint'), { month: monthLabel })}
      icon={
        <div className="size-10 rounded-2xl bg-emerald-50 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-400 flex items-center justify-center border border-emerald-200/80 dark:border-emerald-800/60">
          <Gift className="w-5 h-5" aria-hidden="true" />
        </div>
      }
      footer={
        <>
          <button
            type="button"
            onClick={closeAddMoney}
            disabled={isSubmitting}
            className="min-h-11 sm:min-h-9 px-4 py-2 rounded-xl text-sm sm:text-xs font-semibold text-zinc-600 dark:text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer transition-colors disabled:opacity-50"
          >
            {t('common.cancel')}
          </button>
          <button
            type="submit"
            data-test="add-money-save"
            disabled={!canSubmit}
            className="min-h-11 sm:min-h-9 px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-sm sm:text-xs font-bold leading-tight text-center shadow-xs transition-all cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {isSubmitting
              ? t('common.processing')
              : t(isSavings ? 'addMoney.submitSavings' : 'addMoney.submitMonth')}
          </button>
        </>
      }
    >
      <div data-test="add-money" className="space-y-4">
        <fieldset>
          <legend className={LABEL}>{t('addMoney.destinationLabel')}</legend>
          <div className="grid grid-cols-2 gap-2">
            <Choice
              checked={!isSavings}
              onSelect={() => setDestination('MONTH')}
              testId="add-money-destination-month"
            >
              {t('addMoney.destinationMonth')}
            </Choice>
            <Choice checked={isSavings} onSelect={chooseSavings} testId="add-money-destination-savings">
              {t('addMoney.destinationSavings')}
            </Choice>
          </div>
        </fieldset>

        {isSavings && (
          <div>
            <label htmlFor="add-money-target" className={LABEL}>
              {t('addMoney.savingsTargetLabel')}
            </label>
            <select
              id="add-money-target"
              data-test="add-money-target"
              value={goalId}
              onChange={(e) => {
                const next = e.target.value;
                setGoalId(next);
                setDestination(next ? 'GOAL' : 'GENERAL');
              }}
              className={FIELD}
            >
              <option value="" disabled={!generalId}>
                {t('addMoney.savingsNoGoal')}
              </option>
              {goals.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.name}
                </option>
              ))}
            </select>
            {targetsLoaded && !generalId && goals.length === 0 && (
              <p className="text-xs text-amber-600 dark:text-amber-400 mt-1.5">{t('addMoney.errorNoGoals')}</p>
            )}
          </div>
        )}

        <div>
          <label htmlFor="add-money-amount" className={LABEL}>
            {t('addMoney.amountLabel')} ({currency})
          </label>
          <input
            id="add-money-amount"
            data-test="add-money-amount"
            type="text"
            inputMode="decimal"
            autoComplete="off"
            autoFocus
            enterKeyHint="done"
            placeholder="0,00"
            value={amount}
            onChange={(e) => {
              setAmount(e.target.value);
              if (errorMessage) setErrorMessage(null);
            }}
            className={`${FIELD} text-xl sm:text-lg font-extrabold tabular-nums`}
          />
        </div>

        <div>
          <label htmlFor="add-money-label" className={LABEL}>
            {t(isSavings ? 'addMoney.savingsNoteLabel' : 'addMoney.monthLabelLabel')}
          </label>
          <input
            id="add-money-label"
            data-test="add-money-label"
            type="text"
            maxLength={isSavings ? 200 : 80}
            enterKeyHint="done"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder={t(isSavings ? 'addMoney.savingsNotePlaceholder' : 'addMoney.monthLabelPlaceholder')}
            className={FIELD}
          />
        </div>

        {!canWrite && (
          <p role="alert" className="text-xs font-medium text-amber-600 dark:text-amber-400">
            {t('errors.viewersCannotAddMonthMoney')}
          </p>
        )}

        {errorMessage && (
          <p role="alert" className="text-xs font-medium text-rose-600 dark:text-rose-400">
            {errorMessage}
          </p>
        )}
      </div>
    </Dialog>
  );
}
