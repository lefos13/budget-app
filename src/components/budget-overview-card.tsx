'use client';

import React, { useState } from 'react';
import { Users, Gift, Trash2, ChevronDown } from 'lucide-react';
import { useApp } from '@/context/AppContext';
import { useTranslation } from '@/context/LanguageContext';
import { interpolate } from '@/lib/i18n/translator';
import { formatCurrency } from '@/lib/formatters';
import { translateApiError } from '@/lib/i18n/api-errors';
import { AddBonusModal } from '@/components/modals/add-bonus-modal';
import { MonthProjectionBreakdown } from '@/components/month-projection-breakdown';

// Hatched fill for money still due: committed but not used yet
const STILL_DUE_FILL =
  'repeating-linear-gradient(135deg, rgb(245 158 11 / 0.6) 0 4px, rgb(245 158 11 / 0.25) 4px 8px)';

export function BudgetOverviewCard() {
  const { walletData, currentUser, activeWalletId, refreshWallet, showToast } = useApp();
  const { t } = useTranslation();
  const [isBonusOpen, setIsBonusOpen] = useState(false);
  const [removingId, setRemovingId] = useState<string | null>(null);
  const [isBreakdownOpen, setIsBreakdownOpen] = useState(false);

  if (!walletData) return null;

  // One source of truth: the month summary. Only its projection is read directly, for the breakdown.
  const { projection, summary } = walletData.metrics;
  const currency = walletData.wallet.currency;

  const bonuses = walletData.bonuses ?? [];
  const isOwner = walletData.userRole === 'OWNER';
  const effectiveBudget = projection.budget + projection.boost + projection.bonus;
  const usedThisMonth = projection.used;
  const stillDue = summary.stillToPay;
  const freeToSpend = summary.freeToSpend;
  const pace = summary.pace;
  const hasPaceVerdict = pace.verdict !== 'none';
  const isAheadOfPace = pace.verdict === 'ahead' || pace.verdict === 'over';
  const paceLabel = pace.verdict === 'none' ? null : t.pace[pace.verdict];
  const expectedPercentage =
    pace.daysInMonth > 0 ? Math.round((pace.daysPassed / pace.daysInMonth) * 100) : 0;
  const isOver = freeToSpend < 0;
  const spentColor = summary.percentUsed > 100 ? 'bg-rose-500' : isAheadOfPace ? 'bg-amber-500' : 'bg-indigo-600';
  // Split the sentence around the amount so the amount can be styled (and tested) on its own
  const [stillToPayBefore, stillToPayAfter = ''] = t('budget.afterStillToPay').split('{amount}');

  // Bar segments (% of the month budget): spent incl. paid subscriptions, saved, still due
  const toPercent = (amount: number) => (effectiveBudget > 0 ? (amount / effectiveBudget) * 100 : 0);
  const spentWidth = Math.min(100, toPercent(summary.spent + projection.subscriptionsPaid));
  const savedWidth = Math.min(100 - spentWidth, toPercent(summary.saved));
  const stillDueWidth = Math.min(100 - spentWidth - savedWidth, toPercent(stillDue));
  const filledWidth = spentWidth + savedWidth + stillDueWidth;
  const segmentShare = (width: number) => (filledWidth > 0 ? (width / filledWidth) * 100 : 0);

  const handleRemoveBonus = async (bonusId: string) => {
    if (!activeWalletId) return;
    setRemovingId(bonusId);
    try {
      const res = await fetch(`/api/wallets/${activeWalletId}/bonuses/${bonusId}`, {
        method: 'DELETE',
        headers: currentUser ? { 'x-user-id': currentUser.id } : {},
        credentials: 'include',
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        showToast(translateApiError(json?.error, res.status, t));
        return;
      }
      showToast(t('bonus.removedToast'));
      await refreshWallet();
    } catch {
      showToast(t('bonus.errorGeneric'));
    } finally {
      setRemovingId(null);
    }
  };

  return (
    <div
      data-test="budget-overview"
      className="rounded-3xl border border-zinc-200/90 dark:border-zinc-800 bg-white dark:bg-zinc-900/90 p-5 sm:p-7 shadow-sm"
    >
      {/* Headline: what is still free to spend, after everything still to pay this month */}
      <div className="flex flex-wrap items-center gap-2">
        {summary.isForecast ? (
          <span
            data-test="budget-forecast"
            className="text-chip font-extrabold uppercase tracking-wider px-2.5 py-0.5 rounded-full border bg-sky-50 dark:bg-sky-950/60 text-sky-700 dark:text-sky-300 border-sky-200 dark:border-sky-900/60"
          >
            {t.budget.forecast}
          </span>
        ) : (
          <span className="text-xs font-bold uppercase tracking-wider text-zinc-400">{t.budget.monthlyStatus}</span>
        )}
        {hasPaceVerdict && (
          <span
            data-test="budget-pace"
            className={`inline-flex items-center gap-1.5 text-chip font-bold px-2.5 py-0.5 rounded-full ${
              pace.verdict === 'over'
                ? 'bg-rose-50 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300'
                : pace.verdict === 'ahead'
                ? 'bg-amber-50 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300'
                : 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300'
            }`}
          >
            <span
              aria-hidden
              className={`size-1.5 rounded-full ${
                pace.verdict === 'over' ? 'bg-rose-500' : pace.verdict === 'ahead' ? 'bg-amber-500' : 'bg-emerald-500'
              }`}
            />
            {paceLabel}
          </span>
        )}
      </div>

      <div data-test="budget-headline" className="mt-3">
        <p className="text-sm sm:text-base font-semibold text-zinc-600 dark:text-zinc-300">{t.budget.headline}</p>
        <p
          data-test="budget-free-to-spend"
          className={`mt-0.5 text-4xl sm:text-5xl font-black tracking-tight tabular-nums break-words ${
            isOver ? 'text-rose-600 dark:text-rose-400' : 'text-zinc-900 dark:text-white'
          }`}
        >
          {formatCurrency(freeToSpend, currency)}
        </p>
        <p className="mt-1.5 text-sm text-zinc-500 dark:text-zinc-400 text-pretty">
          {stillDue > 0 ? (
            <>
              {stillToPayBefore}
              <strong data-test="budget-still-due" className="font-bold text-amber-700 dark:text-amber-400 tabular-nums whitespace-nowrap">
                {formatCurrency(stillDue, currency)}
              </strong>
              {stillToPayAfter}
            </>
          ) : (
            t.budget.nothingToPay
          )}
        </p>
        {summary.isForecast && <p className="mt-1 text-meta text-sky-700/80 dark:text-sky-300/80">{t.budget.forecastHint}</p>}
      </div>

      {/* Progress bar with today's pace marker */}
      <div className="mt-5">
        <div className="flex items-center justify-between gap-3 text-xs font-semibold mb-2 text-zinc-600 dark:text-zinc-400">
          <span className="font-bold text-zinc-900 dark:text-white">
            {interpolate(t('budget.percentBudgetSpent'), { percent: summary.percentUsed })}
          </span>
          {!summary.isForecast && (
            <span className="text-zinc-400 text-right">
              {t.budget.dayOfMonthTarget} <strong className="text-zinc-700 dark:text-zinc-300 font-bold">{expectedPercentage}%</strong>
            </span>
          )}
        </div>

        <div className="relative w-full h-3 bg-zinc-100 dark:bg-zinc-800 rounded-full overflow-hidden">
          {!summary.isForecast && (
            <div
              className="absolute top-0 bottom-0 w-0.5 bg-zinc-900 dark:bg-white z-10"
              style={{ left: `${Math.min(100, expectedPercentage)}%` }}
              title={interpolate(t('budget.paceExpectedToday'), { percent: expectedPercentage })}
            />
          )}
          <div
            className="flex h-full rounded-full overflow-hidden transition-all duration-700"
            style={{ width: `${filledWidth}%` }}
          >
            <div
              className={`h-full transition-all duration-700 ${spentColor}`}
              style={{ width: `${segmentShare(spentWidth)}%` }}
            />
            {savedWidth > 0 && (
              <div className="h-full bg-emerald-500 transition-all duration-700" style={{ width: `${segmentShare(savedWidth)}%` }} />
            )}
            {stillDueWidth > 0 && (
              <div
                className="h-full transition-all duration-700"
                style={{ width: `${segmentShare(stillDueWidth)}%`, backgroundImage: STILL_DUE_FILL }}
              />
            )}
          </div>
        </div>

        <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-chip font-semibold text-zinc-500">
          <span className="inline-flex items-center gap-1.5">
            <span className={`w-2.5 h-2.5 rounded-full ${spentColor}`} />
            {t.budget.legendSpent}
          </span>
          {savedWidth > 0 && (
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-full bg-emerald-500" />
              {t.budget.legendSaved}
            </span>
          )}
          {stillDue > 0 && (
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-full" style={{ backgroundImage: STILL_DUE_FILL }} />
              {t.budget.stillDue}
            </span>
          )}
        </div>
      </div>

      {/* Secondary figures. Single column below 360px so amounts never squeeze */}
      <div className="mt-5 grid grid-cols-1 min-[360px]:grid-cols-2 lg:grid-cols-3 gap-3">
        <div className="p-3.5 rounded-2xl bg-zinc-50/70 dark:bg-zinc-800/40 border border-zinc-200/60 dark:border-zinc-800 min-w-0">
          <p className="text-chip font-bold text-zinc-400 uppercase tracking-wider">{t.budget.spent}</p>
          <p data-test="budget-spent" className="text-lg font-black text-zinc-900 dark:text-white mt-1 tabular-nums">
            {formatCurrency(usedThisMonth, currency)}
          </p>
          <p data-test="budget-target" className="text-meta text-zinc-500 mt-0.5 tabular-nums">
            {interpolate(t('budget.spentOfTarget'), { target: formatCurrency(effectiveBudget, currency) })}
          </p>
        </div>

        <div className="p-3.5 rounded-2xl bg-zinc-50/70 dark:bg-zinc-800/40 border border-zinc-200/60 dark:border-zinc-800 min-w-0">
          <p className="text-chip font-bold text-zinc-400 uppercase tracking-wider">{t.budget.dailyFreeToSpend}</p>
          <p className="text-lg font-black text-zinc-900 dark:text-white mt-1 tabular-nums">
            {formatCurrency(summary.dailyFreeToSpend, currency)}
            <span className="text-xs font-medium text-zinc-400"> {t.budget.perDay}</span>
          </p>
        </div>

        {/* Members stay until the Month screen rebuild (#8) */}
        <div className="p-3.5 rounded-2xl bg-zinc-50/70 dark:bg-zinc-800/40 border border-zinc-200/60 dark:border-zinc-800 min-w-0 min-[360px]:col-span-2 lg:col-span-1">
          <div className="flex items-center justify-between">
            <p className="text-chip font-bold text-zinc-400 uppercase tracking-wider">{t.budget.collaborators}</p>
            <Users className="w-3.5 h-3.5 text-indigo-500" />
          </div>
          <p className="text-lg font-black text-indigo-600 dark:text-indigo-400 mt-1 tabular-nums">
            {(walletData.wallet.members?.length || 1) === 1
              ? t.budget.membersCountOne
              : interpolate(t('budget.membersCountMany'), { count: walletData.wallet.members?.length || 1 })}
          </p>
          <p className="text-meta text-zinc-500 truncate">
            {walletData.wallet.members?.slice(0, 3).map((m) => m.user?.name.split(' ')[0]).join(', ')}
          </p>
        </div>
      </div>

      {(summary.saved > 0 || projection.subscriptionsPaid > 0 || projection.boost > 0 || projection.bonus > 0) && (
        <p className="mt-3 text-xs font-semibold text-emerald-700 dark:text-emerald-400 tabular-nums">
          {[
            summary.saved > 0 ? interpolate(t('budget.inclSaved'), { amount: formatCurrency(summary.saved, currency) }) : null,
            projection.subscriptionsPaid > 0
              ? interpolate(t('budget.inclSubscriptions'), { amount: formatCurrency(projection.subscriptionsPaid, currency) })
              : null,
            projection.boost > 0
              ? interpolate(t('budget.extraFromGeneral'), { amount: formatCurrency(projection.boost, currency) })
              : null,
            projection.bonus > 0 ? interpolate(t('budget.inclBonus'), { amount: formatCurrency(projection.bonus, currency) }) : null,
          ]
            .filter(Boolean)
            .join(' · ')}
        </p>
      )}
      {(isOwner || bonuses.length > 0) && (
        <div className="mt-3 space-y-1.5">
          {isOwner && (
            <button
              type="button"
              onClick={() => setIsBonusOpen(true)}
              className="min-h-11 sm:min-h-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/70 dark:bg-emerald-950/30 text-xs font-bold text-emerald-700 dark:text-emerald-400 hover:bg-emerald-100 dark:hover:bg-emerald-950/60 cursor-pointer transition-colors"
            >
              <Gift className="w-3.5 h-3.5" />
              {t('bonus.addButton')}
            </button>
          )}
          {bonuses.length > 0 && (
            <ul aria-label={t('bonus.listTitle')} className="space-y-1">
              {bonuses.map((b) => (
                <li key={b.id} className="flex items-center gap-2 text-meta text-zinc-600 dark:text-zinc-400">
                  <span className="font-bold tabular-nums text-emerald-700 dark:text-emerald-400">+{formatCurrency(b.amount, currency)}</span>
                  <span className="truncate">
                    {[b.label, interpolate(t('bonus.by'), { name: b.user.name })].filter(Boolean).join(' · ')}
                  </span>
                  {isOwner && (
                    <button
                      type="button"
                      onClick={() => handleRemoveBonus(b.id)}
                      disabled={removingId === b.id}
                      aria-label={t('bonus.remove')}
                      title={t('bonus.remove')}
                      className="size-11 sm:size-7 inline-flex items-center justify-center p-1 rounded-md text-zinc-400 hover:text-rose-600 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer disabled:opacity-50"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {/* How free to spend is calculated */}
      <div className="mt-4">
        <button
          type="button"
          onClick={() => setIsBreakdownOpen((open) => !open)}
          aria-expanded={isBreakdownOpen}
          aria-controls="budget-breakdown"
          className="min-h-11 sm:min-h-0 inline-flex items-center gap-1.5 text-xs font-bold text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200 cursor-pointer transition-colors"
        >
          <ChevronDown className={`w-3.5 h-3.5 transition-transform ${isBreakdownOpen ? 'rotate-180' : ''}`} />
          {isBreakdownOpen ? t.budget.hideBreakdown : t.budget.showBreakdown}
        </button>
        {isBreakdownOpen && (
          <div
            id="budget-breakdown"
            className="mt-2 max-w-xl p-4 rounded-2xl bg-zinc-50/70 dark:bg-zinc-800/40 border border-zinc-200/60 dark:border-zinc-800"
          >
            <MonthProjectionBreakdown summary={summary} currency={currency} />
          </div>
        )}
      </div>
      {isBonusOpen && <AddBonusModal onClose={() => setIsBonusOpen(false)} />}
    </div>
  );
}
