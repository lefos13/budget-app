'use client';

import React from 'react';
import { ArrowRightLeft, CalendarClock, CheckCircle2, Gift, Pencil, Plus, Target, Unlink } from 'lucide-react';
import { CardHeader } from '@/components/ui/card-header';
import { IconButton, ItemRow } from '@/components/ui/item-row';
import { useTranslation } from '@/context/LanguageContext';
import { interpolate } from '@/lib/i18n/translator';
import { formatCurrency, formatDate } from '@/lib/formatters';
import { formatCalendarDate } from '@/lib/calendar-date';
import type { SavingsBucketView, SavingsExpense } from './use-savings';

interface BucketCardProps {
  bucket: SavingsBucketView;
  currency: string;
  canEdit: boolean;
  /** False when viewing a future month (deposits only in the current or a past month). */
  canDeposit: boolean;
  busyExpenseId: string | null;
  onUnlink: (expense: { id: string; title: string }) => void;
  onEditExpense?: (expense: SavingsExpense) => void;
  onDeposit: () => void;
  onAddMoney?: () => void;
  onMove: () => void;
  /** Opens the edit dialog for this goal. */
  onEditGoal?: () => void;
  /** Closes the goal; leftover money goes through the disposition step. */
  onCloseGoal?: () => void;
}

