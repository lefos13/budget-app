'use client';

import { DISABLED_MUTED } from '@/lib/disabled-styles';
import React from 'react';
import { Receipt } from 'lucide-react';
import { useApp } from '@/context/AppContext';
import { useTranslation } from '@/context/LanguageContext';

/* A new shared budget with nothing in it yet: one first step, not a wall of empty cards. */
export function MonthFirstStep() {
  const { openAddForm, isOffline } = useApp();
  const { t } = useTranslation();
  return (
    <section
      data-test="month-first-step"
      className="rounded-3xl border border-dashed border-zinc-300 dark:border-zinc-700 bg-white/60 dark:bg-zinc-900/60 p-6 text-center"
    >
      <h2 className="text-base font-extrabold text-zinc-900 dark:text-white text-balance">{t('monthScreen.emptyTitle')}</h2>
      <p className="mt-1 text-sm text-zinc-500 dark:text-zinc-400 text-pretty max-w-sm mx-auto">{t('monthScreen.emptyBody')}</p>
      <button
        type="button"
        onClick={() => openAddForm()}
        aria-disabled={isOffline || undefined}
        title={isOffline ? t('offline.readOnlyActionNotice') : undefined}
        className={`mt-4 min-h-11 px-5 rounded-2xl bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-bold inline-flex items-center gap-2 cursor-pointer transition-colors ${DISABLED_MUTED}`}
      >
        <Receipt className="w-4 h-4" aria-hidden="true" />
        {t('monthScreen.emptyAction')}
      </button>
    </section>
  );
}
