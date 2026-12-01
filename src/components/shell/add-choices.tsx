'use client';

import React from 'react';
import { Receipt, FileText, CalendarClock, type LucideIcon } from 'lucide-react';
import { useApp } from '@/context/AppContext';
import { useTranslation } from '@/context/LanguageContext';

interface AddChoice {
  id: 'expense' | 'bill' | 'planned';
  icon: LucideIcon;
  tone: string;
  label: string;
  sub: string;
  run: () => void;
}

/*
 * What the add button offers until the unified add form (#11) lands: today's three
 * add flows. Shared by the sidebar menu and the phone sheet so they never drift.
 */
export function AddChoiceList({ onPick, compact = false }: { onPick: () => void; compact?: boolean }) {
  const { openAddExpense, openAddInvoice } = useApp();
  const { t } = useTranslation();

  const choices: AddChoice[] = [
    {
      id: 'expense',
      icon: Receipt,
      tone: 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-400',
      label: t.actions.addExpense,
      sub: t.actions.addExpenseSub,
      run: () => openAddExpense(),
    },
    {
      id: 'bill',
      icon: FileText,
      tone: 'bg-amber-50 dark:bg-amber-950/60 text-amber-600 dark:text-amber-400',
      label: t.actions.addBill,
      sub: t.actions.addBillSub,
      run: () => openAddInvoice(undefined, 'BILL'),
    },
    {
      id: 'planned',
      icon: CalendarClock,
      tone: 'bg-sky-50 dark:bg-sky-950/60 text-sky-600 dark:text-sky-400',
      label: t.planned.sidebarAction,
      sub: t.planned.sidebarActionSub,
      run: () => openAddExpense(undefined, 'PLANNED'),
    },
  ];

  return (
    <div className={compact ? 'py-1.5' : 'space-y-1'}>
      {choices.map((c) => {
        const Icon = c.icon;
        return (
          <button
            key={c.id}
            type="button"
            data-test={`add-choice-${c.id}`}
            onClick={() => {
              onPick();
              c.run();
            }}
            className={`w-full text-left flex items-center gap-3 text-zinc-700 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors cursor-pointer ${
              compact ? 'px-3 py-2' : 'min-h-14 px-3 py-2.5 rounded-2xl'
            }`}
          >
            <span
              className={`${compact ? 'w-7 h-7 rounded-lg' : 'w-10 h-10 rounded-xl'} flex items-center justify-center shrink-0 ${c.tone}`}
            >
              <Icon className={compact ? 'w-3.5 h-3.5' : 'w-5 h-5'} />
            </span>
            <span className="min-w-0">
              <span className={`block font-bold ${compact ? 'text-xs' : 'text-sm'}`}>{c.label}</span>
              <span className="block text-meta text-zinc-400">{c.sub}</span>
            </span>
          </button>
        );
      })}
    </div>
  );
}
