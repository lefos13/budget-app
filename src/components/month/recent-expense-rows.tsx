'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { ChevronRight } from 'lucide-react';
import { useApp } from '@/context/AppContext';
import { useTranslation } from '@/context/LanguageContext';
import { formatCurrency } from '@/lib/formatters';
import { formatCalendarDate } from '@/lib/calendar-date';
import { ExpenseDetailSheet } from '@/components/expenses/expense-detail-sheet';

const MAX_ROWS = 5;

/*
 * The last five expenses as single-line rows: category dot, title, day, amount. The title is the
 * only thing that may shorten; the amount never does. Tapping a row opens its detail sheet
 * (notes, origin, edit, delete); the full list lives on Expenses.
 */
export function RecentExpenseRows() {
  const { walletData } = useApp();
  const { t, dateLocale } = useTranslation();
  const [openedId, setOpenedId] = useState<string | null>(null);
  if (!walletData) return null;

  const currency = walletData.wallet.currency;
  const rows = (walletData.recentExpenses ?? []).slice(0, MAX_ROWS);
  const opened = rows.find((e) => e.id === openedId) ?? null;

  return (
    <section
      data-test="month-recent"
      className="rounded-3xl border border-zinc-200/90 dark:border-zinc-800 bg-white dark:bg-zinc-900/90 shadow-sm overflow-hidden"
    >
      <div className="flex items-center justify-between gap-2 px-4 sm:px-5 pt-2 pb-1 min-h-12">
        <h2 className="min-w-0 text-base font-extrabold text-zinc-900 dark:text-white">{t('monthScreen.recentTitle')}</h2>
        <Link
            href="/expenses"
            className="min-h-11 sm:min-h-9 px-2 inline-flex items-center gap-0.5 text-xs font-bold text-indigo-600 dark:text-indigo-400 hover:underline"
          >
            {t('monthScreen.allExpenses')}
            <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
          </Link>
      </div>
      {rows.length === 0 ? (
        <p className="px-4 sm:px-5 pb-4 text-sm text-zinc-500">{t('monthScreen.noExpensesYet')}</p>
      ) : (
        <ul className="divide-y divide-zinc-100 dark:divide-zinc-800 border-t border-zinc-100 dark:border-zinc-800">
          {rows.map((exp) => {
            const content = (
              <>
                <span
                  className="size-2.5 rounded-full shrink-0"
                  style={{ backgroundColor: exp.category?.color ?? '#a1a1aa' }}
                  aria-hidden="true"
                />
                <span className="min-w-0 flex-1 truncate text-sm font-semibold text-zinc-900 dark:text-zinc-100" title={exp.title}>
                  {exp.title}
                </span>
                <span className="shrink-0 text-meta text-zinc-500 dark:text-zinc-400 tabular-nums">
                  {formatCalendarDate(exp.date, 'd MMM', dateLocale)}
                </span>
                <span className="shrink-0 w-auto text-right text-sm font-black tabular-nums whitespace-nowrap text-zinc-900 dark:text-white">
                  −{formatCurrency(exp.amount, currency)}
                </span>
              </>
            );
            const rowClass = 'w-full min-h-11 px-4 sm:px-5 py-2 flex items-center gap-2.5 text-left';
            return (
              <li key={exp.id} data-test="month-recent-row">
                <button
                  type="button"
                  onClick={() => setOpenedId(exp.id)}
                  className={`${rowClass} cursor-pointer hover:bg-zinc-50 dark:hover:bg-zinc-800/50 focus-visible:outline-2 focus-visible:outline-indigo-500`}
                >
                  {content}
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {opened && <ExpenseDetailSheet expense={opened} onClose={() => setOpenedId(null)} />}
    </section>
  );
}
