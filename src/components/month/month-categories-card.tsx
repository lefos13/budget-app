'use client';

import React from 'react';
import Link from 'next/link';
import { clsx } from 'clsx';
import { useApp } from '@/context/AppContext';
import { useTranslation } from '@/context/LanguageContext';
import { interpolate } from '@/lib/i18n/translator';
import { formatCurrency } from '@/lib/formatters';
import { getCategoryIcon } from '@/lib/category-icons';

/* Same hatch as the headline bar: money committed but not paid yet. */
const STILL_DUE_FILL =
  'repeating-linear-gradient(135deg, rgb(245 158 11 / 0.7) 0 3px, rgb(245 158 11 / 0.3) 3px 6px)';

/*
 * Compact categories: one line per category with what was spent and, hatched after it, what is
 * still due there (rent not paid yet makes Rent & Housing non-zero). Figures come from the month
 * summary only. Categories with no limit and no money this month are left out to keep the page short.
 */
export function MonthCategoriesCard() {
  const { walletData } = useApp();
  const { t } = useTranslation();
  if (!walletData?.metrics?.summary) return null;

  const currency = walletData.wallet.currency;
  const categories = walletData.metrics.summary.categories.filter(
    (c) => c.spent > 0 || c.stillDue > 0 || c.monthlyLimit > 0
  );
  if (categories.length === 0) return null;

  return (
    <section
      data-test="month-categories"
      className="rounded-3xl border border-zinc-200/90 dark:border-zinc-800 bg-white dark:bg-zinc-900/90 shadow-sm"
    >
      <div className="flex items-center justify-between gap-2 px-4 sm:px-5 pt-2 pb-1 min-h-12">
        <h2 className="min-w-0 text-base font-extrabold text-zinc-900 dark:text-white">{t('monthScreen.categoriesTitle')}</h2>
        {walletData.userRole === 'OWNER' && (
          <Link
            href="/wallet#categories"
            className="min-h-11 sm:min-h-9 px-2 inline-flex items-center text-xs font-bold text-indigo-600 dark:text-indigo-400 hover:underline"
          >
            {t('monthScreen.manageCategories')}
          </Link>
        )}
      </div>
      <ul className="px-4 sm:px-5 pb-3">
        {categories.map((cat) => {
          const Icon = getCategoryIcon(cat.icon);
          const limit = cat.monthlyLimit;
          /* Bar scale: the limit, or what was spent + still due when there is none. */
          const scale = Math.max(limit, cat.spent + cat.stillDue, 0.01);
          const spentWidth = Math.min(100, (cat.spent / scale) * 100);
          const dueWidth = Math.min(100 - spentWidth, (cat.stillDue / scale) * 100);
          const isOver = limit > 0 && cat.percentage > 100;
          return (
            <li key={cat.id} data-test="month-category" className="py-2.5 border-b last:border-b-0 border-zinc-100 dark:border-zinc-800">
              <div className="flex items-center gap-2.5">
                <span
                  className="size-7 rounded-lg flex items-center justify-center text-white shrink-0"
                  style={{ backgroundColor: cat.color }}
                  aria-hidden="true"
                >
                  <Icon className="w-3.5 h-3.5" />
                </span>
                <span className="min-w-0 flex-1 text-sm font-semibold text-zinc-900 dark:text-zinc-100 truncate" title={cat.name}>
                  {cat.name}
                </span>
                <span className="min-w-0 text-right text-sm font-black tabular-nums break-words text-zinc-900 dark:text-white">
                  <span className="block">{formatCurrency(cat.spent, currency)}</span>
                  {limit > 0 && (
                    <span className={clsx('block text-meta font-medium', isOver ? 'text-rose-600 dark:text-rose-400' : 'text-zinc-400')}>
                      {interpolate(t('monthScreen.categoryOfLimit'), { amount: formatCurrency(limit, currency) })}
                    </span>
                  )}
                </span>
              </div>
              <div className="mt-1.5 ml-9.5 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                <div className="flex-1 min-w-16 h-1.5 rounded-full bg-zinc-100 dark:bg-zinc-800 overflow-hidden flex">
                  <div
                    className={clsx('h-full', isOver && 'bg-rose-500')}
                    style={{ width: `${spentWidth}%`, backgroundColor: isOver ? undefined : cat.color }}
                  />
                  {dueWidth > 0 && (
                    <div className="h-full" style={{ width: `${dueWidth}%`, backgroundImage: STILL_DUE_FILL }} />
                  )}
                </div>
                {cat.stillDue > 0 && (
                  <span
                    data-test="month-category-still-due"
                    className="min-w-0 text-meta font-semibold text-amber-700 dark:text-amber-400 tabular-nums break-words"
                  >
                    {interpolate(t('monthScreen.categoryStillDue'), { amount: formatCurrency(cat.stillDue, currency) })}
                  </span>
                )}
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
