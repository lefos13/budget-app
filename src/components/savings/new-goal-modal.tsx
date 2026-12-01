'use client';

import React, { useState } from 'react';
import { PiggyBank } from 'lucide-react';
import { Dialog } from '@/components/ui/dialog';
import { useApp } from '@/context/AppContext';
import { useTranslation } from '@/context/LanguageContext';
import { interpolate } from '@/lib/i18n/translator';
import { translateApiError } from '@/lib/i18n/api-errors';
import { parseAmountInput } from '@/lib/add-form';

const FIELD =
  'w-full min-h-11 px-3 py-2 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-950/50 text-base sm:text-sm text-zinc-900 dark:text-white focus:outline-hidden focus:ring-2 focus:ring-emerald-500';
const LABEL = 'block text-xs font-semibold text-zinc-700 dark:text-zinc-300 mb-1.5';

/**
 * Creates a goal directly: "Διακοπές, €1.000, ως Ιούλιο". The target amount and month are optional —
 * without them it is a plain named goal; with them it is free-standing and suggests a monthly amount.
 */
export function NewGoalModal({ onClose, onDone }: { onClose: () => void; onDone: () => void | Promise<void> }) {
  const { activeWalletId, currentUser, showToast } = useApp();
  const { t } = useTranslation();
  const [name, setName] = useState('');
  const [targetAmount, setTargetAmount] = useState('');
  const [targetMonth, setTargetMonth] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting || !activeWalletId) return;
    const trimmed = name.trim();
    if (!trimmed) return setError(t('savings.goalNameRequired'));
    const amount = targetAmount.trim() ? parseAmountInput(targetAmount) : null;
    if (targetAmount.trim() && amount === null) return setError(t('savings.goalAmountInvalid'));

    setIsSubmitting(true);
    setError(null);
    try {
      const res = await fetch(`/api/wallets/${activeWalletId}/savings`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(currentUser ? { 'x-user-id': currentUser.id } : {}),
        },
        credentials: 'include',
        body: JSON.stringify({
          name: trimmed,
          ...(amount !== null ? { targetAmount: amount } : {}),
          ...(amount !== null && targetMonth ? { targetMonth } : {}),
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(translateApiError(json?.error, res.status, t));
        return;
      }
      showToast(interpolate(t('savings.goalCreatedToast'), { name: trimmed }));
      await onDone();
      onClose();
    } catch {
      setError(t('savings.errorGeneric'));
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <Dialog
      onClose={onClose}
      size="sm"
      dismissible={!isSubmitting}
      onSubmit={handleSubmit}
      title={t('savings.newGoal')}
      icon={
        <div className="size-10 rounded-xl flex items-center justify-center border bg-emerald-50 dark:bg-emerald-950/50 text-emerald-600 dark:text-emerald-400 border-emerald-200 dark:border-emerald-800/50">
          <PiggyBank className="w-5 h-5" aria-hidden="true" />
        </div>
      }
      footer={
        <>
          <button
            type="button"
            onClick={onClose}
            disabled={isSubmitting}
            className="px-4 py-2.5 rounded-xl text-sm font-semibold text-zinc-600 dark:text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer transition-colors disabled:opacity-50"
          >
            {t('common.cancel')}
          </button>
          <button
            type="submit"
            data-test="new-goal-save"
            disabled={isSubmitting}
            className="px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-bold shadow-xs transition-all cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {isSubmitting ? t('common.processing') : t('savings.newGoal')}
          </button>
        </>
      }
    >
      <div className="space-y-3">
        <div>
          <label htmlFor="goal-name" className={LABEL}>
            {t('savings.goalNameLabel')}
          </label>
          <input
            id="goal-name"
            data-test="new-goal-name"
            type="text"
            maxLength={60}
            autoFocus
            placeholder={t('savings.goalNamePlaceholder')}
            value={name}
            onChange={(e) => setName(e.target.value)}
            className={FIELD}
          />
        </div>
        <div>
          <label htmlFor="goal-amount" className={LABEL}>
            {t('savings.goalAmountLabel')}
          </label>
          <input
            id="goal-amount"
            data-test="new-goal-amount"
            type="text"
            inputMode="decimal"
            placeholder="0,00"
            value={targetAmount}
            onChange={(e) => setTargetAmount(e.target.value)}
            className={`${FIELD} tabular-nums`}
          />
        </div>
        <div>
          <label htmlFor="goal-month" className={LABEL}>
            {t('savings.goalMonthLabel')}
          </label>
          <input
            id="goal-month"
            data-test="new-goal-month"
            type="month"
            value={targetMonth}
            disabled={!targetAmount.trim()}
            onChange={(e) => setTargetMonth(e.target.value)}
            className={FIELD}
          />
          {!targetAmount.trim() && (
            <p className="mt-1 text-xs text-zinc-500">{t('savings.goalMonthHint')}</p>
          )}
        </div>
        {error && (
          <p role="alert" className="text-xs text-rose-600 dark:text-rose-400 font-medium break-words">
            {error}
          </p>
        )}
      </div>
    </Dialog>
  );
}
