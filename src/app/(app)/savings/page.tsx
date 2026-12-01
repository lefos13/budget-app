'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { ArrowRightLeft, CheckCircle2, Landmark, Layers, Minus, Plus, Target, Wallet } from 'lucide-react';
import { useApp } from '@/context/AppContext';
import { useTranslation } from '@/context/LanguageContext';
import { interpolate } from '@/lib/i18n/translator';
import { translateApiError } from '@/lib/i18n/api-errors';
import { formatCurrency, formatDate } from '@/lib/formatters';
import { CardHeader } from '@/components/ui/card-header';
import { BucketCard } from '@/components/savings/bucket-card';
import { DepositModal } from '@/components/savings/deposit-modal';
import { AdjustGeneralModal } from '@/components/savings/adjust-general-modal';
import { useSavings, type SavingsBucketView } from '@/components/savings/use-savings';
import { compareMonthKeys, getCurrentMonthKey, getMonthBounds } from '@/lib/month';
import { useDisposition, type DispositionChoice } from '@/components/savings/disposition-modal';
import { MoveMoneyModal } from '@/components/savings/move-money-modal';
import { NewGoalModal } from '@/components/savings/new-goal-modal';
import { canAddMoney } from '@/lib/roles';
import { apiFetch } from '@/lib/api-client';