export function BucketCard({
  bucket,
  currency,
  canEdit,
  canDeposit,
  busyExpenseId,
  onUnlink,
  onEditExpense,
  onDeposit,
  onAddMoney,
  onMove,
  onEditGoal,
  onCloseGoal,
}: BucketCardProps) {
  const { t, dateLocale } = useTranslation();
  const percent = Math.round(bucket.progress * 100);

  const deadlineText =
    bucket.isFreeStanding && bucket.targetMonth
      ? interpolate(t('savings.goalUntil'), {
          month: formatDate(new Date(`${bucket.targetMonth}-01T12:00:00`), 'MMM yyyy', dateLocale),
        })
      : bucket.nextDueDate
        ? interpolate(t('savings.nextDue'), {
            date: formatCalendarDate(bucket.nextDueDate, 'MMM yyyy', dateLocale),
          })
        : bucket.target > 0
          ? t('savings.goalNoDeadline')
          : null;

  return (
    <article
      data-test={`goal-card-${bucket.id}`}
      className="rounded-3xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900/90 shadow-sm overflow-hidden"
    >
      <div className="p-4 sm:p-5 space-y-4">
        <CardHeader
          as="h3"
          icon={
            <div
              className="size-10 rounded-2xl flex items-center justify-center border"
              style={{
                backgroundColor: `${bucket.color}1a`,
                color: bucket.color,
                borderColor: `${bucket.color}40`,
              }}
            >
              <Target className="w-5 h-5" aria-hidden="true" />
            </div>
          }
          title={bucket.name}
          description={
            deadlineText ? (
              <span className="inline-flex items-center gap-1 mt-0.5">
                <CalendarClock className="w-3 h-3 shrink-0" aria-hidden="true" />
                <span>{deadlineText}</span>
              </span>
            ) : undefined
          }
          actions={
            canEdit && onEditGoal ? (
              <IconButton
                icon={Pencil}
                aria-label={t('savings.editGoal')}
                data-test="goal-edit"
                onClick={onEditGoal}
              />
            ) : undefined
          }
        />

        {/* Balance + target + progress bar */}
        <div className="space-y-2">
          <div className="flex flex-wrap items-baseline justify-between gap-3">
            <p className="min-w-0 text-xl sm:text-2xl font-black text-zinc-900 dark:text-white tabular-nums break-words">
              {formatCurrency(bucket.balance, currency)}
            </p>
            {bucket.target > 0 ? (
              <p className="min-w-0 text-xs font-semibold text-zinc-500 dark:text-zinc-400 tabular-nums break-words">
                {interpolate(t('savings.savedOfTarget'), {
                  saved: `${percent}%`,
                  target: formatCurrency(bucket.target, currency),
                })}
              </p>
            ) : (
              <p className="text-xs font-medium text-zinc-500 dark:text-zinc-400">{t('savings.saved')}</p>
            )}
          </div>

          {bucket.target > 0 && (
            <div
              className="h-2.5 rounded-full bg-zinc-100 dark:bg-zinc-800 overflow-hidden"
              role="progressbar"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={percent}
              aria-label={t('savings.saved')}
            >
              <div
                className="h-full rounded-full transition-all"
                style={{ width: `${Math.min(100, percent)}%`, backgroundColor: bucket.color }}
              />
            </div>
          )}
        </div>

        {/* This month's suggested amount */}
        <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 rounded-2xl bg-zinc-50 dark:bg-zinc-800/50 border border-zinc-100 dark:border-zinc-800">
          {bucket.savingsDue > 0 ? (
            <>
              <span className="text-xs font-semibold text-zinc-600 dark:text-zinc-300">
                {t('savings.dueThisMonth')}
              </span>
              <span className="text-sm font-black text-amber-600 dark:text-amber-400 tabular-nums break-words">
                {formatCurrency(bucket.savingsDue, currency)}
              </span>
            </>
          ) : bucket.contributionDue > 0 ? (
            <>
              <span className="min-w-0 inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700 dark:text-emerald-400">
                <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span className="min-w-0 break-words">{interpolate(t('savings.savedAmount'), { amount: formatCurrency(bucket.contributed, currency) })}</span>
              </span>
              <span className="text-xs font-semibold text-zinc-500 tabular-nums break-words">
                {interpolate(t('savings.contributionPerMonth'), { amount: formatCurrency(bucket.contributionDue, currency) })}
              </span>
            </>
          ) : (
            <span className="text-xs font-medium text-zinc-500 dark:text-zinc-400">
              {t('savings.freeSavingNote')}
            </span>
          )}
        </div>

        {/* Primary & secondary actions: >= 44px touch targets on mobile */}
        {canEdit && (canDeposit || Boolean(onAddMoney) || bucket.balance > 0 || (bucket.expenses.length === 0 && onCloseGoal)) && (
          <div className="flex flex-wrap gap-2">
            {canDeposit && (
              <button
                type="button"
                data-test="goal-deposit"
                onClick={onDeposit}
                className="flex-1 min-w-[144px] max-w-full min-h-11 sm:min-h-9 inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-sm sm:text-xs font-bold shadow-xs transition-all cursor-pointer break-words"
              >
                <Plus className="w-4 h-4 sm:w-3.5 sm:h-3.5 shrink-0" aria-hidden="true" />
                <span>
                  {bucket.savingsDue > 0
                    ? `${t('savings.deposit')} (${formatCurrency(bucket.savingsDue, currency)})`
                    : t('savings.deposit')}
                </span>
              </button>
            )}
            {onAddMoney && (
              <button
                type="button"
                data-test="goal-add-money"
                onClick={onAddMoney}
                className="min-w-0 max-w-full min-h-11 sm:min-h-9 inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/70 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-400 hover:bg-emerald-100 dark:hover:bg-emerald-950/60 text-sm sm:text-xs font-bold transition-all cursor-pointer break-words"
              >
                <Gift className="w-4 h-4 sm:w-3.5 sm:h-3.5 shrink-0" aria-hidden="true" />
                <span>{t('addMoney.action')}</span>
              </button>
            )}
            {bucket.balance > 0 && (
              <button
                type="button"
                data-test="goal-move"
                onClick={onMove}
                className="min-w-0 max-w-full min-h-11 sm:min-h-9 inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl border border-zinc-200 dark:border-zinc-700 text-zinc-700 dark:text-zinc-300 hover:bg-zinc-50 dark:hover:bg-zinc-800 text-sm sm:text-xs font-bold transition-all cursor-pointer break-words"
              >
                <ArrowRightLeft className="w-4 h-4 sm:w-3.5 sm:h-3.5 shrink-0" aria-hidden="true" />
                <span>{t('savings.move')}</span>
              </button>
            )}
            {/* A goal without linked payments stays open until closed on purpose. */}
            {bucket.expenses.length === 0 && onCloseGoal && (
              <button
                type="button"
                data-test="goal-close"
                onClick={onCloseGoal}
                className="min-w-0 max-w-full min-h-11 sm:min-h-9 inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl border border-zinc-200 dark:border-zinc-700 text-zinc-600 dark:text-zinc-400 hover:bg-zinc-50 dark:hover:bg-zinc-800 text-sm sm:text-xs font-semibold transition-all cursor-pointer break-words"
              >
                <CheckCircle2 className="w-4 h-4 sm:w-3.5 sm:h-3.5 shrink-0" aria-hidden="true" />
                <span>{t('savings.closeGoal')}</span>
              </button>
            )}
          </div>
        )}
      </div>

      {bucket.expenses.length > 0 && (
        <div className="border-t border-zinc-100 dark:border-zinc-800">
          <p className="px-4 sm:px-5 pt-3 text-chip font-bold uppercase tracking-wider text-zinc-400">
            {t('savings.expensesInBucket')}
          </p>
          <ul className="divide-y divide-zinc-100 dark:divide-zinc-800/80">
            {bucket.expenses.map((e) => (
              <ItemRow
                key={e.id}
                as="li"
                className="px-4 sm:px-5 py-3"
                title={e.title}
                titleText={e.title}
                amount={`${formatCurrency(e.allocated, currency)} / ${formatCurrency(e.amount, currency)}`}
                meta={
                  <>
                    <span>{formatCalendarDate(e.expectedDate, 'MMM d, yyyy', dateLocale)}</span>
                    <span>·</span>
                    <span>
                      {e.isTrackingActive === false && e.trackFromMonth
                        ? interpolate(t('savings.startsIn'), {
                            month: formatDate(new Date(`${e.trackFromMonth}-01T12:00:00`), 'MMM yyyy', dateLocale),
                          })
                        : e.monthsLeft >= 1
                          ? `${interpolate(t('savings.contributionPerMonth'), {
                              amount: formatCurrency(e.contribution, currency),
                            })} · ${
                              e.monthsLeft === 1
                                ? t('savings.monthsLeftOne')
                                : interpolate(t('savings.monthsLeft'), { count: e.monthsLeft })
                            }`
                          : t('savings.dueNow')}
                    </span>
                  </>
                }
                actions={
                  canEdit ? (
                    <>
                      {onEditExpense && (
                        <IconButton
                          icon={Pencil}
                          tone="amber"
                          aria-label={t('savings.editExpense')}
                          onClick={() => onEditExpense(e)}
                        />
                      )}
                      <IconButton
                        icon={Unlink}
                        tone="rose"
                        disabled={busyExpenseId === e.id}
                        aria-label={t('savings.unlinkTitle')}
                        onClick={() => onUnlink({ id: e.id, title: e.title })}
                      />
                    </>
                  ) : undefined
                }
              />
            ))}
          </ul>
        </div>
      )}
    </article>
  );
}