export default function SavingsPage() {
  const { walletData, isLoading, currentUser, refreshWallet, showToast, selectedMonth, goToCurrentMonth, openEditPlannedExpense, openAddMoney, isOffline } = useApp();
  const { t, dateLocale } = useTranslation();
  const { data, staleData, error, reload } = useSavings();
  const [busyExpenseId, setBusyExpenseId] = useState<string | null>(null);
  const [goalModalState, setGoalModalState] = useState<{ mode: 'create' } | { mode: 'edit'; goal: SavingsBucketView } | null>(null);
  const [depositTarget, setDepositTarget] = useState<{ id: string; name: string; suggested: number } | null>(null);
  const [adjustDirection, setAdjustDirection] = useState<'IN' | 'OUT' | null>(null);
  const [moveSource, setMoveSource] = useState<{ id: string; name: string; balance: number; mode: 'MOVE' | 'BOOST' } | null>(null);
  const disposition = useDisposition((data ?? staleData)?.buckets ?? []);

  if (isLoading && !walletData) {
    return (
      <div className="flex flex-col items-center justify-center min-h-[60vh] space-y-4">
        <div className="w-10 h-10 border-4 border-emerald-600 border-t-transparent rounded-full animate-spin" />
        <p className="text-sm font-medium text-zinc-500">{t.common.loading}</p>
      </div>
    );
  }

  if (!walletData) {
    return (
      <div className="max-w-xl mx-auto py-12 px-4 text-center">
        <div className="w-16 h-16 rounded-3xl bg-zinc-100 dark:bg-zinc-800 text-zinc-400 flex items-center justify-center mx-auto mb-4">
          <Target className="w-8 h-8" />
        </div>
        <h1 className="text-2xl font-black text-zinc-900 dark:text-white tracking-tight">{t.wallet.noWalletSelected}</h1>
        <p className="text-sm text-zinc-500 mt-2 mb-6">{t.wallet.noWalletDesc}</p>
        <Link
          href="/"
          className="min-h-11 inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-2xl bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-sm shadow-md transition-all cursor-pointer"
        >
          <Layers className="w-4 h-4" />
          <span>{t.alerts.goToOverview}</span>
        </Link>
      </div>
    );
  }

  const currency = walletData.wallet.currency || 'EUR';
  // Offline is read-only: balances, history and every link stay; mutations do not.
  const canEdit = walletData.userRole !== 'VIEWER' && !isOffline;
  const canDeposit = compareMonthKeys(selectedMonth, getCurrentMonthKey()) <= 0 && !isOffline;
  const view = data ?? staleData;

  const handleUnlink = async (expense: { id: string; title: string }, choice?: DispositionChoice): Promise<boolean> => {
    setBusyExpenseId(expense.id);
    try {
      const res = await apiFetch(`/api/planned-expenses/${expense.id}/savings`, {
        method: 'DELETE',
        headers: {
          'Content-Type': 'application/json',
          ...(currentUser ? { 'x-user-id': currentUser.id } : {}),
        },
        credentials: 'include',
        body: choice ? JSON.stringify({ disposition: choice }) : undefined,
      });
      const json = await res.json().catch(() => ({}));
      if (res.ok) {
        showToast(interpolate(t('savings.unlinkedToast'), { title: expense.title }));
        await refreshWallet();
        return true;
      }
      if (res.status === 409 && json?.error === 'Disposition required' && !choice) {
        disposition.ask(json.bucketId, json.leftover, (c) => handleUnlink(expense, c));
      } else {
        showToast(translateApiError(json?.error, res.status, t));
      }
      return false;
    } catch {
      showToast(t('savings.errorGeneric'));
      return false;
    } finally {
      setBusyExpenseId(null);
    }
  };

  // Where money can move from a goal: General ("Αποταμίευση χωρίς στόχο") + every other active goal.
  const moveDestinations = (fromId: string) => [
    ...(view?.general && view.general.id !== fromId ? [{ id: view.general.id, name: t('savings.generalTitle') }] : []),
    ...(view?.buckets ?? []).filter((b) => b.id !== fromId).map((b) => ({ id: b.id, name: b.name })),
  ];

  /* Closing a goal with money in it asks where the money goes (the existing disposition rule). */
  const handleCloseGoal = async (bucket: { id: string; name: string }, choice?: DispositionChoice): Promise<boolean> => {
    try {
      const res = await apiFetch(`/api/savings/${bucket.id}/close`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(currentUser ? { 'x-user-id': currentUser.id } : {}),
        },
        credentials: 'include',
        body: JSON.stringify(choice ? { disposition: choice } : {}),
      });
      const json = await res.json().catch(() => ({}));
      if (res.ok) {
        showToast(interpolate(t('savings.goalClosedToast'), { name: bucket.name }));
        await refreshWallet();
        reload();
        return true;
      }
      if (res.status === 409 && json?.error === 'Disposition required' && !choice) {
        disposition.ask(json.bucketId, json.leftover, (c) => handleCloseGoal(bucket, c));
      } else {
        showToast(translateApiError(json?.error, res.status, t));
      }
      return false;
    } catch {
      showToast(t('savings.errorGeneric'));
      return false;
    }
  };

  return (
    <div className="max-w-3xl space-y-5" data-test="goals-page">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0 flex-1 basis-52">
          <h1 className="text-2xl font-black text-zinc-900 dark:text-white tracking-tight">{t('savings.pageTitle')}</h1>
          <p className="text-sm text-zinc-600 dark:text-zinc-300 mt-0.5">{t('savings.pageSubtitle')}</p>
        </div>
        {canEdit && (
          <button
            type="button"
            data-test="new-goal"
            onClick={() => setGoalModalState({ mode: 'create' })}
            className="min-h-11 shrink-0 inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-bold shadow-xs transition-colors cursor-pointer"
          >
            <Plus className="w-4 h-4" aria-hidden="true" />
            <span>{t('savings.newGoal')}</span>
          </button>
        )}
      </header>

      {!canEdit && (
        <p className="text-xs font-medium text-zinc-500 px-1">{t('savings.viewerHint')}</p>
      )}
      {canEdit && !canDeposit && (
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 p-3.5 rounded-2xl border border-amber-200/80 dark:border-amber-800/60 bg-amber-50/70 dark:bg-amber-950/30">
          <p className="text-xs font-medium text-amber-800 dark:text-amber-200">
            {interpolate(t('savings.futureMonthCardHint'), {
              date: formatDate(getMonthBounds(selectedMonth).start, 'd MMMM yyyy', dateLocale),
            })}
          </p>
          <button
            type="button"
            onClick={goToCurrentMonth}
            className="self-start sm:self-auto shrink-0 min-h-11 sm:min-h-9 px-3 py-1.5 rounded-xl bg-white dark:bg-zinc-900 border border-amber-300 dark:border-amber-800 text-xs font-bold text-amber-800 dark:text-amber-200 hover:bg-amber-100 dark:hover:bg-amber-900/40 cursor-pointer inline-flex items-center justify-center"
          >
            {t('savings.goToCurrentMonth')}
          </button>
        </div>
      )}

      {error && !view ? (
        <p role="alert" className="text-sm text-rose-600 dark:text-rose-400">
          {translateApiError(error, undefined, t)}
        </p>
      ) : !view ? (
        <div className="flex items-center justify-center py-16">
          <p className="text-sm font-medium text-zinc-500">{t('savings.loading')}</p>
        </div>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3">
            <div className="p-3.5 sm:p-4 rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900/90 shadow-sm">
              <p className="text-chip font-bold uppercase tracking-wider text-zinc-500">{t('savings.totalSaved')}</p>
              <p className="text-lg sm:text-xl font-black text-zinc-900 dark:text-white mt-1 tabular-nums break-words">
                {formatCurrency(view.totals.saved, currency)}
              </p>
            </div>
            <div className="p-3.5 sm:p-4 rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900/90 shadow-sm">
              <p className="text-chip font-bold uppercase tracking-wider text-zinc-500">{t('savings.dueThisMonth')}</p>
              <p
                className={`text-lg sm:text-xl font-black mt-1 tabular-nums break-words ${
                  view.totals.savingsDue > 0 ? 'text-amber-600 dark:text-amber-400' : 'text-emerald-600 dark:text-emerald-400'
                }`}
              >
                {formatCurrency(view.totals.savingsDue, currency)}
              </p>
            </div>
          </div>

          {view.buckets.length === 0 ? (
            <div className="p-6 sm:p-10 rounded-3xl border border-emerald-200/80 dark:border-emerald-900/60 bg-gradient-to-b from-emerald-50/70 via-white to-white dark:from-emerald-950/20 dark:via-zinc-900/90 dark:to-zinc-900 shadow-sm text-center">
              <div className="w-12 h-12 rounded-2xl bg-emerald-100 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-400 flex items-center justify-center mx-auto mb-3.5">
                <Target className="w-6 h-6" aria-hidden="true" />
              </div>
              <h2 className="text-base sm:text-lg font-black text-zinc-900 dark:text-white">{t('savings.emptyTitle')}</h2>
              <p className="text-sm text-zinc-500 dark:text-zinc-400 mt-1.5 max-w-md mx-auto">{t('savings.emptyText')}</p>
              {canEdit && (
                <div className="mt-5 flex justify-center">
                  <button
                    type="button"
                    data-test="empty-new-goal"
                    onClick={() => setGoalModalState({ mode: 'create' })}
                    className="min-h-11 inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-sm shadow-sm transition-all cursor-pointer"
                  >
                    <Plus className="w-4 h-4" aria-hidden="true" />
                    <span>{t('savings.newGoal')}</span>
                  </button>
                </div>
              )}
            </div>
          ) : (
            <div className="space-y-4">
              {view.buckets.map((bucket) => (
                <BucketCard
                  key={bucket.id}
                  bucket={bucket}
                  currency={currency}
                  canEdit={canEdit}
                  canDeposit={canDeposit}
                  busyExpenseId={busyExpenseId}
                  onUnlink={handleUnlink}
                  onEditExpense={(expense) => {
                    const pe = walletData.plannedExpenses.find((p) => p.id === expense.id) ?? {
                      id: expense.id,
                      walletId: walletData.wallet.id,
                      userId: currentUser?.id || '',
                      categoryId: expense.categoryId,
                      title: expense.title,
                      amount: expense.amount,
                      expectedDate: expense.expectedDate,
                      trackFromMonth: expense.trackFromMonth,
                      notes: null,
                      status: 'PENDING',
                      realizedExpenseId: null,
                      savingsBucketId: bucket.id,
                      savingsBucket: { id: bucket.id, name: bucket.name, color: bucket.color, status: bucket.status },
                      category: walletData.categories.find((c) => c.id === expense.categoryId) || null,
                    };
                    openEditPlannedExpense(pe);
                  }}
                  onDeposit={() => setDepositTarget({ id: bucket.id, name: bucket.name, suggested: bucket.savingsDue })}
                  onAddMoney={
                    canAddMoney(walletData.userRole)
                      ? () => openAddMoney({ destination: 'GOAL', bucketId: bucket.id })
                      : undefined
                  }
                  onMove={() => setMoveSource({ id: bucket.id, name: bucket.name, balance: bucket.balance, mode: 'MOVE' })}
                  onEditGoal={() => setGoalModalState({ mode: 'edit', goal: bucket })}
                  onCloseGoal={() => void handleCloseGoal({ id: bucket.id, name: bucket.name })}
                />
              ))}
            </div>
          )}

          {view.general && (
            <section
              data-test="general-savings-card"
              className="p-4 sm:p-5 rounded-3xl border border-indigo-200/80 dark:border-indigo-900/60 bg-indigo-50/50 dark:bg-indigo-950/20 shadow-sm space-y-4"
            >
              <CardHeader
                as="h2"
                icon={
                  <div className="size-10 rounded-2xl bg-indigo-100 dark:bg-indigo-950/70 text-indigo-600 dark:text-indigo-400 flex items-center justify-center border border-indigo-200/80 dark:border-indigo-800/60">
                    <Landmark className="w-5 h-5" aria-hidden="true" />
                  </div>
                }
                title={t('savings.generalTitle')}
                description={t('savings.generalSubtitle')}
                actions={
                  <p className="text-xl font-black text-zinc-900 dark:text-white tabular-nums break-words">
                    {formatCurrency(view.general.balance, currency)}
                  </p>
                }
              />

              {(view.general.depositedThisMonth > 0 || view.general.boostThisMonth > 0) && (
                <div className="flex flex-wrap gap-2">
                  {view.general.depositedThisMonth > 0 && (
                    <span className="text-xs font-semibold px-2.5 py-1 rounded-full bg-indigo-100/80 dark:bg-indigo-900/40 text-indigo-700 dark:text-indigo-300 tabular-nums">
                      {`${t('savings.depositedThisMonth')}: ${formatCurrency(view.general.depositedThisMonth, currency)}`}
                    </span>
                  )}
                  {view.general.boostThisMonth > 0 && (
                    <span className="text-xs font-semibold px-2.5 py-1 rounded-full bg-emerald-100/80 dark:bg-emerald-900/40 text-emerald-700 dark:text-emerald-300 tabular-nums">
                      {`${t('savings.boostedThisMonth')}: ${formatCurrency(view.general.boostThisMonth, currency)}`}
                    </span>
                  )}
                </div>
              )}

              {canEdit && (
                <div className="flex flex-wrap items-center gap-2">
                  {canDeposit && (
                    <button
                      type="button"
                      onClick={() =>
                        view.general &&
                        setDepositTarget({ id: view.general.id, name: t('savings.generalTitle'), suggested: 0 })
                      }
                      className="min-w-0 max-w-full min-h-11 sm:min-h-9 inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-sm sm:text-xs font-bold shadow-xs transition-all cursor-pointer break-words"
                    >
                      <Plus className="w-4 h-4 sm:w-3.5 sm:h-3.5 shrink-0" aria-hidden="true" />
                      <span>{t('savings.saveFromBudget')}</span>
                    </button>
                  )}
                  <button
                    type="button"
                    data-test="general-add-money"
                    onClick={() => openAddMoney({ destination: 'GENERAL' })}
                    className="min-w-0 max-w-full min-h-11 sm:min-h-9 inline-flex items-center justify-center gap-1 px-3 py-2 rounded-xl border border-indigo-200 dark:border-indigo-800 bg-white/80 dark:bg-zinc-900/60 text-indigo-700 dark:text-indigo-300 hover:bg-indigo-100/60 dark:hover:bg-indigo-900/40 text-sm sm:text-xs font-bold transition-all cursor-pointer break-words"
                  >
                    <Plus className="w-4 h-4 sm:w-3.5 sm:h-3.5 shrink-0" aria-hidden="true" />
                    <span>{t('addMoney.action')}</span>
                  </button>
                  <button
                    type="button"
                    disabled={view.general.balance <= 0}
                    onClick={() => setAdjustDirection('OUT')}
                    className="min-w-0 max-w-full min-h-11 sm:min-h-9 inline-flex items-center justify-center gap-1 px-3 py-2 rounded-xl border border-indigo-200 dark:border-indigo-800 bg-white/80 dark:bg-zinc-900/60 text-indigo-700 dark:text-indigo-300 hover:bg-indigo-100/60 dark:hover:bg-indigo-900/40 text-sm sm:text-xs font-bold transition-all cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed break-words"
                  >
                    <Minus className="w-4 h-4 sm:w-3.5 sm:h-3.5 shrink-0" aria-hidden="true" />
                    <span>{t('savings.removeMoney')}</span>
                  </button>
                  {view.buckets.length > 0 && (
                    <button
                      type="button"
                      disabled={view.general.balance <= 0}
                      onClick={() =>
                        view.general &&
                        setMoveSource({ id: view.general.id, name: t('savings.generalTitle'), balance: view.general.balance, mode: 'MOVE' })
                      }
                      className="min-w-0 max-w-full min-h-11 sm:min-h-9 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl border border-indigo-200 dark:border-indigo-800 bg-white/80 dark:bg-zinc-900/60 text-indigo-700 dark:text-indigo-300 hover:bg-indigo-100/60 dark:hover:bg-indigo-900/40 text-sm sm:text-xs font-bold transition-all cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed break-words"
                    >
                      <ArrowRightLeft className="w-4 h-4 sm:w-3.5 sm:h-3.5 shrink-0" aria-hidden="true" />
                      <span>{t('savings.move')}</span>
                    </button>
                  )}
                  {canDeposit && (
                    <button
                      type="button"
                      data-test="general-use-for-month"
                      disabled={view.general.balance <= 0}
                      onClick={() =>
                        view.general &&
                        setMoveSource({ id: view.general.id, name: t('savings.generalTitle'), balance: view.general.balance, mode: 'BOOST' })
                      }
                      className="min-w-0 max-w-full min-h-11 sm:min-h-9 inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl border border-emerald-300 dark:border-emerald-800 bg-white/80 dark:bg-zinc-900/60 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-50 dark:hover:bg-emerald-900/30 text-sm sm:text-xs font-bold transition-all cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed text-center leading-tight"
                    >
                      <Wallet className="w-4 h-4 sm:w-3.5 sm:h-3.5 shrink-0" aria-hidden="true" />
                      <span>{t('savings.useAsBudget')}</span>
                    </button>
                  )}
                </div>
              )}
            </section>
          )}

          {view.closedBuckets.length > 0 && (
            <details className="rounded-3xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900/90 shadow-sm">
              <summary className="min-h-11 px-5 py-3.5 cursor-pointer flex flex-wrap items-center justify-between gap-2 text-sm font-bold text-zinc-700 dark:text-zinc-300">
                <span className="min-w-0 flex items-center gap-2 [overflow-wrap:anywhere]">
                  <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
                  {t('savings.completedTitle')}
                </span>
                <span className="min-w-0 text-xs font-semibold text-zinc-500 break-words">
                  {interpolate(t('savings.completedCount'), { count: view.closedBuckets.length })}
                </span>
              </summary>
              <ul className="divide-y divide-zinc-100 dark:divide-zinc-800/80 border-t border-zinc-100 dark:border-zinc-800">
                {view.closedBuckets.map((b) => (
                  <li key={b.id} className="px-5 py-3 flex items-center justify-between gap-3">
                    <span className="flex items-center gap-2 min-w-0">
                      <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: b.color }} />
                      <span className="text-sm font-semibold text-zinc-900 dark:text-white truncate">{b.name}</span>
                    </span>
                    {b.closedAt && (
                      <span className="text-xs text-zinc-500 min-w-0 break-words">
                        {interpolate(t('savings.closedOn'), { date: formatDate(b.closedAt, 'MMM d, yyyy', dateLocale) })}
                      </span>
                    )}
                  </li>
                ))}
              </ul>
            </details>
          )}
        </>
      )}

      {depositTarget && (
        <DepositModal
          bucket={depositTarget}
          suggestedAmount={depositTarget.suggested}
          onClose={() => setDepositTarget(null)}
          onDone={refreshWallet}
        />
      )}

      {adjustDirection && view?.general && (
        <AdjustGeneralModal
          generalId={view.general.id}
          direction={adjustDirection}
          balance={view.general.balance}
          onClose={() => setAdjustDirection(null)}
          onDone={reload}
        />
      )}

      {moveSource && (
        <MoveMoneyModal
          mode={moveSource.mode}
          from={moveSource}
          destinations={moveDestinations(moveSource.id)}
          onClose={() => setMoveSource(null)}
          onDone={refreshWallet}
        />
      )}

      {goalModalState && (
        <NewGoalModal
          goal={goalModalState.mode === 'edit' ? goalModalState.goal : undefined}
          onDispositionRequired={disposition.ask}
          onClose={() => setGoalModalState(null)}
          onDone={async () => {
            await refreshWallet();
            reload();
          }}
        />
      )}

      {disposition.element}
    </div>
  );
}
